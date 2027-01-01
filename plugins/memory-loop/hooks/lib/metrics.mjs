// skill-forge v2 Phase 3 — 價值量測指標（SNR / 驗證入庫率 / 重複踩坑 / 30 天命中率 / 壓縮比）
// 與自動退役候選掃描（負效用 / 斷徑 / 90 天零命中 / 已被取代）。
//
// 輕量事件日誌：<memoryDir>/.metrics.jsonl（僅記計數摘要，不入熱層，fail-open）。

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  computeUtilityScore,
  isNegativeUtility,
  loadUtilityLedger,
  lookupMemoryUtility,
  memoryEntryKey,
  resolveLastHitMs,
} from "./utility.mjs";

export const METRICS_FILENAME = ".metrics.jsonl";
export const SNR_TARGET = 0.6;
export const VERIFIED_ADMISSION_TARGET = 0.85;
export const HIT_RATE_30D_TARGET = 0.4;
export const RETIREMENT_ZERO_HIT_DAYS = 90;
export const WARN_USAGE_RATIO = 0.8;

const DAY_MS = 86400000;
const WINDOW_30D_MS = 30 * DAY_MS;
const DATE_RE = /\b(20\d{2}-\d{2}-\d{2})\b/g;

export function metricsLogPath(ctx) {
  return join(ctx.memoryDir, METRICS_FILENAME);
}

/** 輕量追加一筆 JSON 摘要至 .metrics.jsonl；任何 I/O 失敗皆 fail-open。 */
export function appendMetricsEvent(ctx, event) {
  try {
    const file = metricsLogPath(ctx);
    mkdirSync(dirname(file), { recursive: true });
    const record = {
      ts: event?.ts || new Date().toISOString(),
      ...event,
    };
    appendFileSync(file, `${JSON.stringify(record)}\n`, "utf-8");
    return { appended: true, file };
  } catch {
    return { appended: false };
  }
}

/** 讀取 .metrics.jsonl 全部有效事件；缺失或壞行一律跳過（fail-open）。 */
export function readMetricsEvents(ctx) {
  const file = metricsLogPath(ctx);
  if (!existsSync(file)) return [];
  try {
    const lines = readFileSync(file, "utf-8").split(/\r?\n/);
    const out = [];
    for (const line of lines) {
      const t = line.trim();
      if (!t) continue;
      try {
        const obj = JSON.parse(t);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) out.push(obj);
      } catch {
        // 壞行跳過
      }
    }
    return out;
  } catch {
    return [];
  }
}

function latestDateMs(text) {
  let max = 0;
  for (const m of String(text ?? "").matchAll(DATE_RE)) {
    const ms = Date.parse(m[1]);
    if (Number.isFinite(ms) && ms > max) max = ms;
  }
  return max;
}

/**
 * 自動退役候選掃描（§5.3，只報建議、不靜默刪除）：
 *   1. negative_utility：downvotes >= 2 && downvotes > upvotes（若帶 [pin]，另輸出高優先 pinWarnings）
 *   2. broken_path：條目反引號引用之倉庫相對路徑已不存在
 *   3. zero_hit_90d：非 [pin] 條目距建立日或上次命中日 > 90 天且期間 hits === 0
 *   4. superseded：收件箱已出現經 VERIFIED 驗證的新候選宣告取代或衝突淘汰該條目
 */
export function collectRetirementCandidates({
  activeEntries = [],
  ledger = null,
  brokenPaths = [],
  conflicts = [],
  inboxVerification = null,
  now = Date.now(),
  zeroHitDays = RETIREMENT_ZERO_HIT_DAYS,
} = {}) {
  const verifiedInboxIds = new Set(
    (inboxVerification?.results ?? [])
      .filter((r) => r.status === "VERIFIED" && r.id)
      .map((r) => r.id),
  );

  // 依 file 建立斷徑索引
  const brokenByFile = new Map();
  for (const bp of brokenPaths) {
    if (!bp?.file || !bp?.ref) continue;
    const list = brokenByFile.get(bp.file) ?? [];
    list.push(bp.ref);
    brokenByFile.set(bp.file, list);
  }

  // 依 (file, line) 建立已驗證取代衝突索引
  const supersededMap = new Map();
  for (const c of conflicts) {
    if (!c?.targetFile || !c?.targetLine) continue;
    if (c.suggestedOp !== "SUPERSEDE") continue;
    if (!verifiedInboxIds.has(c.inboxId)) continue;
    supersededMap.set(`${c.targetFile}:${c.targetLine}`, c);
  }

  const candidates = [];
  const pinWarnings = [];
  const zeroHitWindowMs = zeroHitDays * DAY_MS;

  for (const ent of activeEntries) {
    const raw = ent.raw ?? "";
    const isPinned = /\[pin\]/i.test(raw);
    const lookup = lookupMemoryUtility(ledger, raw);
    const key = lookup?.key ?? memoryEntryKey(raw);
    const uEntry = lookup?.entry ?? null;
    const { rawUtility, utilityDelta } = computeUtilityScore(uEntry);
    const reasons = [];

    // 條件 1：負效用過高
    if (isNegativeUtility(uEntry)) {
      const msg = `負效用過高（upvotes=${uEntry.upvotes}, downvotes=${uEntry.downvotes}, score=${rawUtility}）`;
      reasons.push({ code: "negative_utility", detail: msg });
      if (isPinned) {
        pinWarnings.push({
          file: ent.file,
          line: ent.line,
          key,
          upvotes: uEntry.upvotes,
          downvotes: uEntry.downvotes,
          rawUtility,
          preview: raw.trim().slice(0, 100),
          message: `[pin] 條目負效用過高（${uEntry.upvotes}↑/${uEntry.downvotes}↓），請人工複檢或摘除 [pin]`,
        });
      }
    }

    // 條件 2：引用斷徑
    const fileBroken = brokenByFile.get(ent.file) ?? [];
    const matchedBroken = fileBroken.filter((ref) => raw.includes(`\`${ref}\``) || raw.includes(ref));
    if (matchedBroken.length > 0) {
      reasons.push({
        code: "broken_path",
        detail: `引用路徑已不存在：${matchedBroken.slice(0, 3).join(", ")}`,
      });
    }

    // 條件 3：長期零命中（非 [pin] 條目，> 90 天零命中；以 lastHitAt 判定，不受 UPVOTE/DOWNVOTE 覆蓋）
    if (!isPinned) {
      const hits = Number.isFinite(uEntry?.hits) ? uEntry.hits : 0;
      const lastHitMs = resolveLastHitMs(uEntry);
      const entryDateMs = latestDateMs(raw);

      if (hits === 0 && entryDateMs > 0 && now - entryDateMs > zeroHitWindowMs) {
        const days = Math.floor((now - entryDateMs) / DAY_MS);
        reasons.push({
          code: "zero_hit_90d",
          detail: `距建立日已 ${days} 天（> ${zeroHitDays} 天）且零命中`,
        });
      } else if (hits > 0 && Number.isFinite(lastHitMs) && now - lastHitMs > zeroHitWindowMs) {
        const days = Math.floor((now - lastHitMs) / DAY_MS);
        reasons.push({
          code: "zero_hit_90d",
          detail: `距上次命中已 ${days} 天（> ${zeroHitDays} 天）且期間零命中`,
        });
      }
    }

    // 條件 4：已被已驗證新候選取代／衝突淘汰
    const sup = supersededMap.get(`${ent.file}:${ent.line}`);
    if (sup) {
      reasons.push({
        code: "superseded",
        detail: `已被 VERIFIED 候選 ${sup.inboxId} 取代（${sup.reason}）`,
      });
    }

    if (reasons.length > 0) {
      candidates.push({
        file: ent.file,
        line: ent.line,
        section: ent.section ?? "",
        key,
        pinned: isPinned,
        hits: uEntry?.hits ?? 0,
        upvotes: uEntry?.upvotes ?? 0,
        downvotes: uEntry?.downvotes ?? 0,
        rawUtility,
        utilityDelta,
        reasons,
        preview: raw.trim().slice(0, 120),
      });
    }
  }

  return { candidates, pinWarnings };
}

/**
 * 計算記憶系統五大核心指標（§6.1）：
 *   1. snr（沉澱信噪比）：目標 ≥ 60%
 *   2. verifiedAdmissionRate（驗證入庫率）：目標 ≥ 85%
 *   3. repeatPitfallCount（30 天重複踩坑次數）：目標趨近 0
 *   4. hitRate30d（30 天條目存活與命中率）：目標 ≥ 40%
 *   5. contextCompression（上下文壓縮比與體量）：目標 ≤ maxChars
 */
export function computeMemoryMetrics(ctx, {
  activeEntries = [],
  memoryChars = 0,
  maxChars = 4000,
  ledger = null,
  events = null,
  now = Date.now(),
} = {}) {
  const effectiveLedger = ledger ?? loadUtilityLedger(ctx);
  const allEvents = Array.isArray(events) ? events : readMetricsEvents(ctx);
  const distillEvents = allEvents.filter((e) => e.event === "distill");

  // 1. 沉澱信噪比（SNR）
  let totalMerged = 0;
  let totalInbox = 0;
  let totalVerified = 0;
  let totalEligibleForVerify = 0;
  let totalRawInboxChars = 0;

  for (const ev of distillEvents) {
    const merged = Number.isFinite(ev.mergedCount) ? Math.max(0, ev.mergedCount) : 0;
    const rawInboxTotal = Number.isFinite(ev.inboxTotal) ? Math.max(0, ev.inboxTotal) : merged;
    const inboxTotal = Math.max(rawInboxTotal, merged);
    const prefCount = Number.isFinite(ev.preferenceCount) ? Math.min(merged, Math.max(0, ev.preferenceCount)) : 0;
    const eligible = Math.max(0, merged - prefCount);
    const verified = Number.isFinite(ev.verifiedCount) ? Math.min(eligible, Math.max(0, ev.verifiedCount)) : 0;
    const rawChars = Number.isFinite(ev.rawInboxChars) ? Math.max(0, ev.rawInboxChars) : 0;

    totalMerged += merged;
    totalInbox += inboxTotal;
    totalVerified += verified;
    totalEligibleForVerify += eligible;
    totalRawInboxChars += rawChars;
  }

  const snrValue = totalInbox > 0 ? Number((totalMerged / totalInbox).toFixed(4)) : null;
  const snrStatus = snrValue === null ? "NO_DATA" : snrValue >= SNR_TARGET ? "OK" : "RED";

  // 2. 驗證入庫率
  const verifiedValue =
    totalEligibleForVerify > 0
      ? Number((totalVerified / totalEligibleForVerify).toFixed(4))
      : null;
  const verifiedStatus =
    verifiedValue === null ? "NO_DATA" : verifiedValue >= VERIFIED_ADMISSION_TARGET ? "OK" : "WARN";

  // 3. 重複踩坑率（30 天）
  let repeatPitfallCount = 0;
  for (const ev of allEvents) {
    if (ev.event !== "repeat_pitfall") continue;
    const ms = Date.parse(ev.ts);
    if (Number.isFinite(ms) && now - ms <= WINDOW_30D_MS) {
      repeatPitfallCount += Number.isFinite(ev.count) ? Math.max(1, ev.count) : 1;
    }
  }
  const repeatPitfallStatus = repeatPitfallCount === 0 ? "OK" : "RED";

  // 4. 條目存活與命中率（30 天；以 lastHitAt 判定，不受 UPVOTE/DOWNVOTE 覆蓋）
  const activeCount = activeEntries.length;
  let hitEntries30d = 0;
  for (const ent of activeEntries) {
    const lookup = lookupMemoryUtility(effectiveLedger, ent.raw ?? "");
    const u = lookup?.entry;
    if (!u || !Number.isFinite(u.hits) || u.hits < 1) continue;
    const ms = resolveLastHitMs(u);
    if (Number.isFinite(ms) && now - ms <= WINDOW_30D_MS) {
      hitEntries30d += 1;
    }
  }
  const hitRateValue = activeCount > 0 ? Number((hitEntries30d / activeCount).toFixed(4)) : null;
  const hitRateStatus =
    hitRateValue === null ? "NO_DATA" : hitRateValue >= HIT_RATE_30D_TARGET ? "OK" : "WARN";

  // 5. 上下文壓縮比
  const usageRatio = maxChars > 0 ? Number((memoryChars / maxChars).toFixed(4)) : 0;
  const avgCharsPerEntry = activeCount > 0 ? Number((memoryChars / activeCount).toFixed(1)) : 0;
  const compressionRatio =
    totalRawInboxChars > 0 ? Number((memoryChars / totalRawInboxChars).toFixed(4)) : null;
  const compressionStatus =
    memoryChars > maxChars ? "RED" : usageRatio >= WARN_USAGE_RATIO ? "WARN" : "OK";

  return {
    snr: {
      value: snrValue,
      target: SNR_TARGET,
      status: snrStatus,
      mergedCount: totalMerged,
      inboxTotal: totalInbox,
      distillRuns: distillEvents.length,
    },
    verifiedAdmissionRate: {
      value: verifiedValue,
      target: VERIFIED_ADMISSION_TARGET,
      status: verifiedStatus,
      verifiedCount: totalVerified,
      eligibleMergedCount: totalEligibleForVerify,
    },
    repeatPitfall30d: {
      count: repeatPitfallCount,
      target: 0,
      status: repeatPitfallStatus,
    },
    hitRate30d: {
      value: hitRateValue,
      target: HIT_RATE_30D_TARGET,
      status: hitRateStatus,
      hitEntries: hitEntries30d,
      activeEntries: activeCount,
    },
    contextCompression: {
      memoryChars,
      maxChars,
      usageRatio,
      activeEntries: activeCount,
      avgCharsPerEntry,
      rawInboxChars: totalRawInboxChars,
      compressionRatio,
      status: compressionStatus,
    },
  };
}
