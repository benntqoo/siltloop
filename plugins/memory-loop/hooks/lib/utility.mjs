// skill-forge v2 Phase 3 — Utility Ledger（命中與回饋計分帳本）
//
// 硬決議 D-SF3：
//   - 命中與回饋計分獨立存於 <memoryDir>/.utility.json，不回寫進 MEMORY.md 或 SKILL.md 正文
//   - utilityScore = upvotes - 2 * downvotes，注入加權 utilityDelta = clamp(rawUtility, -6, +6)
//   - 同一 session_id 對同一鍵至多計 1 次 HIT 與 1 次回饋（UPVOTE / DOWNVOTE）
//   - 檔案缺失、損毀或格式不符時一律 fail-open 視為空帳本（所有條目 utilityScore = 0）

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const UTILITY_FILENAME = ".utility.json";
export const UTILITY_VERSION = 1;
export const UTILITY_CLAMP_MIN = -6;
export const UTILITY_CLAMP_MAX = 6;
export const MAX_TRACKED_SESSIONS = 50;

export const UTILITY_EVENTS = ["HIT", "UPVOTE", "DOWNVOTE"];
export const UTILITY_KINDS = ["memory", "skill"];

const SHORT_ID_TAG_RE = /\[#([0-9a-f]{6,16})\]/i;
const HEX_ID_RE = /^\[?#?([0-9a-f]{6,16})\]?$/i;

function emptyLedger() {
  return { version: UTILITY_VERSION, updatedAt: null, entries: {}, sessions: {} };
}

function writeJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
  renameSync(tmp, filePath);
}

/** Utility Ledger 預設路徑：<memoryDir>/.utility.json。 */
export function utilityLedgerPath(ctx) {
  return join(ctx.memoryDir, UTILITY_FILENAME);
}

/**
 * 為 MEMORY.md 單條記憶計算穩定鍵：
 * - 若條目含行尾／內嵌短 ID 註記 `[#a1b2c3d4]` → `mem:<id>`
 * - 否則取正規化正文前 80 字元的 SHA-256 前 16 位 → `mem:<hash>`
 */
export function memoryEntryKey(rawEntry) {
  const text = String(rawEntry ?? "").trim();
  const idMatch = SHORT_ID_TAG_RE.exec(text);
  if (idMatch) {
    return `mem:${idMatch[1].toLowerCase()}`;
  }
  const normalized = text
    .replace(/^[-*]\s+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 80);
  const hash = createHash("sha256").update(normalized).digest("hex").slice(0, 16);
  return `mem:${hash}`;
}

/** 技能條目鍵：`skill:<name>`。 */
export function skillEntryKey(name) {
  return `skill:${String(name ?? "").trim()}`;
}

/** 正規化使用者傳入的 ID 或鍵（支援 mem:xxx、skill:xxx、#a1b2c3d4、a1b2c3d4）。 */
export function normalizeUtilityKey(idOrKey, kind = "memory") {
  const raw = String(idOrKey ?? "").trim();
  if (!raw) return null;
  if (/^mem:/i.test(raw)) return `mem:${raw.slice(4).trim().toLowerCase()}`;
  if (/^skill:/i.test(raw)) return `skill:${raw.slice(6).trim()}`;
  if (kind === "skill") return skillEntryKey(raw);
  const hex = HEX_ID_RE.exec(raw);
  if (hex) return `mem:${hex[1].toLowerCase()}`;
  return `mem:${raw}`;
}

/** 讀取 Utility Ledger；缺失、損毀或格式不符一律 fail-open 回空帳本。 */
export function loadUtilityLedger(ctx) {
  const file = utilityLedgerPath(ctx);
  if (!existsSync(file)) return emptyLedger();
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return emptyLedger();
    const entries =
      parsed.entries && typeof parsed.entries === "object" && !Array.isArray(parsed.entries)
        ? parsed.entries
        : {};
    const sessions =
      parsed.sessions && typeof parsed.sessions === "object" && !Array.isArray(parsed.sessions)
        ? parsed.sessions
        : {};
    return {
      version: UTILITY_VERSION,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      entries,
      sessions,
    };
  } catch {
    return emptyLedger();
  }
}

/** 原子寫回 Utility Ledger，並對 sessions 套用 LRU 剪枝（上限 50）。 */
export function saveUtilityLedger(ctx, ledger, { now = Date.now() } = {}) {
  const file = utilityLedgerPath(ctx);
  const entries = ledger?.entries && typeof ledger.entries === "object" ? { ...ledger.entries } : {};
  const sessions = ledger?.sessions && typeof ledger.sessions === "object" ? { ...ledger.sessions } : {};
  const keys = Object.keys(sessions);
  if (keys.length > MAX_TRACKED_SESSIONS) {
    for (const oldKey of keys.slice(0, keys.length - MAX_TRACKED_SESSIONS)) {
      delete sessions[oldKey];
    }
  }
  const out = {
    version: UTILITY_VERSION,
    updatedAt: new Date(now).toISOString(),
    entries,
    ...(Object.keys(sessions).length > 0 ? { sessions } : {}),
  };
  writeJsonAtomic(file, out);
  return out;
}

/**
 * 查詢某條記憶在帳本中的紀錄：
 * - 先精確比對 `memoryEntryKey(rawEntry)`
 * - 若為短 ID（如 `mem:a1b2c3d4`）且精確鍵不存在，容許前綴匹配完整 16 位指紋鍵（唯一命中時）
 */
export function lookupMemoryUtility(ledger, rawEntry) {
  if (!ledger || !ledger.entries || typeof ledger.entries !== "object") return null;
  const key = memoryEntryKey(rawEntry);
  if (Object.prototype.hasOwnProperty.call(ledger.entries, key)) {
    return { key, entry: ledger.entries[key] };
  }
  if (key.startsWith("mem:") && key.length >= 10 && key.length < 20) {
    const matches = Object.keys(ledger.entries).filter((k) => k.startsWith(key));
    if (matches.length === 1) {
      return { key: matches[0], entry: ledger.entries[matches[0]] };
    }
  }
  return null;
}

/**
 * 計算效用分數與注入排序加權（§4.4）：
 *   rawUtility   = upvotes - 2 * downvotes
 *   utilityDelta = clamp(rawUtility, -6, +6)
 */
export function computeUtilityScore(entry) {
  if (!entry || typeof entry !== "object") {
    return { rawUtility: 0, utilityDelta: 0 };
  }
  const upvotes = Number.isFinite(entry.upvotes) ? Math.max(0, entry.upvotes) : 0;
  const downvotes = Number.isFinite(entry.downvotes) ? Math.max(0, entry.downvotes) : 0;
  const rawUtility = upvotes - 2 * downvotes;
  const utilityDelta = Math.max(UTILITY_CLAMP_MIN, Math.min(UTILITY_CLAMP_MAX, rawUtility));
  return { rawUtility, utilityDelta };
}

/** 負效用告警／退役判定（§4.4 & §5.3）：downvotes >= 2 && downvotes > upvotes。 */
export function isNegativeUtility(entry) {
  if (!entry || typeof entry !== "object") return false;
  const upvotes = Number.isFinite(entry.upvotes) ? Math.max(0, entry.upvotes) : 0;
  const downvotes = Number.isFinite(entry.downvotes) ? Math.max(0, entry.downvotes) : 0;
  return downvotes >= 2 && downvotes > upvotes;
}

/**
 * 記錄單筆效用事件（HIT / UPVOTE / DOWNVOTE）。
 * 當提供 sessionId 時，強制同一 session 對同一鍵至多計 1 次 HIT 與 1 次回饋（UPVOTE 或 DOWNVOTE）。
 */
export function recordUtilityEvent(ctx, {
  key,
  kind,
  ref = "",
  event,
  reason = "",
  sessionId = "",
  now = Date.now(),
} = {}) {
  const ev = String(event ?? "").trim().toUpperCase();
  if (!UTILITY_EVENTS.includes(ev)) {
    return { error: `未知效用事件「${event}」—— 只認 ${UTILITY_EVENTS.join(" / ")}` };
  }
  const inferredKind =
    kind && UTILITY_KINDS.includes(String(kind).trim().toLowerCase())
      ? String(kind).trim().toLowerCase()
      : String(key ?? "").toLowerCase().startsWith("skill:")
        ? "skill"
        : "memory";
  const normKey = normalizeUtilityKey(key, inferredKind);
  if (!normKey) return { error: "缺少條目鍵或 ID" };

  const ledger = loadUtilityLedger(ctx);
  const sid = String(sessionId ?? "").trim();

  // 檢查同會話去重
  if (sid) {
    const sess = ledger.sessions[sid] && typeof ledger.sessions[sid] === "object"
      ? ledger.sessions[sid]
      : { hits: [], feedback: {} };
    const hitsArr = Array.isArray(sess.hits) ? sess.hits : [];
    const fbMap = sess.feedback && typeof sess.feedback === "object" ? sess.feedback : {};
    if (ev === "HIT" && hitsArr.includes(normKey)) {
      const existing = ledger.entries[normKey] ?? null;
      return { recorded: false, deduplicated: true, key: normKey, event: ev, entry: existing };
    }
    if ((ev === "UPVOTE" || ev === "DOWNVOTE") && Object.prototype.hasOwnProperty.call(fbMap, normKey)) {
      const existing = ledger.entries[normKey] ?? null;
      return { recorded: false, deduplicated: true, key: normKey, event: ev, entry: existing };
    }
    // 刷新會話 LRU 序
    delete ledger.sessions[sid];
    if (ev === "HIT") {
      ledger.sessions[sid] = { hits: [...hitsArr, normKey], feedback: fbMap };
    } else {
      ledger.sessions[sid] = { hits: hitsArr, feedback: { ...fbMap, [normKey]: ev.toLowerCase() } };
    }
  }

  const ts = new Date(now).toISOString();
  const prev = ledger.entries[normKey];
  const entry = prev && typeof prev === "object"
    ? {
        kind: prev.kind || inferredKind,
        ref: prev.ref || String(ref ?? "").trim(),
        hits: Number.isFinite(prev.hits) ? prev.hits : 0,
        upvotes: Number.isFinite(prev.upvotes) ? prev.upvotes : 0,
        downvotes: Number.isFinite(prev.downvotes) ? prev.downvotes : 0,
        lastUsedAt: prev.lastUsedAt ?? ts,
        lastOutcome: prev.lastOutcome ?? null,
        ...(prev.archived ? { archived: true } : {}),
        ...(prev.lastReason ? { lastReason: prev.lastReason } : {}),
      }
    : {
        kind: inferredKind,
        ref: String(ref ?? "").trim(),
        hits: 0,
        upvotes: 0,
        downvotes: 0,
        lastUsedAt: ts,
        lastOutcome: null,
      };

  if (String(ref ?? "").trim() && !entry.ref) {
    entry.ref = String(ref).trim();
  }
  if (ev === "HIT") {
    entry.hits += 1;
    entry.lastUsedAt = ts;
  } else if (ev === "UPVOTE") {
    entry.upvotes += 1;
    entry.lastOutcome = "upvote";
    entry.lastUsedAt = ts;
    if (String(reason ?? "").trim()) entry.lastReason = String(reason).trim();
  } else if (ev === "DOWNVOTE") {
    entry.downvotes += 1;
    entry.lastOutcome = "downvote";
    entry.lastUsedAt = ts;
    if (String(reason ?? "").trim()) entry.lastReason = String(reason).trim();
  }

  ledger.entries[normKey] = entry;
  try {
    saveUtilityLedger(ctx, ledger, { now });
  } catch (e) {
    return { error: `寫入 Utility Ledger 失敗：${String(e?.message ?? e)}` };
  }

  const score = computeUtilityScore(entry);
  return {
    recorded: true,
    deduplicated: false,
    key: normKey,
    event: ev,
    entry,
    ...score,
  };
}

/** 標記條目已歸檔（ARCHIVE / SUPERSEDE 副作用；若帳本無該鍵則靜默略過）。 */
export function markUtilityArchived(ctx, key, { now = Date.now() } = {}) {
  const normKey = normalizeUtilityKey(key, "memory");
  if (!normKey) return { updated: false };
  try {
    const ledger = loadUtilityLedger(ctx);
    let targetKey = null;
    if (Object.prototype.hasOwnProperty.call(ledger.entries, normKey)) {
      targetKey = normKey;
    } else if (normKey.startsWith("mem:") && normKey.length >= 10 && normKey.length < 20) {
      const matches = Object.keys(ledger.entries).filter((k) => k.startsWith(normKey));
      if (matches.length === 1) targetKey = matches[0];
    }
    if (!targetKey) return { updated: false };
    ledger.entries[targetKey] = {
      ...ledger.entries[targetKey],
      archived: true,
      archivedAt: new Date(now).toISOString(),
    };
    saveUtilityLedger(ctx, ledger, { now });
    return { updated: true, key: targetKey };
  } catch {
    return { updated: false };
  }
}

/** 因誤導修訂（EDIT）時重置 downvotes 並留存修訂紀錄（§5.1）。 */
export function resetUtilityDownvotes(ctx, key, { reason = "", now = Date.now() } = {}) {
  const normKey = normalizeUtilityKey(key, "memory");
  if (!normKey) return { updated: false };
  try {
    const ledger = loadUtilityLedger(ctx);
    let targetKey = null;
    if (Object.prototype.hasOwnProperty.call(ledger.entries, normKey)) {
      targetKey = normKey;
    } else if (normKey.startsWith("mem:") && normKey.length >= 10 && normKey.length < 20) {
      const matches = Object.keys(ledger.entries).filter((k) => k.startsWith(normKey));
      if (matches.length === 1) targetKey = matches[0];
    }
    if (!targetKey) return { updated: false };
    const prev = ledger.entries[targetKey];
    ledger.entries[targetKey] = {
      ...prev,
      downvotes: 0,
      lastResetAt: new Date(now).toISOString(),
      ...(String(reason ?? "").trim() ? { lastResetReason: String(reason).trim() } : {}),
    };
    saveUtilityLedger(ctx, ledger, { now });
    return { updated: true, key: targetKey };
  } catch {
    return { updated: false };
  }
}
