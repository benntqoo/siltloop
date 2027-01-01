// skill-forge v2 Phase 3 單元與 CLI 測試：
//   1. utility.mjs：.utility.json 讀寫、fail-open 損毀容錯、HIT/UPVOTE/DOWNVOTE 同會話去重、
//      utilityScore = upvotes - 2 * downvotes 與 [-6, +6] 截斷、短 ID 前綴匹配
//   2. memory-ops.mjs：rankAndSelectMemory() 負分降權排序與 recall-memory.mjs HIT 記帳
//   3. metrics.mjs + auditMemory：四類退役候選（負效用 / 斷徑 / 90 天零命中 / 已被取代）與 [pin] 負分高優先警告
//   4. .metrics.jsonl + audit --metrics：SNR、驗證入庫率（排除 preference）、30 天重複踩坑、30 天命中率、壓縮比精度
//   5. project.mjs CLI（feedback / audit --metrics）與 skill-budget.mjs --metrics [--json]
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pluginFile } from "./support/plugin-file.mjs";
import { addFact } from "../plugins/memory-loop/hooks/lib/store.mjs";
import {
  applyDeltaPlan,
  auditMemory,
  rankAndSelectMemory,
} from "../plugins/memory-loop/hooks/lib/memory-ops.mjs";
import {
  UTILITY_CLAMP_MAX,
  UTILITY_CLAMP_MIN,
  computeUtilityScore,
  isNegativeUtility,
  loadUtilityLedger,
  lookupMemoryUtility,
  memoryEntryKey,
  recordUtilityEvent,
  skillEntryKey,
  utilityLedgerPath,
} from "../plugins/memory-loop/hooks/lib/utility.mjs";
import {
  appendMetricsEvent,
  computeMemoryMetrics,
  metricsLogPath,
  readMetricsEvents,
} from "../plugins/memory-loop/hooks/lib/metrics.mjs";
import { main as memoryCli, resolveProject } from "../plugins/memory-loop/hooks/lib/project.mjs";
import {
  collectSkills,
  computeSkillMetrics,
  main as skillBudgetCli,
} from "../plugins/skill-forge/scripts/skill-budget.mjs";
import {
  detectAndRecordRepeatPitfall,
  recordPostToolUse,
} from "../plugins/skill-forge/hooks/lib/signals.mjs";

const RECALL_HOOK = pluginFile(import.meta.url, "../plugins/memory-loop/hooks/recall-memory.mjs");
const STOP_HOOK = pluginFile(import.meta.url, "../plugins/skill-forge/hooks/stop-skill-nudge.mjs");
const PROJECT_CLI = pluginFile(import.meta.url, "../plugins/memory-loop/hooks/lib/project.mjs");
const SKILL_BUDGET_CLI = pluginFile(import.meta.url, "../plugins/skill-forge/scripts/skill-budget.mjs");

function withRepo(files, fn, { initGit = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "sf-v2-p3-"));
  if (initGit) {
    spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf-8" });
    spawnSync("git", ["config", "user.email", "test@example.com"], { cwd: root, encoding: "utf-8" });
    spawnSync("git", ["config", "user.name", "Test User"], { cwd: root, encoding: "utf-8" });
  } else {
    mkdirSync(join(root, ".git"), { recursive: true });
  }
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf-8");
  }
  try {
    return fn(root, resolveProject(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("utility.mjs：utilityScore = upvotes - 2 * downvotes 公式、[-6,+6] 截斷、同會話去重與 fail-open", () => {
  assert.deepEqual(computeUtilityScore(null), { rawUtility: 0, utilityDelta: 0 });
  assert.deepEqual(computeUtilityScore({ upvotes: 4, downvotes: 0 }), { rawUtility: 4, utilityDelta: 4 });
  assert.deepEqual(computeUtilityScore({ upvotes: 0, downvotes: 1 }), { rawUtility: -2, utilityDelta: -2 });
  assert.deepEqual(computeUtilityScore({ upvotes: 0, downvotes: 2 }), { rawUtility: -4, utilityDelta: -4 });
  assert.deepEqual(computeUtilityScore({ upvotes: 1, downvotes: 5 }), { rawUtility: -9, utilityDelta: UTILITY_CLAMP_MIN });
  assert.deepEqual(computeUtilityScore({ upvotes: 10, downvotes: 0 }), { rawUtility: 10, utilityDelta: UTILITY_CLAMP_MAX });

  assert.equal(isNegativeUtility({ upvotes: 0, downvotes: 1 }), false);
  assert.equal(isNegativeUtility({ upvotes: 2, downvotes: 2 }), false);
  assert.equal(isNegativeUtility({ upvotes: 1, downvotes: 2 }), true);

  withRepo({}, (_root, ctx) => {
    // 缺失檔案 → 空帳本 fail-open
    assert.deepEqual(loadUtilityLedger(ctx).entries, {});

    // 損毀 JSON → 空帳本 fail-open
    mkdirSync(ctx.memoryDir, { recursive: true });
    writeFileSync(utilityLedgerPath(ctx), "{broken-json", "utf-8");
    assert.deepEqual(loadUtilityLedger(ctx).entries, {});

    // 記錄 HIT / UPVOTE / DOWNVOTE 與同會話防重複
    const now = Date.parse("2027-01-02T02:00:00Z");
    const h1 = recordUtilityEvent(ctx, { key: "mem:a1b2c3d4e5f60718", event: "HIT", sessionId: "sess-1", now });
    assert.equal(h1.recorded, true);
    assert.equal(h1.entry.hits, 1);

    const h1Dup = recordUtilityEvent(ctx, { key: "mem:a1b2c3d4e5f60718", event: "HIT", sessionId: "sess-1", now });
    assert.equal(h1Dup.recorded, false);
    assert.equal(h1Dup.deduplicated, true);

    const u1 = recordUtilityEvent(ctx, { key: "mem:a1b2c3d4e5f60718", event: "UPVOTE", sessionId: "sess-1", now });
    assert.equal(u1.recorded, true);
    assert.equal(u1.entry.upvotes, 1);

    // 同一 session 不可再記第二次回饋（即使是 DOWNVOTE）
    const d1Dup = recordUtilityEvent(ctx, { key: "mem:a1b2c3d4e5f60718", event: "DOWNVOTE", sessionId: "sess-1", now });
    assert.equal(d1Dup.recorded, false);
    assert.equal(d1Dup.deduplicated, true);

    // 不同 session 可正常累計
    const d2 = recordUtilityEvent(ctx, { key: "mem:a1b2c3d4e5f60718", event: "DOWNVOTE", sessionId: "sess-2", now });
    assert.equal(d2.recorded, true);
    assert.equal(d2.entry.downvotes, 1);
    assert.equal(d2.rawUtility, -1);

    // 短 ID 標籤 `[#a1b2c3d4]` 前綴對齊完整 16 位指紋鍵
    const ledger = loadUtilityLedger(ctx);
    const lookup = lookupMemoryUtility(ledger, "- Hook scripts must use .mjs [#a1b2c3d4]");
    assert.ok(lookup);
    assert.equal(lookup.key, "mem:a1b2c3d4e5f60718");
    assert.equal(lookup.entry.hits, 1);
  });
});

test("rankAndSelectMemory：utilityScore = upvotes - 2 * downvotes 負分降權排序", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const badPitfall = `- pitfall 誤導舊坑：已經過時的做法，連續造成失敗 ${"x".repeat(95)} [#deadbeef]`;
  const goodFact = `- fact 實證有效：確認過的新版做法，穩定通過驗證 ${"y".repeat(95)} [#cafebabe]`;
  const filler = `- 一般說明條目，用於撐開長度以觸發 maxChars 裁剪 ${"z".repeat(95)}`;

  const mem = [
    "<!-- memory-loop -->",
    "# 專案記憶",
    "## 規則與坑",
    badPitfall,
    goodFact,
    filler,
  ].join("\n");

  // 無帳本時：badPitfall（pitfall +2）優先於 goodFact（fact +1）
  const withoutLedger = rankAndSelectMemory(mem, { maxChars: 340, now });
  assert.equal(withoutLedger.truncated, true);
  assert.match(withoutLedger.text, /#deadbeef/);

  // 加上帳本：badPitfall 被 downvote 2 次（-4 → 淨分 -2），goodFact 被 upvote 2 次（+2 → 淨分 +3）
  const ledger = {
    version: 1,
    entries: {
      "mem:deadbeef": { kind: "memory", hits: 3, upvotes: 0, downvotes: 2, lastUsedAt: "2027-01-01T00:00:00Z" },
      "mem:cafebabe": { kind: "memory", hits: 3, upvotes: 2, downvotes: 0, lastUsedAt: "2027-01-01T00:00:00Z" },
    },
  };
  const withLedger = rankAndSelectMemory(mem, { maxChars: 340, now, utilityLedger: ledger });
  assert.equal(withLedger.truncated, true);
  assert.match(withLedger.text, /#cafebabe/, "正向效用條目應優先入選");
  assert.doesNotMatch(withLedger.text, /#deadbeef/, "負分降權條目應被優先裁出熱層注入");
});

test("recall-memory.mjs：SessionStart 注入時對命中工作樹異動路徑的條目計 HIT（同 session 去重）", () => {
  const mem = [
    "<!-- memory-loop -->",
    "# 專案記憶",
    "## 坑",
    "- pitfall 修改 `src/core/planner.mjs` 時須保留原子落盤語意（2027-01-01）[#11223344]",
    "- fact 其他無關模組 `docs/other.md` 的紀錄（2027-01-01）[#55667788]",
  ].join("\n");

  withRepo(
    {
      ".agents/memory/MEMORY.md": mem,
      "src/core/planner.mjs": "export const v = 1;\n",
    },
    (root, ctx) => {
      spawnSync("git", ["add", "."], { cwd: root, encoding: "utf-8" });
      spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: root, encoding: "utf-8" });
      // 製造工作樹未提交改動
      writeFileSync(join(root, "src/core/planner.mjs"), "export const v = 2;\n", "utf-8");

      const payload = JSON.stringify({
        hook_event_name: "SessionStart",
        session_id: "sess-recall-1",
        cwd: root,
      });
      const fakeHome = mkdtempSync(join(tmpdir(), "sf-v2-p3-recall-home-"));
      const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome };
      try {
        const r1 = spawnSync(process.execPath, [RECALL_HOOK], { input: payload, encoding: "utf-8", env });
        assert.equal(r1.status, 0);
        assert.match(r1.stdout, /planner\.mjs/);

        const ledger1 = loadUtilityLedger(ctx);
        assert.equal(ledger1.entries["mem:11223344"]?.hits, 1, "命中異動路徑的注入條目應計 1 次 HIT");
        assert.equal(ledger1.entries["mem:55667788"], undefined, "未命中異動路徑的條目不應計 HIT");

        // 同一 session 重跑一次 → 去重不重複加分
        const r2 = spawnSync(process.execPath, [RECALL_HOOK], { input: payload, encoding: "utf-8", env });
        assert.equal(r2.status, 0);
        const ledger2 = loadUtilityLedger(ctx);
        assert.equal(ledger2.entries["mem:11223344"]?.hits, 1);
      } finally {
        rmSync(fakeHome, { recursive: true, force: true });
      }
    },
    { initGit: true },
  );
});

test("auditMemory：90 天零命中／負效用／斷徑／已被取代四類退役清單與 [pin] 負分高優先警告", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const pinnedNeg = "- [pin] 置頂但已誤導的舊規則（2026-12-20）[#aaaa1111]";
  const oldZeroHit = "- 超過 90 天零命中的普通條目（2026-08-01）[#bbbb2222]";
  const pinnedOld = "- [pin] 超過 90 天零命中但有置頂保護（2026-08-01）[#cccc3333]";
  const brokenRef = "- 引用已刪除路徑 `src/removed.mjs` 的條目（2026-12-28）[#dddd4444]";
  const activeFresh = "- 近期有命中的活躍條目（2026-12-29）[#eeee5555]";
  const oldKey = "- `src/config.mjs` 的 `metadataBudget` 舊預設為 10000（2026-12-25）[#ffff6666]";

  const mem = [
    "<!-- memory-loop -->",
    "# 專案記憶",
    "## 規則",
    pinnedNeg,
    oldZeroHit,
    pinnedOld,
    brokenRef,
    activeFresh,
    oldKey,
  ].join("\n");

  withRepo(
    {
      "src/config.mjs": "export const metadataBudget = 20000;\n",
      ".agents/memory/MEMORY.md": mem,
    },
    (_root, ctx) => {
      // 寫入帳本：pinnedNeg 負效用（0↑ / 2↓）；activeFresh 近期命中
      recordUtilityEvent(ctx, { key: "mem:aaaa1111", event: "DOWNVOTE", now });
      recordUtilityEvent(ctx, { key: "mem:aaaa1111", event: "DOWNVOTE", now });
      recordUtilityEvent(ctx, { key: "mem:eeee5555", event: "HIT", now });

      // 收件箱新增一條已驗證（file_exists）取代 oldKey 的候選
      addFact(ctx, {
        type: "fact",
        fact: "src/config.mjs 的 metadataBudget 預設已改為 20000",
        files: ["src/config.mjs"],
        supersedes: "metadataBudget 舊預設為 10000",
        verify: { kind: "file_exists", ref: "src/config.mjs" },
      });

      const audit = auditMemory(ctx, { now });
      assert.equal(audit.ok, false);

      // [pin] 負效用高優先警告
      assert.equal(audit.pinWarnings.length, 1);
      assert.equal(audit.pinWarnings[0].key, "mem:aaaa1111");
      assert.ok(audit.warnings.some((w) => w.includes("[pin]")));

      const byKey = new Map(audit.retirementCandidates.map((c) => [c.key, c]));
      assert.ok(byKey.get("mem:aaaa1111")?.reasons.some((r) => r.code === "negative_utility"));
      assert.ok(byKey.get("mem:bbbb2222")?.reasons.some((r) => r.code === "zero_hit_90d"));
      assert.equal(byKey.has("mem:cccc3333"), false, "[pin] 條目不受 90 天零命中規則淘汰");
      assert.ok(byKey.get("mem:dddd4444")?.reasons.some((r) => r.code === "broken_path"));
      assert.equal(byKey.has("mem:eeee5555"), false, "近期有命中且健康的條目不列入退役");
      assert.ok(byKey.get("mem:ffff6666")?.reasons.some((r) => r.code === "superseded"));
    },
  );
});

test("SNR 與五大價值指標精度：applyDeltaPlan 寫 .metrics.jsonl + audit --metrics 燈號判定", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const baseMem = [
    "<!-- memory-loop -->",
    "# 專案記憶",
    "## 規則",
    "- 舊條目即將歸檔（2026-12-01）[#10101010]",
    "- 舊條目即將誤導修訂（2026-12-10）[#20202020]",
  ].join("\n");

  withRepo(
    {
      "src/app.mjs": "export const ok = true;\n",
      ".agents/memory/MEMORY.md": baseMem,
    },
    (_root, ctx) => {
      // 預先記帳：#10101010 有記錄、#20202020 有 2 次 downvote
      recordUtilityEvent(ctx, { key: "mem:10101010", event: "HIT", now });
      recordUtilityEvent(ctx, { key: "mem:20202020", event: "DOWNVOTE", now });
      recordUtilityEvent(ctx, { key: "mem:20202020", event: "DOWNVOTE", now });

      // 準備 3 條收件箱候選（1 條 VERIFIED pitfall、1 條 preference 無 verify、1 條將被丟棄）
      const f1 = addFact(ctx, {
        type: "pitfall",
        fact: "src/app.mjs 必須匯出 ok 常數",
        evidence: "實測驗證",
        files: ["src/app.mjs"],
        verify: { kind: "file_exists", ref: "src/app.mjs" },
      });
      const f2 = addFact(ctx, {
        type: "preference",
        fact: "輸出報告採繁體中文簡潔條列",
      });
      addFact(ctx, {
        type: "fact",
        fact: "這條雜訊候選蒸餾時丟棄",
      });

      // dryRun 不應寫 .metrics.jsonl
      const dry = applyDeltaPlan(
        ctx,
        {
          operations: [
            { op: "ADD", section: "規則", entry: `- src/app.mjs 必須匯出 ok 常數（2027-01-02）[#${f1.id.slice(0, 8)}]`, inboxIds: [f1.id] },
          ],
        },
        { dryRun: true, now },
      );
      assert.equal(dry.ok, true);
      assert.equal(existsSync(metricsLogPath(ctx)), false);

      // 正式套用：併入 2 條收件箱候選（ADD f1 + ADD f2）、人工維護 EDIT #20202020 並 resetDownvotes、ARCHIVE #10101010
      // 收件箱共 3 條候選（2 併入 / 3 總候選 → SNR = 0.6667 OK；驗證入庫率 1/1 = 1.0 OK）
      const applied = applyDeltaPlan(
        ctx,
        {
          operations: [
            { op: "ADD", section: "規則", entry: `- src/app.mjs 必須匯出 ok 常數（2027-01-02）[#${f1.id.slice(0, 8)}]`, inboxIds: [f1.id] },
            { op: "ADD", section: "規則", entry: `- 輸出報告採繁體中文簡潔條列（2027-01-02）[#${f2.id.slice(0, 8)}]`, inboxIds: [f2.id] },
            { op: "EDIT", targetRef: "#20202020", newEntry: "- 修訂後正確條目（2027-01-02）[#20202020]", reason: "修正誤導說法", resetDownvotes: true },
            { op: "ARCHIVE", targetRef: "#10101010", reason: "已過時" },
          ],
        },
        { now },
      );
      assert.equal(applied.applied, true);

      // Utility Ledger 副作用檢查：ARCHIVE 標 archived，EDIT resetDownvotes 歸零
      const ledger = loadUtilityLedger(ctx);
      assert.equal(ledger.entries["mem:10101010"]?.archived, true);
      assert.equal(ledger.entries["mem:20202020"]?.downvotes, 0);

      // 檢查 .metrics.jsonl 寫入（統一採收件箱候選口徑）
      const events = readMetricsEvents(ctx);
      assert.equal(events.length, 1);
      assert.equal(events[0].event, "distill");
      assert.equal(events[0].mergedCount, 2);
      assert.equal(events[0].mergedOps, 3);
      assert.equal(events[0].inboxTotal, 3);
      assert.equal(events[0].droppedCount, 1);
      assert.equal(events[0].verifiedCount, 1);
      assert.equal(events[0].preferenceCount, 1);

      // 幫 2 條活躍記憶記 30 天內 HIT（共 3 條活躍 → 2/3 = 66.7% ≥ 40% OK）
      recordUtilityEvent(ctx, { key: `mem:${f1.id.slice(0, 8)}`, event: "HIT", now });
      recordUtilityEvent(ctx, { key: "mem:20202020", event: "HIT", now });

      const audit1 = auditMemory(ctx, { includeMetrics: true, now });
      assert.equal(audit1.metrics.snr.value, 0.6667);
      assert.equal(audit1.metrics.snr.status, "OK");
      assert.equal(audit1.metrics.verifiedAdmissionRate.eligibleMergedCount, 1); // 2 merged inbox - 1 preference = 1
      assert.equal(audit1.metrics.verifiedAdmissionRate.value, 1);
      assert.equal(audit1.metrics.verifiedAdmissionRate.status, "OK");
      assert.equal(audit1.metrics.repeatPitfall30d.count, 0);
      assert.equal(audit1.metrics.repeatPitfall30d.status, "OK");
      assert.equal(audit1.metrics.hitRate30d.hitEntries, 2);
      assert.equal(audit1.metrics.hitRate30d.activeEntries, 3);
      assert.equal(audit1.metrics.hitRate30d.status, "OK");
      assert.equal(audit1.metrics.contextCompression.status, "OK");
      assert.ok(audit1.metrics.contextCompression.avgCharsPerEntry > 0);
      assert.ok(audit1.metrics.contextCompression.compressionRatio > 0);

      // 再追加一筆低信噪比蒸餾事件（1 併入 / 5 候選 → 累計 3/8 = 0.375 RED）與重複踩坑事件
      appendMetricsEvent(ctx, {
        ts: new Date(now).toISOString(),
        event: "distill",
        inboxTotal: 5,
        mergedCount: 1,
        droppedCount: 4,
        verifiedCount: 1,
        unverifiedCount: 0,
        preferenceCount: 0,
        rawInboxChars: 200,
      });
      appendMetricsEvent(ctx, {
        ts: new Date(now - 5 * 86400000).toISOString(),
        event: "repeat_pitfall",
        count: 1,
      });
      // 超過 30 天的舊踩坑不計入 30 天視窗
      appendMetricsEvent(ctx, {
        ts: new Date(now - 45 * 86400000).toISOString(),
        event: "repeat_pitfall",
        count: 3,
      });

      const audit2 = auditMemory(ctx, { includeMetrics: true, now });
      assert.equal(audit2.metrics.snr.value, 0.375);
      assert.equal(audit2.metrics.snr.status, "RED");
      assert.equal(audit2.metrics.repeatPitfall30d.count, 1);
      assert.equal(audit2.metrics.repeatPitfall30d.status, "RED");
      assert.ok(audit2.warnings.some((w) => w.includes("信噪比")));
      assert.ok(audit2.warnings.some((w) => w.includes("重复踩坑")));
    },
  );
});

test("project.mjs CLI：支援 feedback 與 audit --metrics 子命令", () => {
  withRepo(
    {
      ".agents/memory/MEMORY.md": "<!-- memory-loop -->\n## 規則\n- 測試條目（2027-01-01）[#abcdef12]\n",
    },
    (root) => {
      const fbUp = memoryCli(["feedback", "abcdef12", "upvote", "--cwd", root, "--session", "s1"]);
      assert.equal(fbUp.recorded, true);
      assert.equal(fbUp.key, "mem:abcdef12");
      assert.equal(fbUp.rawUtility, 1);

      const fbDown = memoryCli(["feedback", "mem:abcdef12", "downvote", "--reason", "規則過時", "--cwd", root, "--session", "s2"]);
      assert.equal(fbDown.recorded, true);
      assert.equal(fbDown.rawUtility, -1);

      const bad = memoryCli(["feedback", "abcdef12", "bogus", "--cwd", root]);
      assert.match(bad.error, /未知效用事件/);

      const cliOut = spawnSync(process.execPath, [PROJECT_CLI, "audit", "--metrics", "--cwd", root], { encoding: "utf-8" });
      assert.equal(cliOut.status, 0);
      const parsed = JSON.parse(cliOut.stdout);
      assert.ok(parsed.metrics);
      assert.ok(Array.isArray(parsed.retirementCandidates));
      assert.equal(parsed.metrics.contextCompression.activeEntries, 1);
    },
  );
});

test("skill-budget.mjs --metrics [--json]：整合預算、--lint 合規率、30 天命中率、負分與 90 天零命中技能清單", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const skillOk = [
    "---",
    "name: good-skill",
    "description: Use when running good checks.",
    "---",
    "",
    "## 驗證",
    "`npm test`",
  ].join("\n");
  const skillBadUtility = [
    "---",
    "name: noisy-skill",
    "description: Use when running noisy checks.",
    "---",
    "",
    "## 驗證",
    "`npm test`",
  ].join("\n");
  const skillStale = [
    "---",
    "name: stale-skill",
    "description: Use when running stale checks.",
    "extra_key: invalid",
    "---",
    "",
    "## 驗證",
    "`npm test`",
  ].join("\n");

  const home = mkdtempSync(join(tmpdir(), "sf-v2-p3-home-"));
  try {
    withRepo(
      {
        ".agents/skills/good-skill/SKILL.md": skillOk,
        ".agents/skills/noisy-skill/SKILL.md": skillBadUtility,
        ".agents/skills/stale-skill/SKILL.md": skillStale,
      },
      (root, ctx) => {
        // 把 stale-skill/SKILL.md mtime 設為 120 天前，驗證 90 天零命中偵測
        const staleFile = join(root, ".agents/skills/stale-skill/SKILL.md");
        const oldDate = new Date(now - 120 * 86400000);
        utimesSync(staleFile, oldDate, oldDate);

        // 記錄技能效用：good-skill 近期命中 + upvote；noisy-skill 2 次 downvote（負分）
        recordUtilityEvent(ctx, { key: skillEntryKey("good-skill"), kind: "skill", event: "HIT", now });
        recordUtilityEvent(ctx, { key: skillEntryKey("good-skill"), kind: "skill", event: "UPVOTE", now });
        recordUtilityEvent(ctx, { key: skillEntryKey("noisy-skill"), kind: "skill", event: "DOWNVOTE", now });
        recordUtilityEvent(ctx, { key: skillEntryKey("noisy-skill"), kind: "skill", event: "DOWNVOTE", now });

        const collected = collectSkills({ home, root, appDir: "" });
        const metrics = computeSkillMetrics(collected, { root, now });

        assert.equal(metrics.budget.status, "OK");
        assert.equal(metrics.lint.total, 3);
        assert.equal(metrics.lint.ok, 2);
        assert.equal(metrics.lint.warn, 1);
        assert.equal(metrics.lint.drop, 0);
        assert.equal(metrics.lint.status, "WARN");

        // 3 個專案技能中 1 個 30 天內命中 → 33.3% < 40% WARN
        assert.equal(metrics.hitRate30d.workspaceSkills, 3);
        assert.equal(metrics.hitRate30d.hitSkills, 1);
        assert.equal(metrics.hitRate30d.status, "WARN");

        // 負分技能清單
        assert.equal(metrics.negativeUtilitySkills.length, 1);
        assert.equal(metrics.negativeUtilitySkills[0].name, "noisy-skill");
        assert.equal(metrics.negativeUtilitySkills[0].rawUtility, -4);

        // 90 天零命中清單
        assert.equal(metrics.zeroHit90dSkills.length, 1);
        assert.equal(metrics.zeroHit90dSkills[0].name, "stale-skill");
        assert.ok(metrics.zeroHit90dSkills[0].ageDays >= 119);

        // 不自動刪除任何技能檔案
        assert.equal(existsSync(staleFile), true);
        assert.equal(existsSync(join(root, ".agents/skills/noisy-skill/SKILL.md")), true);

        // CLI --metrics（文字與 --json）
        const textOut = skillBudgetCli(["--metrics", "--root", root, "--home", home, "--app-dir", ""]);
        assert.match(textOut.text, /\[skill-audit --metrics\]/);
        assert.match(textOut.text, /noisy-skill/);
        assert.match(textOut.text, /stale-skill/);

        const jsonRun = spawnSync(
          process.execPath,
          [SKILL_BUDGET_CLI, "--metrics", "--json", "--root", root, "--home", home, "--app-dir", ""],
          { encoding: "utf-8" },
        );
        assert.equal(jsonRun.status, 0);
        const jsonOut = JSON.parse(jsonRun.stdout);
        assert.equal(jsonOut.negativeUtilitySkills.length, 1);
        assert.equal(jsonOut.zeroHit90dSkills.length, 1);
      },
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Phase 3 Gemini 審查回歸測試（S1–S5）
// ---------------------------------------------------------------------------

test("S1（lastHitAt 分離）：UPVOTE/DOWNVOTE 不得覆蓋 lastHitAt，避免灌水 30 天命中率或掩蓋 90 天零命中", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const daysAgo120 = now - 120 * 86400000;
  const mem = [
    "<!-- memory-loop -->",
    "# 專案記憶",
    "## 規則",
    "- 120 天前命中但今日被 downvote 的條目（2026-08-01）[#1111aaaa]",
    "- 從未命中但今日被 downvote 的舊條目（2026-08-01）[#2222bbbb]",
  ].join("\n");

  const skillText = [
    "---",
    "name: old-hit-skill",
    "description: Use when checking old hit separation.",
    "---",
    "",
    "## 驗證",
    "`npm test`",
  ].join("\n");

  const home = mkdtempSync(join(tmpdir(), "sf-v2-p3-s1-home-"));
  try {
    withRepo(
      {
        ".agents/memory/MEMORY.md": mem,
        ".agents/skills/old-hit-skill/SKILL.md": skillText,
      },
      (root, ctx) => {
        // 條目 1：120 天前 HIT，今日 DOWNVOTE
        const h1 = recordUtilityEvent(ctx, { key: "mem:1111aaaa", event: "HIT", now: daysAgo120 });
        assert.equal(h1.entry.lastHitAt, new Date(daysAgo120).toISOString());
        const d1 = recordUtilityEvent(ctx, { key: "mem:1111aaaa", event: "DOWNVOTE", now });
        assert.equal(d1.entry.lastHitAt, new Date(daysAgo120).toISOString(), "DOWNVOTE 不應覆寫 lastHitAt");
        assert.equal(d1.entry.lastUsedAt, new Date(now).toISOString());

        // 條目 2：從未 HIT，今日 DOWNVOTE
        const d2 = recordUtilityEvent(ctx, { key: "mem:2222bbbb", event: "DOWNVOTE", now });
        assert.equal(d2.entry.lastHitAt, null, "未曾 HIT 的條目 lastHitAt 應維持 null");

        const audit = auditMemory(ctx, { includeMetrics: true, now });
        assert.equal(audit.metrics.hitRate30d.hitEntries, 0, "120 天前 HIT 後今日 DOWNVOTE 不應計入 30 天命中");
        const byKey = new Map(audit.retirementCandidates.map((c) => [c.key, c]));
        assert.ok(byKey.get("mem:1111aaaa")?.reasons.some((r) => r.code === "zero_hit_90d"), "120 天前 HIT 仍應觸發 zero_hit_90d");
        assert.ok(byKey.get("mem:2222bbbb")?.reasons.some((r) => r.code === "zero_hit_90d"), "未 HIT 舊條目仍應觸發 zero_hit_90d");

        // 技能側同規則：120 天前 HIT，今日 DOWNVOTE
        recordUtilityEvent(ctx, { key: skillEntryKey("old-hit-skill"), kind: "skill", event: "HIT", now: daysAgo120 });
        recordUtilityEvent(ctx, { key: skillEntryKey("old-hit-skill"), kind: "skill", event: "DOWNVOTE", now });
        const collected = collectSkills({ home, root, appDir: "" });
        const sMetrics = computeSkillMetrics(collected, { root, now });
        assert.equal(sMetrics.hitRate30d.hitSkills, 0, "技能 120 天前 HIT 後今日 DOWNVOTE 不應計入 30 天命中");
        assert.equal(sMetrics.zeroHit90dSkills.length, 1);
        assert.equal(sMetrics.zeroHit90dSkills[0].name, "old-hit-skill");
      },
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("S2（短前綴解析）：recordUtilityEvent 與 lookupMemoryUtility 雙向對齊短前綴並拒絕歧義前綴", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const untaggedEntry = "- pitfall 無短 ID 標籤的記憶條目，靠前 80 字雜湊生成 16 位指紋";
  const fullKey = memoryEntryKey(untaggedEntry);
  const shortPrefix = fullKey.slice(4, 12); // 8-char hex prefix

  withRepo({}, (_root, ctx) => {
    // 方向 A：先以完整 16 位鍵記 HIT，再用 8 位短前綴記 DOWNVOTE → 必須落在同一鍵且同會話去重生效
    const rHit = recordUtilityEvent(ctx, { key: fullKey, event: "HIT", sessionId: "s-prefix", now });
    assert.equal(rHit.key, fullKey);
    const rDupHit = recordUtilityEvent(ctx, { key: shortPrefix, event: "HIT", sessionId: "s-prefix", now });
    assert.equal(rDupHit.deduplicated, true, "同會話以短前綴重複 HIT 應被去重");

    const rDown = recordUtilityEvent(ctx, { key: shortPrefix, event: "DOWNVOTE", sessionId: "s-prefix", now });
    assert.equal(rDown.recorded, true);
    assert.equal(rDown.key, fullKey, "短前綴回饋應解析至既有完整鍵而非另建孤兒鍵");
    const ledgerA = loadUtilityLedger(ctx);
    assert.deepEqual(Object.keys(ledgerA.entries), [fullKey]);
    assert.equal(ledgerA.entries[fullKey].hits, 1);
    assert.equal(ledgerA.entries[fullKey].downvotes, 1);
  });

  withRepo({}, (_root, ctx) => {
    // 方向 B：先以短前綴記 DOWNVOTE，之後 lookupMemoryUtility 與完整鍵 HIT 皆應雙向對齊同一紀錄
    recordUtilityEvent(ctx, { key: shortPrefix, event: "DOWNVOTE", now });
    const ledgerB1 = loadUtilityLedger(ctx);
    const found = lookupMemoryUtility(ledgerB1, untaggedEntry);
    assert.ok(found, "完整 16 位雜湊應反向匹配帳本內唯一短前綴鍵");
    assert.equal(found.entry.downvotes, 1);

    const rHit2 = recordUtilityEvent(ctx, { key: fullKey, event: "HIT", now });
    assert.equal(rHit2.recorded, true);
    assert.equal(rHit2.key, `mem:${shortPrefix}`);
    assert.equal(rHit2.entry.downvotes, 1);
    assert.equal(rHit2.entry.hits, 1);
  });

  withRepo({}, (_root, ctx) => {
    // 歧義前綴：兩個鍵共用前 8 位 → 報錯拒絕，不得另建第三個孤兒鍵
    recordUtilityEvent(ctx, { key: "mem:abcdef1200000001", event: "HIT", now });
    recordUtilityEvent(ctx, { key: "mem:abcdef1200000002", event: "HIT", now });
    const ambig = recordUtilityEvent(ctx, { key: "abcdef12", event: "DOWNVOTE", now });
    assert.ok(ambig.error, "歧義短前綴應回傳錯誤");
    assert.match(ambig.error, /多個帳本鍵/);
    assert.equal(Object.keys(loadUtilityLedger(ctx).entries).length, 2);
  });
});

test("S3（SNR 口徑統一）：純維護 Delta 不污染 SNR、多收件箱合併與人工 EDIT 不扭曲候選口徑", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const baseMem = [
    "<!-- memory-loop -->",
    "# 專案記憶",
    "## 規則",
    "- 既有關鍵規則一（2026-12-01）[#30303030]",
    "- 既有過時規則二（2026-12-01）[#40404040]",
  ].join("\n");

  withRepo(
    {
      "src/core.mjs": "export const ok = true;\n",
      ".agents/memory/MEMORY.md": baseMem,
    },
    (_root, ctx) => {
      // 放 2 條待蒸餾收件箱候選
      const c1 = addFact(ctx, {
        type: "fact",
        fact: "src/core.mjs 匯出 ok",
        verify: { kind: "file_exists", ref: "src/core.mjs" },
      });
      const c2 = addFact(ctx, {
        type: "pitfall",
        fact: "src/core.mjs 不可同步阻塞 I/O",
        verify: { kind: "file_exists", ref: "src/core.mjs" },
      });

      // 1. 純維護性 EDIT + ARCHIVE（未涉及任何 inboxIds）不應寫入污染性 distill 事件
      const maint = applyDeltaPlan(
        ctx,
        {
          operations: [
            { op: "EDIT", targetRef: "#30303030", newEntry: "- 既有關鍵規則一（微調措辭，2027-01-02）[#30303030]", reason: "微調措辭" },
            { op: "ARCHIVE", targetRef: "#40404040", reason: "已淘汰" },
          ],
        },
        { now },
      );
      assert.equal(maint.applied, true);
      assert.equal(readMetricsEvents(ctx).length, 0, "純維護 Delta 不應產生誤導性的 distill SNR 事件");

      // 2. 單條 ADD 合併 2 條收件箱候選（inboxIds: [c1.id, c2.id]）→ mergedCount=2, inboxTotal=2 → SNR=1.0（非 0.5）
      const merged = applyDeltaPlan(
        ctx,
        {
          operations: [
            {
              op: "ADD",
              section: "規則",
              entry: "- `src/core.mjs` 匯出 ok 且不可同步阻塞 I/O（2027-01-02）",
              inboxIds: [c1.id, c2.id],
            },
          ],
        },
        { now },
      );
      assert.equal(merged.applied, true);
      const evs = readMetricsEvents(ctx);
      assert.equal(evs.length, 1);
      assert.equal(evs[0].mergedCount, 2);
      assert.equal(evs[0].mergedOps, 1);
      assert.equal(evs[0].inboxTotal, 2);
      assert.equal(evs[0].verifiedCount, 2);

      const m = computeMemoryMetrics(ctx, { activeEntries: [], now });
      assert.equal(m.snr.value, 1);
      assert.equal(m.verifiedAdmissionRate.value, 1);
    },
  );
});

test("S4（repeat_pitfall 寫入來源）：Stop 結算命中既有 MEMORY.md 坑時自動寫入 .metrics.jsonl 並同 session 去重", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const mem = [
    "<!-- memory-loop -->",
    "# 專案記憶",
    "## 坑",
    "- pitfall 修改 `src/core/planner.mjs` 時須保留原子寫入語意（2026-12-20）[#77778888]",
  ].join("\n");

  withRepo(
    {
      ".agents/memory/MEMORY.md": mem,
      "src/core/planner.mjs": "export const v = 1;\n",
    },
    (root, ctx) => {
      const stateDir = mkdtempSync(join(tmpdir(), "sf-v2-p3-s4-state-"));
      try {
        // 透過 PostToolUse 製造針對 src/core/planner.mjs 的 test_red_to_green 訊號
        const sessionId = "sess-repeat-1";
        recordPostToolUse(
          { session_id: sessionId, cwd: root, tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { exitCode: 1 } },
          { targetRoot: root, stateDir },
        );
        recordPostToolUse(
          { session_id: sessionId, cwd: root, tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { exitCode: 1 } },
          { targetRoot: root, stateDir },
        );
        recordPostToolUse(
          { session_id: sessionId, cwd: root, tool_name: "Edit", tool_input: { file_path: join(root, "src/core/planner.mjs") } },
          { targetRoot: root, stateDir },
        );
        const green = recordPostToolUse(
          { session_id: sessionId, cwd: root, tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { exitCode: 0 } },
          { targetRoot: root, stateDir },
        );
        assert.equal(green.signalsAdded.length, 1);
        assert.equal(green.signalsAdded[0].kind, "test_red_to_green");

        // 執行 Stop 鉤子：應自動寫入 repeat_pitfall 至 .metrics.jsonl
        const stopPayload = JSON.stringify({
          hook_event_name: "Stop",
          session_id: sessionId,
          cwd: root,
          last_assistant_message: "已修復 src/core/planner.mjs 測試通過。",
        });
        const env = { ...process.env, HOME: stateDir, USERPROFILE: stateDir, ZCODE_PLUGIN_DATA: stateDir };
        const run1 = spawnSync(process.execPath, [STOP_HOOK], { input: stopPayload, encoding: "utf-8", env });
        assert.equal(run1.status, 0);

        const evs1 = readMetricsEvents(ctx).filter((e) => e.event === "repeat_pitfall");
        assert.equal(evs1.length, 1, "Stop 結算應寫入一筆 repeat_pitfall 事件");
        assert.equal(evs1[0].signal, "test_red_to_green");
        assert.ok(evs1[0].matchedFiles.includes("src/core/planner.mjs"));

        const audit = auditMemory(ctx, { includeMetrics: true, now: Date.now() });
        assert.equal(audit.metrics.repeatPitfall30d.count, 1);
        assert.equal(audit.metrics.repeatPitfall30d.status, "RED");

        // 同 session 重複觸發 → 去重不重複累計
        const dup = detectAndRecordRepeatPitfall(root, green.signalsAdded, { sessionId, now });
        assert.equal(dup.recorded, false);
        assert.equal(readMetricsEvents(ctx).filter((e) => e.event === "repeat_pitfall").length, 1);

        // 無關檔案不觸發 repeat_pitfall
        const unrelated = detectAndRecordRepeatPitfall(
          root,
          [{ kind: "review_finding", files: ["src/other/unrelated.mjs"] }],
          { sessionId: "sess-repeat-2", now },
        );
        assert.equal(unrelated.recorded, false);
      } finally {
        rmSync(stateDir, { recursive: true, force: true });
      }
    },
  );
});

test("S5（EDIT 鍵遷移）：無 [#id] 條目經 EDIT 改動前 80 字時遷移 Utility Ledger 歷史計數並清除舊孤兒鍵", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const oldEntry = "- pitfall 修改 planner 模組前必須確認 UTF-8 編碼";
  const newEntry = "- pitfall 修改 planner 模組前必須確認 UTF-8 編碼與原子 rename 落盤";
  const oldKey = memoryEntryKey(oldEntry);
  const newKey = memoryEntryKey(newEntry);
  assert.notEqual(oldKey, newKey, "前 80 字異動應產生不同指紋鍵");

  const oldEntryReset = "- pitfall 舊誤導條目需要修訂並清空負分";
  const newEntryReset = "- pitfall 已更正後的正確條目做法與驗證方式";
  const oldResetKey = memoryEntryKey(oldEntryReset);
  const newResetKey = memoryEntryKey(newEntryReset);

  const mem = [
    "<!-- memory-loop -->",
    "# 專案記憶",
    "## 規則",
    oldEntry,
    oldEntryReset,
  ].join("\n");

  withRepo({ ".agents/memory/MEMORY.md": mem }, (_root, ctx) => {
    // 預先為兩條無 [#id] 條目建立 Utility Ledger 歷史
    recordUtilityEvent(ctx, { key: oldKey, event: "HIT", sessionId: "s-edit-1", now });
    recordUtilityEvent(ctx, { key: oldKey, event: "UPVOTE", sessionId: "s-edit-1", now });
    recordUtilityEvent(ctx, { key: oldKey, event: "UPVOTE", sessionId: "s-edit-2", now });

    recordUtilityEvent(ctx, { key: oldResetKey, event: "HIT", sessionId: "s-edit-1", now });
    recordUtilityEvent(ctx, { key: oldResetKey, event: "DOWNVOTE", sessionId: "s-edit-1", now });
    recordUtilityEvent(ctx, { key: oldResetKey, event: "DOWNVOTE", sessionId: "s-edit-2", now });

    const applied = applyDeltaPlan(
      ctx,
      {
        operations: [
          { op: "EDIT", targetRef: "確認 UTF-8 編碼", newEntry, reason: "補充原子落盤細節" },
          { op: "EDIT", targetRef: "舊誤導條目", newEntry: newEntryReset, reason: "修正誤導說法", resetDownvotes: true },
        ],
      },
      { now },
    );
    assert.equal(applied.applied, true);

    const ledger = loadUtilityLedger(ctx);
    // 條目 1：歷史完整遷移至 newKey，oldKey 清除不留孤兒
    assert.equal(ledger.entries[oldKey], undefined, "舊鍵應已遷移並移除");
    assert.equal(ledger.entries[newKey]?.hits, 1);
    assert.equal(ledger.entries[newKey]?.upvotes, 2);
    assert.equal(ledger.entries[newKey]?.migratedFrom, oldKey);
    const looked = lookupMemoryUtility(ledger, newEntry);
    assert.equal(looked?.key, newKey);
    assert.equal(looked?.entry.upvotes, 2);

    // 條目 2：遷移至 newResetKey 且 downvotes 歸零、hits 保留
    assert.equal(ledger.entries[oldResetKey], undefined);
    assert.equal(ledger.entries[newResetKey]?.hits, 1);
    assert.equal(ledger.entries[newResetKey]?.downvotes, 0);
    assert.equal(ledger.entries[newResetKey]?.lastResetReason, "修正誤導說法");
  });
});
