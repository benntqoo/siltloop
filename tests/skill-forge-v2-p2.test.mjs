// skill-forge v2 Phase 2 驗證測試：
//   - 沙箱 E2E：test_red_to_green（失敗→修復≥2 輪後轉綠）只產草稿／Stop 提示，絕不直寫 MEMORY.md 或 SKILL.md
//   - 沙箱 E2E：review_finding（PostToolUse 讀／寫審查報告 + 修復，與 Stop git status 兜底）只產提示，絕不直寫 MEMORY.md
//   - 防重入閘（stop_hook_active）、每會話 1 次節流、已處理抑制、優先序、緩衝剪枝（50 會話 / 20 訊號）
//   - /memory-add CLI 支援 --signal 與 --verify 簡寫
//   - 四大 adapter（antigravity / minimax / pi / deepseek）PostToolUse 橋接與端對端轉譯

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { main as memoryCliMain } from "../plugins/memory-loop/hooks/lib/project.mjs";
import {
  MAX_BUFFER_SESSIONS,
  MAX_SIGNALS_PER_SESSION,
  loadSignalBuffer,
  recordPostToolUse,
  saveSignalBuffer,
  selectTopSignal,
} from "../plugins/skill-forge/hooks/lib/signals.mjs";
import { antigravityAdapter } from "../src/adapters/antigravity.mjs";
import { deepseekAdapter } from "../src/adapters/deepseek.mjs";
import { minimaxAdapter } from "../src/adapters/minimax.mjs";
import { piAdapter } from "../src/adapters/pi.mjs";
import { buildZcodePayload as buildAgyPayload } from "../src/shims/antigravity-hook.mjs";
import { createDeepSeekCordisPlugin } from "../src/shims/deepseek-cordis-bridge.mjs";
import { createPiExtension } from "../src/shims/pi-extension-bridge.mjs";
import { pluginFile } from "./support/plugin-file.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const POSTTOOL_HOOK = pluginFile(import.meta.url, "../plugins/skill-forge/hooks/posttooluse-signal.mjs");
const STOP_HOOK = pluginFile(import.meta.url, "../plugins/skill-forge/hooks/stop-skill-nudge.mjs");
const AGY_SHIM = join(REPO_ROOT, "src", "shims", "antigravity-hook.mjs");
const MINIMAX_SHIM = join(REPO_ROOT, "src", "shims", "minimax-hook.mjs");

const MADE = [];
function tmp(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  MADE.push(d);
  return d;
}
process.on("exit", () => {
  for (const d of MADE) {
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

function tmpSandboxRepo({ withGitInit = false } = {}) {
  const root = tmp("sf-v2-p2-repo-");
  if (withGitInit) {
    spawnSync("git", ["init"], { cwd: root, encoding: "utf-8" });
    spawnSync("git", ["config", "user.email", "test@example.com"], { cwd: root, encoding: "utf-8" });
    spawnSync("git", ["config", "user.name", "Test User"], { cwd: root, encoding: "utf-8" });
  } else {
    mkdirSync(join(root, ".git"));
  }
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "app.mjs"), "export const ok = true;\n", "utf-8");
  return root;
}

function runHook(script, payload, { cwd, dataDir, env = {} }) {
  return spawnSync(process.execPath, [script], {
    input: JSON.stringify(payload),
    encoding: "utf-8",
    cwd,
    env: {
      ...process.env,
      ZCODE_PLUGIN_DATA: dataDir,
      PLUGIN_TELEMETRY: "off",
      ...env,
    },
  });
}

test("沙箱 E2E：test_red_to_green（失敗→修復 ≥ 2 輪後轉綠）只產草稿／Stop 提示，絕不直寫 MEMORY.md 或 SKILL.md", () => {
  const repo = tmpSandboxRepo();
  const dataDir = tmp("sf-v2-p2-data-");
  const sessionId = "sess-r2g-e2e";

  // 第 1 輪失敗
  let r = runHook(
    POSTTOOL_HOOK,
    {
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "npm test" },
      tool_response: { exitCode: 1, stderr: "AssertionError: expected 1 to equal 2" },
    },
    { cwd: repo, dataDir },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");

  // 修改檔案
  r = runHook(
    POSTTOOL_HOOK,
    {
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      cwd: repo,
      tool_name: "Edit",
      tool_input: { file_path: join(repo, "src", "app.mjs"), new_string: "export const ok = 1;" },
      tool_response: { ok: true },
    },
    { cwd: repo, dataDir },
  );
  assert.equal(r.status, 0, r.stderr);

  // 第 2 輪失敗
  r = runHook(
    POSTTOOL_HOOK,
    {
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "npm test" },
      tool_response: { exitCode: 1, stderr: "AssertionError: still failing" },
    },
    { cwd: repo, dataDir },
  );
  assert.equal(r.status, 0, r.stderr);

  // 再次修改檔案
  r = runHook(
    POSTTOOL_HOOK,
    {
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      cwd: repo,
      tool_name: "Edit",
      tool_input: { file_path: join(repo, "src", "app.mjs"), new_string: "export const ok = 2;" },
      tool_response: { ok: true },
    },
    { cwd: repo, dataDir },
  );
  assert.equal(r.status, 0, r.stderr);

  // 轉綠通過
  r = runHook(
    POSTTOOL_HOOK,
    {
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "npm test" },
      tool_response: { exitCode: 0, stdout: "all tests passed" },
    },
    { cwd: repo, dataDir },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");

  // 驗證暫存緩衝已捕獲 test_red_to_green，且專案目錄未被直寫 MEMORY.md 或 SKILL.md
  const buf = loadSignalBuffer(dataDir);
  const sess = buf.sessions[sessionId];
  assert.ok(sess, "應建立會話暫存");
  assert.equal(sess.signals.length, 1);
  assert.equal(sess.signals[0].kind, "test_red_to_green");
  assert.deepEqual(sess.signals[0].verify, { kind: "command", ref: "npm test" });
  assert.ok(!existsSync(join(repo, ".agents", "memory", "MEMORY.md")), "D-SF1：嚴禁直寫 MEMORY.md");
  assert.ok(!existsSync(join(repo, ".agents", "skills")), "D-SF1：嚴禁自動建立 SKILL.md");

  // Stop 結算（即使助手回覆很短、不含舊版正則，也能由結構化訊號觸發草稿提示）
  const stopRes = runHook(
    STOP_HOOK,
    {
      hook_event_name: "Stop",
      session_id: sessionId,
      cwd: repo,
      last_assistant_message: "Done.",
    },
    { cwd: repo, dataDir },
  );
  assert.equal(stopRes.status, 0, stopRes.stderr);
  const out = JSON.parse(stopRes.stdout);
  assert.equal(out.decision, "block");
  assert.match(out.reason, /test_red_to_green/);
  assert.match(out.reason, /--signal test_red_to_green/);
  assert.match(out.reason, /--verify-kind command --verify-ref "npm test"/);
  assert.ok(!existsSync(join(repo, ".agents", "memory", "MEMORY.md")), "Stop 後仍嚴禁直寫 MEMORY.md");
  assert.ok(!existsSync(join(repo, ".agents", "memory", "inbox")), "Stop 提示不應靜默改動專案 inbox");

  // 防重入閘：stop_hook_active === true 必放行
  const reentryRes = runHook(
    STOP_HOOK,
    {
      hook_event_name: "Stop",
      session_id: "sess-reentry-fresh",
      cwd: repo,
      stop_hook_active: true,
      last_assistant_message: "Done.",
      signal: "user_correction",
    },
    { cwd: repo, dataDir },
  );
  assert.equal(reentryRes.status, 0, reentryRes.stderr);
  assert.equal(reentryRes.stdout, "", "stop_hook_active=true 必須立即放行");
});

test("守衛：僅 1 輪失敗即通過（< 2 輪）不誤觸 test_red_to_green", () => {
  const repo = tmpSandboxRepo();
  const dataDir = tmp("sf-v2-p2-1fail-");
  const sessionId = "sess-1fail";

  recordPostToolUse(
    { session_id: sessionId, cwd: repo, tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { exitCode: 1 } },
    { targetRoot: repo, stateDir: dataDir },
  );
  recordPostToolUse(
    { session_id: sessionId, cwd: repo, tool_name: "Edit", tool_input: { file_path: "src/app.mjs" }, tool_response: { ok: true } },
    { targetRoot: repo, stateDir: dataDir },
  );
  const res = recordPostToolUse(
    { session_id: sessionId, cwd: repo, tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { exitCode: 0 } },
    { targetRoot: repo, stateDir: dataDir },
  );
  assert.equal(res.signalsAdded.length, 0);

  const stopRes = runHook(
    STOP_HOOK,
    { hook_event_name: "Stop", session_id: sessionId, cwd: repo, last_assistant_message: "Done." },
    { cwd: repo, dataDir },
  );
  assert.equal(stopRes.status, 0);
  assert.equal(stopRes.stdout, "", "1 輪失敗轉綠不應誤觸 Stop block");
});

test("沙箱 E2E：review_finding（讀審查退回報告＋修復程式檔）只產草稿提示，絕不直寫 MEMORY.md", () => {
  const repo = tmpSandboxRepo();
  const dataDir = tmp("sf-v2-p2-rev-");
  const sessionId = "sess-review-e2e";

  mkdirSync(join(repo, "docs", "review"), { recursive: true });
  const reviewPath = join(repo, "docs", "review", "REVIEW_270102.md");
  writeFileSync(reviewPath, "# Review\n\n- **Blocking（退回）**：缺少邊界校驗\n- **Should-fix（應修）**：補齊測試\n", "utf-8");

  // 讀審查報告
  let r = runHook(
    POSTTOOL_HOOK,
    {
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      cwd: repo,
      tool_name: "Read",
      tool_input: { file_path: reviewPath },
      tool_response: { content: [{ type: "text", text: "Blocking（退回）：缺少邊界校驗" }] },
    },
    { cwd: repo, dataDir },
  );
  assert.equal(r.status, 0, r.stderr);

  // 修復程式碼
  r = runHook(
    POSTTOOL_HOOK,
    {
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      cwd: repo,
      tool_name: "Edit",
      tool_input: { file_path: join(repo, "src", "app.mjs"), new_string: "export const ok = 42;" },
      tool_response: { ok: true },
    },
    { cwd: repo, dataDir },
  );
  assert.equal(r.status, 0, r.stderr);

  // Stop 結算
  const stopRes = runHook(
    STOP_HOOK,
    { hook_event_name: "Stop", session_id: sessionId, cwd: repo, last_assistant_message: "Fixed." },
    { cwd: repo, dataDir },
  );
  assert.equal(stopRes.status, 0, stopRes.stderr);
  const out = JSON.parse(stopRes.stdout);
  assert.equal(out.decision, "block");
  assert.match(out.reason, /review_finding/);
  assert.match(out.reason, /docs\/review\/REVIEW_270102\.md/);
  assert.match(out.reason, /--verify-kind file_exists --verify-ref "docs\/review\/REVIEW_270102\.md"/);
  assert.ok(!existsSync(join(repo, ".agents", "memory", "MEMORY.md")), "D-SF1：嚴禁直寫 MEMORY.md");
});

test("Stop 兜底掃描 git status：無 PostToolUse 緩衝時仍可偵測審查退回與修復（降級宿主相容）", () => {
  const repo = tmpSandboxRepo({ withGitInit: true });
  const dataDir = tmp("sf-v2-p2-gitrev-");
  spawnSync("git", ["add", "."], { cwd: repo, encoding: "utf-8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: repo, encoding: "utf-8" });

  mkdirSync(join(repo, "docs", "review"), { recursive: true });
  writeFileSync(join(repo, "docs", "review", "REVIEW_R2.md"), "# 複審\n\n結論：退回（Blocking）\n", "utf-8");
  writeFileSync(join(repo, "src", "app.mjs"), "export const ok = 'fixed';\n", "utf-8");

  const stopRes = runHook(
    STOP_HOOK,
    { hook_event_name: "Stop", session_id: "sess-git-fallback", cwd: repo, last_assistant_message: "Done." },
    { cwd: repo, dataDir },
  );
  assert.equal(stopRes.status, 0, stopRes.stderr);
  const out = JSON.parse(stopRes.stdout);
  assert.equal(out.decision, "block");
  assert.match(out.reason, /review_finding/);
  assert.match(out.reason, /docs\/review\/REVIEW_R2\.md/);
  assert.ok(!existsSync(join(repo, ".agents", "memory", "MEMORY.md")));
});

test("訊號優先序、已處理抑制與緩衝剪枝（50 會話／20 訊號）", () => {
  // 1. 優先序：user_correction > review_finding > test_red_to_green
  const top = selectTopSignal([
    { kind: "test_red_to_green", summary: "t" },
    { kind: "review_finding", summary: "r" },
    { kind: "user_correction", summary: "u" },
  ]);
  assert.equal(top.kind, "user_correction");

  const top2 = selectTopSignal([
    { kind: "test_red_to_green", summary: "t" },
    { kind: "review_finding", summary: "r" },
  ]);
  assert.equal(top2.kind, "review_finding");

  // 2. 本輪已執行 memory-add → Stop 自動放行
  const repo = tmpSandboxRepo();
  const dataDir = tmp("sf-v2-p2-handled-");
  const sessionId = "sess-already-added";
  recordPostToolUse(
    { session_id: sessionId, cwd: repo, tool_name: "Bash", tool_input: { command: "node project.mjs add --type pitfall --fact x" }, tool_response: { exitCode: 0 } },
    { targetRoot: repo, stateDir: dataDir },
  );
  const stopRes = runHook(
    STOP_HOOK,
    { hook_event_name: "Stop", session_id: sessionId, cwd: repo, last_assistant_message: "Done.", signal: "user_correction" },
    { cwd: repo, dataDir },
  );
  assert.equal(stopRes.status, 0);
  assert.equal(stopRes.stdout, "", "本輪已執行 memory-add 應直接放行");

  // 3. 緩衝剪枝：超過 50 會話自動裁舊；單會話訊號上限 20
  const pruneDir = tmp("sf-v2-p2-prune-");
  const sessions = {};
  for (let i = 0; i < MAX_BUFFER_SESSIONS + 10; i++) {
    sessions[`s-${i}`] = { sessionId: `s-${i}`, signals: [] };
  }
  saveSignalBuffer({ version: 1, sessions }, pruneDir);
  const loaded = loadSignalBuffer(pruneDir);
  assert.equal(Object.keys(loaded.sessions).length, MAX_BUFFER_SESSIONS);
  assert.equal(loaded.sessions["s-0"], undefined);
  assert.ok(loaded.sessions[`s-${MAX_BUFFER_SESSIONS + 9}`]);

  // 測試單會話 20 筆訊號上限
  const capSess = "sess-cap";
  for (let i = 0; i < MAX_SIGNALS_PER_SESSION + 5; i++) {
    recordPostToolUse(
      { session_id: capSess, cwd: repo, tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { exitCode: 1 } },
      { targetRoot: repo, stateDir: pruneDir },
    );
    recordPostToolUse(
      { session_id: capSess, cwd: repo, tool_name: "Edit", tool_input: { file_path: "src/app.mjs" }, tool_response: { ok: true } },
      { targetRoot: repo, stateDir: pruneDir },
    );
    recordPostToolUse(
      { session_id: capSess, cwd: repo, tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { exitCode: 1 } },
      { targetRoot: repo, stateDir: pruneDir },
    );
    recordPostToolUse(
      { session_id: capSess, cwd: repo, tool_name: "Edit", tool_input: { file_path: "src/app.mjs" }, tool_response: { ok: true } },
      { targetRoot: repo, stateDir: pruneDir },
    );
    recordPostToolUse(
      { session_id: capSess, cwd: repo, tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { exitCode: 0 } },
      { targetRoot: repo, stateDir: pruneDir },
    );
  }
  const afterCap = loadSignalBuffer(pruneDir);
  assert.equal(afterCap.sessions[capSess].signals.length, MAX_SIGNALS_PER_SESSION);
});

test("/memory-add CLI：支援 --signal 與 --verify 簡寫（file_exists / command / JSON）與錯誤阻擋", () => {
  const repo = tmpSandboxRepo();
  const r1 = memoryCliMain([
    "add",
    "--cwd",
    repo,
    "--type",
    "pitfall",
    "--signal",
    "test_red_to_green",
    "--verify",
    "command:npm test",
    "--fact",
    "ESM hooks must use .mjs suffix",
  ]);
  assert.equal(r1.added, true, JSON.stringify(r1));

  const r2 = memoryCliMain([
    "add",
    "--cwd",
    repo,
    "--type",
    "convention",
    "--signal",
    "review_finding",
    "--verify",
    "file_exists:src/app.mjs",
    "--fact",
    "Always validate relative paths before reading",
  ]);
  assert.equal(r2.added, true, JSON.stringify(r2));

  const r3 = memoryCliMain([
    "add",
    "--cwd",
    repo,
    "--type",
    "fact",
    "--signal",
    "user_correction",
    "--verify",
    '{"kind":"commit","ref":"abcdef1"}',
    "--fact",
    "Use commit SHA for release evidence",
  ]);
  assert.equal(r3.added, true, JSON.stringify(r3));

  const bad = memoryCliMain([
    "add",
    "--cwd",
    repo,
    "--type",
    "fact",
    "--verify",
    "missing-colon",
    "--fact",
    "Bad verify format",
  ]);
  assert.ok(bad.error, "非法 --verify 格式應回報 error");

  const pending = memoryCliMain(["pending", "--cwd", repo]);
  assert.equal(pending.records.length, 3);
  const bySignal = Object.fromEntries(pending.records.map((rec) => [rec.signal, rec]));
  assert.deepEqual(bySignal.test_red_to_green.verify, { kind: "command", ref: "npm test" });
  assert.deepEqual(bySignal.review_finding.verify, { kind: "file_exists", ref: "src/app.mjs" });
  assert.deepEqual(bySignal.user_correction.verify, { kind: "commit", ref: "abcdef1" });
});

test("四大 adapter（antigravity / minimax / pi / deepseek）同步橋接 skill-forge PostToolUse", async () => {
  const repo = tmpSandboxRepo();
  const dataDir = tmp("sf-v2-p2-adapters-");
  const sfPluginRoot = join(REPO_ROOT, "plugins", "skill-forge");

  // 1. Antigravity plan + shim 轉譯
  const agyPlan = antigravityAdapter.plan({ repoRoot: REPO_ROOT, scope: "user", only: ["skill-forge"], homeDir: "C:/fake-home" });
  const agySf = agyPlan.find((a) => a.name === "skill-forge");
  assert.ok(agySf.files["hooks/posttooluse-signal.mjs"]);
  assert.ok(agySf.files["hooks/lib/signals.mjs"]);
  const agyHooks = JSON.parse(agySf.files["hooks.json"]);
  assert.equal(agyHooks["skill-forge-posttool"]?.PostToolUse?.length, 1);
  assert.match(agyHooks["skill-forge-posttool"].PostToolUse[0].hooks[0].command, /posttooluse-signal/);

  const agyPayload = buildAgyPayload({
    hookEventName: "PostToolUse",
    conversationId: "agy-sess-1",
    cwd: repo,
    toolCall: { name: "run_command", args: { CommandLine: "npm test" } },
    toolResult: { exitCode: 1 },
  });
  assert.equal(agyPayload.tool_name, "Bash");
  assert.equal(agyPayload.tool_input.command, "npm test");
  assert.deepEqual(agyPayload.tool_response, { exitCode: 1 });

  const agyShimRun = spawnSync(process.execPath, [AGY_SHIM, "posttooluse-signal"], {
    input: JSON.stringify({
      hookEventName: "PostToolUse",
      conversationId: "agy-sess-shim",
      cwd: repo,
      toolCall: { name: "run_command", args: { CommandLine: "npm test" } },
      toolResult: { exitCode: 1 },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: sfPluginRoot, PLUGIN_DATA: dataDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(agyShimRun.status, 0, agyShimRun.stderr);
  assert.equal(agyShimRun.stdout.trim(), "{}");
  assert.equal(loadSignalBuffer(dataDir).sessions["agy-sess-shim"]?.testRuns?.length, 1);

  // 2. MiniMax plan + shim 轉譯
  const mmPlan = minimaxAdapter.plan({ repoRoot: REPO_ROOT, scope: "user", only: ["skill-forge"], homeDir: "C:/fake-home" });
  const mmSf = mmPlan.find((a) => a.name === "skill-forge");
  const mmHooks = JSON.parse(mmSf.files["hooks/hooks.json"]);
  assert.equal(mmHooks.hooks?.PostToolUse?.length, 1);
  assert.match(mmHooks.hooks.PostToolUse[0].hooks[0].command, /posttooluse-signal/);

  const mmShimRun = spawnSync(process.execPath, [MINIMAX_SHIM, "posttooluse-signal"], {
    input: JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: "mm-sess-shim",
      cwd: repo,
      tool_name: "bash",
      tool_input: { command: "npm test" },
      tool_response: { exitCode: 1 },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: sfPluginRoot, PLUGIN_DATA: dataDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(mmShimRun.status, 0, mmShimRun.stderr);
  assert.equal(mmShimRun.stdout, "");
  assert.equal(loadSignalBuffer(dataDir).sessions["mm-sess-shim"]?.testRuns?.length, 1);

  // 3. Pi plan + ExtensionAPI 橋接（tool_result → posttooluse-signal + agent_before_settle → stop-skill-nudge）
  const piPlan = piAdapter.plan({ repoRoot: REPO_ROOT, scope: "user", only: ["skill-forge"], homeDir: "C:/fake-home" });
  const piSf = piPlan.find((a) => a.name === "skill-forge");
  assert.match(piSf.files["index.js"], /"PostToolUse":\s*\[\s*"posttooluse-signal"\s*\]/);

  const piHandlers = new Map();
  const piExt = createPiExtension({
    pluginName: "skill-forge",
    pluginRoot: sfPluginRoot,
    hooks: { PostToolUse: ["posttooluse-signal"], Stop: ["stop-skill-nudge"] },
  });
  piExt({ on: (ev, fn) => piHandlers.set(ev, fn) });
  const prevPluginData = process.env.ZCODE_PLUGIN_DATA;
  process.env.ZCODE_PLUGIN_DATA = dataDir;
  try {
    const piCtx = { cwd: repo, sessionId: "pi-sess-bridge" };
    piHandlers.get("tool_result")({ toolName: "bash", input: { command: "npm test" }, isError: true }, piCtx);
    piHandlers.get("tool_result")({ toolName: "edit", input: { path: "src/app.mjs" }, isError: false }, piCtx);
    piHandlers.get("tool_result")({ toolName: "bash", input: { command: "npm test" }, isError: true }, piCtx);
    piHandlers.get("tool_result")({ toolName: "edit", input: { path: "src/app.mjs" }, isError: false }, piCtx);
    piHandlers.get("tool_result")({ toolName: "bash", input: { command: "npm test" }, isError: false }, piCtx);

    const settle1 = piHandlers.get("agent_before_settle")({ outcome: "completed", messages: [] }, piCtx);
    assert.equal(settle1?.continue, true);
    assert.match(settle1?.entries?.[0]?.content ?? "", /test_red_to_green/);

    // 防重入：緊接第二次 settle 應自動放行
    const settle2 = piHandlers.get("agent_before_settle")({ outcome: "completed", messages: [] }, piCtx);
    assert.equal(settle2, undefined, "Pi Stop 防重入閘應放行第二次 settle");
  } finally {
    if (prevPluginData === undefined) delete process.env.ZCODE_PLUGIN_DATA;
    else process.env.ZCODE_PLUGIN_DATA = prevPluginData;
  }

  // 4. DeepSeek plan + Cordis tools/post-execute 橋接
  const dshPlan = deepseekAdapter.plan({ repoRoot: REPO_ROOT, scope: "user", only: ["skill-forge"], homeDir: "C:/fake-home" });
  const dshSf = dshPlan.find((a) => a.name === "skill-forge");
  assert.match(dshSf.files["index.mjs"], /"PostToolUse":\s*\[\s*"posttooluse-signal"\s*\]/);

  const dshHandlers = new Map();
  const dshPlugin = createDeepSeekCordisPlugin({
    pluginName: "skill-forge",
    pluginRoot: sfPluginRoot,
    hooks: { PostToolUse: ["posttooluse-signal"] },
  });
  dshPlugin.apply({ on: (ev, fn) => dshHandlers.set(ev, fn) }, { cwd: repo });
  const prevData2 = process.env.ZCODE_PLUGIN_DATA;
  process.env.ZCODE_PLUGIN_DATA = dataDir;
  try {
    const decision = await dshHandlers.get("tools/post-execute")(
      { name: "bash", arguments: { command: "npm test" }, sessionId: "dsh-sess-bridge", cwd: repo },
      { exitCode: 1 },
      async () => ({ kind: "accept" }),
    );
    assert.equal(decision.kind, "accept");
    assert.equal(loadSignalBuffer(dataDir).sessions["dsh-sess-bridge"]?.testRuns?.length, 1);
  } finally {
    if (prevData2 === undefined) delete process.env.ZCODE_PLUGIN_DATA;
    else process.env.ZCODE_PLUGIN_DATA = prevData2;
  }
});
