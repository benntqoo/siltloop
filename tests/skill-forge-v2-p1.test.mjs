// skill-forge v2 Phase 1 單元測試：
//   1. store.mjs：signal / verify 欄位校驗、重複補齊、破壞性指令與路徑逃逸拒收、removeInboxIds
//   2. memory-ops.mjs：verify 重驗（VERIFIED / UNVERIFIED / NO_VERIFY）、矛盾偵測（CONFLICT）
//   3. memory-ops.mjs：結構化 Delta（ADD / EDIT / SUPERSEDE / ARCHIVE）、未點名條目逐字保留、
//      先歸檔後改寫、UNVERIFIED 與超限阻擋、CLI project.mjs delta / audit --run-verify
//   4. skill-budget.mjs：入庫五道驗證閘（可驗證契約、Frontmatter [OK]、85% 警告 / >100% 預算阻擋、
//      同名遮蔽、深度 > 1、.gitignore 阻擋）
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pluginFile } from "./support/plugin-file.mjs";
import {
  SIGNAL_TYPES,
  VERIFY_KINDS,
  addFact,
  isDestructiveCommand,
  listInbox,
  normalizeFact,
  normalizeVerify,
  removeInboxIds,
} from "../plugins/memory-loop/hooks/lib/store.mjs";
import {
  VERIFY_STATUS,
  applyDeltaPlan,
  auditMemory,
  detectConflicts,
  verifyCandidate,
  verifyInbox,
} from "../plugins/memory-loop/hooks/lib/memory-ops.mjs";
import { main as memoryCli, resolveProject } from "../plugins/memory-loop/hooks/lib/project.mjs";
import {
  BUDGET_WARN_RATIO,
  checkSkillAdmission,
  checkVerifyContract,
} from "../plugins/skill-forge/scripts/skill-budget.mjs";

const PROJECT_CLI = pluginFile(import.meta.url, "../plugins/memory-loop/hooks/lib/project.mjs");
const SKILL_BUDGET_CLI = pluginFile(import.meta.url, "../plugins/skill-forge/scripts/skill-budget.mjs");

function withRepo(files, fn, { initGit = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "sf-v2-p1-"));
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

test("store.mjs：signal 與 verify 欄位校驗、重複補齊與 removeInboxIds", () => {
  assert.deepEqual(SIGNAL_TYPES, ["test_red_to_green", "review_finding", "user_correction"]);
  assert.deepEqual(VERIFY_KINDS, ["file_exists", "commit", "command"]);

  // 非法 signal / verify 拒收
  assert.match(normalizeFact({ type: "pitfall", fact: "x", signal: "bogus" }).error, /未知信号类型/);
  assert.match(normalizeVerify({ kind: "http", ref: "https://example.com" }).error, /未知 verify\.kind/);
  assert.match(normalizeVerify({ kind: "file_exists", ref: "../escape.mjs" }).error, /非法相对路径/);
  assert.match(normalizeVerify({ kind: "file_exists", ref: "/etc/passwd" }).error, /非法相对路径/);
  assert.match(normalizeVerify({ kind: "commit", ref: "not-a-sha" }).error, /Git commit SHA/);
  assert.match(normalizeVerify({ kind: "command", ref: "rm -rf ." }).error, /破坏性写入/);
  assert.match(normalizeVerify({ kind: "command", ref: "git push origin main" }).error, /破坏性写入/);
  assert.match(normalizeVerify({ kind: "command", ref: "git reset --hard HEAD~1" }).error, /破坏性写入/);
  assert.match(normalizeVerify({ kind: "command", ref: "echo hi > out.txt" }).error, /破坏性写入/);
  // S4 回歸：防止重定向 fd、路徑前綴、引號、命令替換、多行、git 全局旗標、二次外殼、內聯 fs 寫入等繞過
  for (const bypass of [
    "echo hi 1>out.txt",
    "echo hi 2>err.txt",
    "echo hi &>all.txt",
    "echo hi>out.txt",
    "/bin/rm -rf .",
    "\"rm\" -rf .",
    "echo $(rm -rf .)",
    "echo `rm -rf .`",
    "echo ok\nrm -rf .",
    "git -C . push origin main",
    "git -c core.autocrlf=false reset --hard HEAD",
    "git --git-dir=.git clean -fd",
    "bash -c \"rm -rf .\"",
    "echo ok | tee out.txt",
    "node -e \"require('fs').rmSync('a')\"",
  ]) {
    assert.equal(isDestructiveCommand(bypass), true, `應攔截破壞性繞過指令：${bypass}`);
  }
  for (const safe of [
    "npm test",
    "node --test tests/store.test.mjs",
    "node -e \"process.exit(0)\"",
    "git status",
    "git -C . diff --stat",
    "pytest -q 2>&1",
  ]) {
    assert.equal(isDestructiveCommand(safe), false, `不應誤攔安全驗證指令：${safe}`);
  }

  // 合法 signal + verify 與重複寫入補齊
  withRepo({}, (_root, ctx) => {
    const r1 = addFact(ctx, { type: "pitfall", fact: "ESM hook 必須使用 .mjs 副檔名" });
    assert.equal(r1.added, true);
    const r2 = addFact(ctx, {
      type: "pitfall",
      fact: "ESM hook 必須使用 .mjs 副檔名",
      signal: "test_red_to_green",
      verify: { kind: "file_exists", ref: "plugins\\skill-forge\\hooks\\stop.mjs" },
    });
    assert.equal(r2.duplicate, true);
    assert.equal(r2.added, true);

    const r3 = addFact(ctx, { type: "fact", fact: "另一條未併入的候選" });
    const saved = listInbox(ctx).find((x) => x.id === r1.id);
    assert.equal(saved.signal, "test_red_to_green");
    assert.deepEqual(saved.verify, { kind: "file_exists", ref: "plugins/skill-forge/hooks/stop.mjs" });

    // 選擇性清空：只清 r1，保留 r3
    const rm = removeInboxIds(ctx, [r1.id]);
    assert.deepEqual(rm, { removed: 1, pending: 1 });
    assert.deepEqual(listInbox(ctx).map((x) => x.id), [r3.id]);
  });
});

test("verifyCandidate & auditMemory：file_exists / commit / command（預設不執行、--run-verify 才跑）與 NO_VERIFY", () => {
  withRepo({ "src/ok.mjs": "export const ok = true;\n" }, (root, ctx) => {
    spawnSync("git", ["add", "src/ok.mjs"], { cwd: root, encoding: "utf-8" });
    spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: root, encoding: "utf-8" });
    const headSha = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf-8" }).stdout.trim();

    // 1. file_exists: 存在 → VERIFIED；不存在 → UNVERIFIED
    assert.equal(verifyCandidate(ctx, { id: "1", verify: { kind: "file_exists", ref: "src/ok.mjs" } }).status, VERIFY_STATUS.VERIFIED);
    assert.equal(verifyCandidate(ctx, { id: "2", verify: { kind: "file_exists", ref: "src/missing.mjs" } }).status, VERIFY_STATUS.UNVERIFIED);

    // 2. commit: 真實 commit → VERIFIED；不存在 SHA → UNVERIFIED
    assert.equal(verifyCandidate(ctx, { id: "3", verify: { kind: "commit", ref: headSha } }).status, VERIFY_STATUS.VERIFIED);
    assert.equal(verifyCandidate(ctx, { id: "4", verify: { kind: "commit", ref: "deadbeef123456" } }).status, VERIFY_STATUS.UNVERIFIED);

    // 3. command: 預設不執行（skipped: true → UNVERIFIED）；顯式 runCommand=true 時才跑
    const cmdOk = { id: "5", verify: { kind: "command", ref: "node -e \"process.exit(0)\"" } };
    const cmdFail = { id: "6", verify: { kind: "command", ref: "node -e \"process.exit(1)\"" } };
    const skipped = verifyCandidate(ctx, cmdOk, { runCommand: false });
    assert.equal(skipped.status, VERIFY_STATUS.UNVERIFIED);
    assert.equal(skipped.skipped, true);
    assert.equal(verifyCandidate(ctx, cmdOk, { runCommand: true }).status, VERIFY_STATUS.VERIFIED);
    assert.equal(verifyCandidate(ctx, cmdFail, { runCommand: true }).status, VERIFY_STATUS.UNVERIFIED);

    // 4. 即使手寫進 inbox 的破壞性指令，verifyCandidate 也必須拒絕執行
    const destructive = verifyCandidate(ctx, { id: "7", verify: { kind: "command", ref: "rm -rf src/ok.mjs" } }, { runCommand: true });
    assert.equal(destructive.status, VERIFY_STATUS.UNVERIFIED);
    assert.equal(existsSync(join(root, "src/ok.mjs")), true);

    // 5. 無 verify 欄位 → NO_VERIFY
    assert.equal(verifyCandidate(ctx, { id: "8", type: "preference", fact: "偏好簡潔輸出" }).status, VERIFY_STATUS.NO_VERIFY);

    // auditMemory 整合
    addFact(ctx, { type: "fact", fact: "檔案存在", verify: { kind: "file_exists", ref: "src/ok.mjs" } });
    addFact(ctx, { type: "pitfall", fact: "檔案已刪", verify: { kind: "file_exists", ref: "src/gone.mjs" } });
    addFact(ctx, { type: "preference", fact: "偏好中文" });

    const audit = auditMemory(ctx);
    assert.equal(audit.inboxVerification.verified, 1);
    assert.equal(audit.inboxVerification.unverified, 1);
    assert.equal(audit.inboxVerification.noVerify, 1);
    assert.equal(audit.ok, false);
    assert.ok(audit.warnings.some((w) => w.includes("UNVERIFIED")));
  }, { initGit: true });
});

test("detectConflicts：顯式 supersedes、同檔同鍵／正反斷言衝突與同主題重複偵測", () => {
  const mem = [
    "<!-- memory-loop -->",
    "# 项目记忆",
    "## 配置与约定",
    "- `plugins/skill-forge/scripts/skill-budget.mjs` 的 `metadataBudget` 預設為 20000（2026-12-20）",
    "- 舊版腳本的 `plugins/memory-loop/hooks/lib/store.mjs` 遺失 verify 支援（2026-12-01）",
    "- 在 Windows PowerShell 5.1 下禁止使用 && 串接指令，應改用分號（2026-12-25）",
  ].join("\n");

  withRepo({ ".agents/memory/MEMORY.md": mem }, (_root, ctx) => {
    const c1 = addFact(ctx, {
      type: "convention",
      fact: "新版本已改用動態預算",
      supersedes: "metadataBudget",
    });
    const c2 = addFact(ctx, {
      type: "fact",
      fact: "store.mjs 已回填 verify 與 signal 欄位支援",
      files: ["plugins/memory-loop/hooks/lib/store.mjs"],
    });
    const c3 = addFact(ctx, {
      type: "pitfall",
      fact: "Windows PowerShell 5.1 下禁止使用 && 串接指令，需改用分號",
    });

    const conflicts = detectConflicts(ctx, listInbox(ctx));
    const byId = (id) => conflicts.find((c) => c.inboxId === id);

    assert.equal(byId(c1.id)?.kind, "explicit_supersedes");
    assert.equal(byId(c1.id)?.suggestedOp, "SUPERSEDE");
    assert.equal(byId(c2.id)?.kind, "file_key_overlap");
    assert.equal(byId(c2.id)?.suggestedOp, "SUPERSEDE");
    assert.equal(byId(c3.id)?.kind, "topic_duplicate");
    assert.equal(byId(c3.id)?.suggestedOp, "EDIT");
  });
});

test("applyDeltaPlan：VERIFIED/UNVERIFIED 阻擋、未點名條目逐字保留（含 CRLF）、SUPERSEDE/ARCHIVE 先歸檔後改寫", () => {
  const untouchedLine1 = "- [pin] **核心鐵律（未點名）**：保留原始標點、全形符號與  雙空格（2026-12-01）";
  const untouchedMulti = "- **多行保留條目**：首行不動（2026-12-05）\r\n  第二行縮進細節也必須逐字原樣保留。";
  const memCrlf = [
    "<!-- memory-loop -->",
    "# 项目记忆",
    "",
    "## 核心",
    untouchedLine1,
    untouchedMulti,
    "",
    "## 坑与约定",
    "- **待修訂條目**：初始說法（2026-12-10）",
    "- **待取代舊條目**：舊方案描述（2026-12-12）",
    "  舊方案的第二行細節。",
    "- **待退役條目**：已過時的臨時繞法（2026-11-01）",
    "",
  ].join("\r\n");

  withRepo({
    "src/real.mjs": "// real\n",
    ".agents/memory/MEMORY.md": memCrlf,
  }, (_root, ctx) => {
    const okAdd = addFact(ctx, {
      type: "fact",
      fact: "通過驗證的新增事實",
      verify: { kind: "file_exists", ref: "src/real.mjs" },
    });
    const badAdd = addFact(ctx, {
      type: "pitfall",
      fact: "驗證失敗的候選",
      verify: { kind: "file_exists", ref: "src/does-not-exist.mjs" },
    });
    const unrelated = addFact(ctx, { type: "fact", fact: "不參與本輪 Delta 的收件箱條目" });

    // 1. UNVERIFIED 候選在 --dry-run 標記阻擋，且在 apply 時硬阻擋不動磁碟
    const blockedPlan = {
      operations: [
        { op: "ADD", section: "坑与约定", entry: "- 驗證失敗不該寫入（2027-01-02）", inboxIds: [badAdd.id] },
      ],
    };
    const dryBlocked = applyDeltaPlan(ctx, blockedPlan, { dryRun: true });
    assert.equal(dryBlocked.dryRun, true);
    assert.equal(dryBlocked.blocked, true);
    assert.ok(dryBlocked.errors.some((e) => e.includes("[UNVERIFIED]")));

    const applyBlocked = applyDeltaPlan(ctx, blockedPlan);
    assert.equal(applyBlocked.blocked, true);
    assert.match(applyBlocked.error, /\[UNVERIFIED\]/);
    assert.equal(readFileSync(join(ctx.memoryDir, "MEMORY.md"), "utf-8"), memCrlf, "阻擋時不得改動 MEMORY.md");
    assert.equal(existsSync(join(ctx.memoryDir, "archive")), false, "阻擋時不得建立 archive");
    assert.equal(listInbox(ctx).length, 3, "阻擋時不得清空收件箱");

    // 2. 完整 Delta 交易：ADD（VERIFIED）+ EDIT + SUPERSEDE + ARCHIVE
    const fullPlan = {
      operations: [
        {
          op: "ADD",
          section: "坑与约定",
          entry: "- **已驗證新條目**：來自 `src/real.mjs`（2027-01-02）",
          inboxIds: [okAdd.id],
        },
        {
          op: "EDIT",
          targetRef: "待修訂條目",
          newEntry: "- **待修訂條目**：已補齊根因細節（2027-01-02）",
          reason: "補齊根因",
        },
        {
          op: "SUPERSEDE",
          targetRef: "待取代舊條目",
          newEntry: "- **新方案條目**：改採結構化 Delta 交易（2027-01-02）",
          reason: "v2 取代舊方案",
        },
        {
          op: "ARCHIVE",
          targetRef: "待退役條目",
          reason: "臨時繞法已移除",
        },
      ],
    };

    const now = Date.parse("2027-01-02T01:30:00Z");
    const dryOk = applyDeltaPlan(ctx, fullPlan, { dryRun: true, now });
    assert.equal(dryOk.ok, true);
    assert.equal(dryOk.blocked, false);
    assert.equal(dryOk.archivePreview.length, 2);
    assert.equal(readFileSync(join(ctx.memoryDir, "MEMORY.md"), "utf-8"), memCrlf, "dryRun 不得寫盤");

    const applied = applyDeltaPlan(ctx, fullPlan, { now });
    assert.equal(applied.applied, true);
    assert.equal(applied.archivedCount, 2);
    assert.equal(applied.archiveFile, "archive/2027-01.md");
    assert.equal(applied.removedInboxCount, 1);
    assert.equal(applied.pendingInboxCount, 2);

    // 驗證未點名條目與 CRLF 逐字（byte-for-byte）原樣保留
    const after = readFileSync(join(ctx.memoryDir, "MEMORY.md"), "utf-8");
    assert.ok(after.includes("\r\n"), "原始 CRLF 換行應原樣保留");
    assert.ok(after.includes(untouchedLine1), "未點名單行條目必須逐字原樣保留");
    assert.ok(after.includes(untouchedMulti), "未點名多行條目必須逐字原樣保留");
    assert.ok(after.includes("- **已驗證新條目**：來自 `src/real.mjs`（2027-01-02）"));
    assert.ok(after.includes("- **待修訂條目**：已補齊根因細節（2027-01-02）"));
    assert.ok(after.includes("- **新方案條目**：改採結構化 Delta 交易（2027-01-02）"));
    assert.doesNotMatch(after, /待取代舊條目|舊方案的第二行細節|待退役條目/);

    // 驗證 archive/2027-01.md 同時記錄 SUPERSEDE（附 superseded_by）與 ARCHIVE
    const archText = readFileSync(join(ctx.memoryDir, "archive", "2027-01.md"), "utf-8");
    assert.match(archText, /\[superseded 2027-01-02 \| from: MEMORY\.md \| reason: v2 取代舊方案 \| superseded_by: \*\*新方案條目\*\*/);
    assert.match(archText, /舊方案的第二行細節/);
    assert.match(archText, /\[superseded 2027-01-02 \| from: MEMORY\.md \| reason: 臨時繞法已移除\] \*\*待退役條目\*\*/);

    // 未參與的收件箱候選（badAdd, unrelated）原樣留著
    const remainingIds = listInbox(ctx).map((r) => r.id).sort();
    assert.deepEqual(remainingIds, [badAdd.id, unrelated.id].sort());

    // 3. 顯式 forceUnverified: true 覆寫放行 UNVERIFIED 候選
    const forced = applyDeltaPlan(ctx, blockedPlan, { forceUnverified: true });
    assert.equal(forced.applied, true);
    assert.equal(forced.removedInboxCount, 1);

    // 4. CONFLICT 候選不可直接 ADD（即使計畫 JSON 自帶 resolveConflict: true 也不可旁路），改採 SUPERSEDE 才放行
    const conflictFact = addFact(ctx, {
      type: "convention",
      fact: "改採新 Delta 規範",
      supersedes: "新方案條目",
    });
    const conflictAdd = applyDeltaPlan(ctx, {
      operations: [{ op: "ADD", section: "坑与约定", entry: "- 衝突條目（2027-01-02）", inboxIds: [conflictFact.id] }],
    });
    assert.equal(conflictAdd.blocked, true);
    assert.match(conflictAdd.error, /\[CONFLICT\]/);

    // S5 回歸：plan JSON 內自填 resolveConflict: true 不得旁路衝突阻擋
    const conflictBypass = applyDeltaPlan(ctx, {
      operations: [{ op: "ADD", section: "坑与约定", entry: "- 企圖旁路衝突（2027-01-02）", inboxIds: [conflictFact.id], resolveConflict: true }],
    });
    assert.equal(conflictBypass.blocked, true);
    assert.match(conflictBypass.error, /\[CONFLICT\]/);
    // 僅顯式傳入呼叫端 allowConflicts: true 才可放行，且 dryRun 仍回報衝突清單
    const conflictExplicitDry = applyDeltaPlan(ctx, {
      operations: [{ op: "ADD", section: "坑与约定", entry: "- 顯式放行衝突（2027-01-02）", inboxIds: [conflictFact.id] }],
    }, { dryRun: true, allowConflicts: true });
    assert.equal(conflictExplicitDry.ok, true);
    assert.equal(conflictExplicitDry.conflicts.length, 1);
  });
});

test("applyDeltaPlan：歸檔失敗時中止改寫 MEMORY.md（先歸檔後改寫不變量）與超 maxChars 預算阻擋", () => {
  const mem = "<!-- memory-loop -->\n# 项目记忆\n## 坑\n- 舊條目 A（2026-12-01）\n- 保留條目 B（2026-12-01）\n";
  withRepo({ ".agents/memory/MEMORY.md": mem }, (_root, ctx) => {
    // 故意把 archive 建成一般檔案，使寫入 archive/YYYY-MM.md 必然失敗
    writeFileSync(join(ctx.memoryDir, "archive"), "not-a-directory", "utf-8");

    const res = applyDeltaPlan(ctx, {
      operations: [{ op: "ARCHIVE", targetRef: "舊條目 A", reason: "測試歸檔失敗中止" }],
    }, { now: Date.parse("2027-01-02T00:00:00Z") });
    assert.equal(res.blocked, true);
    assert.match(res.error, /写入归档失败/);
    assert.equal(readFileSync(join(ctx.memoryDir, "MEMORY.md"), "utf-8"), mem, "歸檔失敗時 MEMORY.md 必須原封不動");
  });

  // 超 maxChars 且無對應 ARCHIVE → 預檢中止
  withRepo({ ".agents/memory/MEMORY.md": mem }, (_root, ctx) => {
    const over = applyDeltaPlan(ctx, {
      operations: [{ op: "ADD", section: "坑", entry: `- ${"超長條目".repeat(40)}（2027-01-02）` }],
    }, { maxChars: 120 });
    assert.equal(over.blocked, true);
    assert.match(over.error, /超出 maxChars 上限/);
    assert.equal(readFileSync(join(ctx.memoryDir, "MEMORY.md"), "utf-8"), mem);

    // S3 回歸：即使夾帶一條小 ARCHIVE，只要寫入後仍超 maxChars 且未淨縮減，一樣必須阻擋
    const dummyArchiveBypass = applyDeltaPlan(ctx, {
      operations: [
        { op: "ARCHIVE", targetRef: "舊條目 A", reason: "企圖以小歸檔繞過預算" },
        { op: "ADD", section: "坑", entry: `- ${"超長條目".repeat(40)}（2027-01-02）` },
      ],
    }, { maxChars: 120 });
    assert.equal(dummyArchiveBypass.blocked, true);
    assert.match(dummyArchiveBypass.error, /超出 maxChars 上限/);
    assert.equal(readFileSync(join(ctx.memoryDir, "MEMORY.md"), "utf-8"), mem);

    // 已超 maxChars 時，純 ARCHIVE 造成淨縮減（resultChars < currentChars）應放行，避免清理死鎖
    const shrinkRes = applyDeltaPlan(ctx, {
      operations: [{ op: "ARCHIVE", targetRef: "舊條目 A", reason: "清理縮減體積" }],
    }, { maxChars: 40, now: Date.parse("2027-01-02T00:00:00Z") });
    assert.equal(shrinkRes.applied, true);
  });
});

test("project.mjs CLI：支援 --signal / --verify-kind / --verify-ref、audit --run-verify 與 delta 子命令", () => {
  withRepo({
    "src/app.mjs": "export default 1;\n",
    ".agents/memory/MEMORY.md": "<!-- memory-loop -->\n# 项目记忆\n## 事实\n- 既有條目（2026-12-30）\n",
  }, (root) => {
    const added = memoryCli([
      "add", "--cwd", root,
      "--type", "fact",
      "--fact", "CLI 寫入帶 verify 候選",
      "--signal", "user_correction",
      "--verify-kind", "command",
      "--verify-ref", "node -e \"process.exit(0)\"",
    ]);
    assert.equal(added.added, true);

    const aSkip = memoryCli(["audit", "--cwd", root]);
    assert.equal(aSkip.inboxVerification.unverified, 1);

    const aRun = memoryCli(["audit", "--cwd", root, "--run-verify"]);
    assert.equal(aRun.inboxVerification.verified, 1);
    assert.equal(aRun.ok, true);

    const planJson = JSON.stringify({
      operations: [
        { op: "ADD", section: "事实", entry: "- CLI Delta 新增條目（2027-01-02）", inboxIds: [added.id] },
      ],
    });
    const cliDry = spawnSync(process.execPath, [PROJECT_CLI, "delta", "--cwd", root, "--dry-run", "--run-verify"], {
      input: planJson,
      encoding: "utf-8",
    });
    assert.equal(cliDry.status, 0, cliDry.stderr);
    assert.equal(JSON.parse(cliDry.stdout).ok, true);

    const cliApply = spawnSync(process.execPath, [PROJECT_CLI, "delta", "--cwd", root, "--run-verify"], {
      input: planJson,
      encoding: "utf-8",
    });
    assert.equal(cliApply.status, 0, cliApply.stderr);
    assert.equal(JSON.parse(cliApply.stdout).applied, true);
  });
});

test("skill-budget.mjs 入庫五道驗證閘：可驗證契約、Frontmatter [OK]、85% 警告 / >100% 預算阻擋、遮蔽、深度與 gitignore", (t) => {
  const base = mkdtempSync(join(tmpdir(), "sf-v2-gate-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "home");
  const root = join(base, "repo");
  const noApp = join(base, "no-app");
  mkdirSync(home, { recursive: true });
  mkdirSync(root, { recursive: true });
  spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf-8" });

  const writeSkill = (dir, content) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), content, "utf-8");
  };

  // checkVerifyContract 單元檢查（含 S2 回歸：禁止普通步驟裡的任意 bash 區塊回退放行）
  assert.equal(checkVerifyContract("---\nname: a\ndescription: d\n---\n\n## 驗證\n```bash\nnpm test\n```\n").ok, true);
  assert.equal(checkVerifyContract("---\nname: a\ndescription: d\n---\n\n- **驗證**：`npm test`\n").ok, true);
  assert.equal(checkVerifyContract("---\nname: a\ndescription: d\nmetadata:\n  manual-verify: 純文件審閱\n---\n\n步驟\n").mode, "manual-verify");
  assert.equal(checkVerifyContract("---\nname: a\ndescription: d\n---\n\n只有純文字步驟，沒有驗證指令。\n").ok, false);
  assert.equal(checkVerifyContract("---\nname: a\ndescription: d\n---\n\n## 步驟\n```bash\necho hello\n```\n").ok, false, "普通步驟中的 shell 區塊不得回退通過 Gate 2");
  assert.equal(checkVerifyContract("---\nname: a\ndescription: d\n---\n\n## 驗證\n```bash\n# 只有註解\n```\n").ok, false, "僅含註解的空驗證區塊不得通過 Gate 2");

  // 1. 合規技能（.agents/skills/good-skill/SKILL.md）通過
  const goodDir = join(root, ".agents", "skills", "good-skill");
  writeSkill(goodDir, [
    "---",
    "name: good-skill",
    "description: Use when running v2 admission gate checks",
    "---",
    "",
    "## 驗證",
    "```bash",
    "npm test",
    "```",
    "",
  ].join("\n"));

  const passRes = checkSkillAdmission(goodDir, { home, root, appDir: noApp, budget: 20000 });
  assert.equal(passRes.ok, true);
  assert.equal(passRes.blocked, false);
  assert.equal(passRes.checks.budget.status, "OK");

  // 2. 預算達 85% 警告（不阻擋）與超過 100% 硬阻擋（CLI exit 1）
  const projectedChars = passRes.checks.budget.projected;
  const warnBudget = Math.floor(projectedChars / 0.9); // ratio ≈ 90% (>= 85% && <= 100%)
  const warnRes = checkSkillAdmission(goodDir, { home, root, appDir: noApp, budget: warnBudget });
  assert.equal(warnRes.ok, true);
  assert.equal(warnRes.checks.budget.status, "WARN");
  assert.ok(warnRes.checks.budget.ratio >= BUDGET_WARN_RATIO);
  assert.ok(warnRes.warnings.some((w) => w.includes("85%")));

  const blockBudget = Math.max(10, projectedChars - 1);
  const blockRes = checkSkillAdmission(goodDir, { home, root, appDir: noApp, budget: blockBudget });
  assert.equal(blockRes.ok, false);
  assert.equal(blockRes.blocked, true);
  assert.equal(blockRes.checks.budget.status, "BLOCK");

  const cliBlock = spawnSync(
    process.execPath,
    [SKILL_BUDGET_CLI, "--gate", goodDir, "--home", home, "--root", root, "--app-dir", noApp, "--budget", String(blockBudget)],
    { encoding: "utf-8" },
  );
  assert.equal(cliBlock.status, 1, "超過 100% 預算時 --gate 必須非零退出阻擋");
  assert.match(cliBlock.stderr, /清单预算超限/);

  // 3. 缺驗證契約 + Frontmatter 非 [OK] → 阻擋
  const badContractDir = join(root, ".agents", "skills", "no-verify-skill");
  writeSkill(badContractDir, "---\nname: no-verify-skill\ndescription: ok\nauthor: extra-key\n---\n\n只有說明無驗證。\n");
  const badRes = checkSkillAdmission(badContractDir, { home, root, appDir: noApp, budget: 20000 });
  assert.equal(badRes.blocked, true);
  assert.equal(badRes.checks.verifyContract.ok, false);
  assert.equal(badRes.checks.lint.ok, false);

  // 4. 深度 > 1 與非法落點（S1 回歸：不在 .agents/skills 或 .zcode/skills 下）→ 阻擋
  const deepDir = join(root, ".agents", "skills", "nested", "too-deep");
  writeSkill(deepDir, "---\nname: too-deep\ndescription: ok\n---\n\nmanual-verify: test\n");
  const deepRes = checkSkillAdmission(deepDir, { home, root, appDir: noApp, budget: 20000 });
  assert.equal(deepRes.blocked, true);
  assert.equal(deepRes.checks.location.depthOk, false);

  const outsideDir = join(root, "docs", "rogue-skill");
  writeSkill(outsideDir, "---\nname: rogue-skill\ndescription: ok\n---\n\nmanual-verify: test\n");
  const outsideRes = checkSkillAdmission(outsideDir, { home, root, appDir: noApp, budget: 20000 });
  assert.equal(outsideRes.blocked, true);
  assert.equal(outsideRes.checks.location.ok, false);
  assert.equal(outsideRes.checks.location.inAllowedRoot, false);

  const extDir = join(base, "external-skill");
  writeSkill(extDir, "---\nname: external-skill\ndescription: ok\n---\n\nmanual-verify: test\n");
  const extRes = checkSkillAdmission(extDir, { home, root, appDir: noApp, budget: 20000 });
  assert.equal(extRes.blocked, true);
  assert.equal(extRes.checks.location.inAllowedRoot, false);

  // 5. 同名用戶級遮蔽 → 阻擋
  writeSkill(join(home, ".agents", "skills", "good-skill"), "---\nname: good-skill\ndescription: user copy\n---\n\nmanual-verify: u\n");
  const shadowRes = checkSkillAdmission(goodDir, { home, root, appDir: noApp, budget: 20000 });
  assert.equal(shadowRes.blocked, true);
  assert.equal(shadowRes.checks.shadowing.ok, false);

  // 6. .gitignore 忽略 → 阻擋
  writeFileSync(join(root, ".gitignore"), ".agents/skills/ignored-skill/\n", "utf-8");
  const ignoredDir = join(root, ".agents", "skills", "ignored-skill");
  writeSkill(ignoredDir, "---\nname: ignored-skill\ndescription: ignored\n---\n\nmanual-verify: test\n");
  const ignoredRes = checkSkillAdmission(ignoredDir, { home, root, appDir: noApp, budget: 20000 });
  assert.equal(ignoredRes.blocked, true);
  assert.equal(ignoredRes.checks.location.gitIgnored, true);

  // 7. 單檔 symlink SKILL.md → 阻擋（Windows 無符號連結權限時跳過此子斷言）
  const symDir = join(root, ".agents", "skills", "sym-skill");
  mkdirSync(symDir, { recursive: true });
  try {
    symlinkSync(join(goodDir, "SKILL.md"), join(symDir, "SKILL.md"));
    const symRes = checkSkillAdmission(symDir, { home, root, appDir: noApp, budget: 20000 });
    assert.equal(symRes.blocked, true);
    assert.equal(symRes.checks.location.isSymlink, true);
  } catch {
    // 無 symlink 權限環境不阻斷其餘測試
  }
});
