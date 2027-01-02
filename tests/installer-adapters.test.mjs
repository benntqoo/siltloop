// T2：Antigravity Adapter 契約（R1 copy 雜湊一致性、R7 project scope、R9 shim 失敗留痕、R10 反向用例）。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ADAPTERS } from "../src/adapters/index.mjs";
import { antigravityAdapter } from "../src/adapters/antigravity.mjs";
import { codexAdapter } from "../src/adapters/codex.mjs";
import { deepseekAdapter } from "../src/adapters/deepseek.mjs";
import {
  ALL_DEGRADED_COMMAND_SKILL_NAMES,
  replaceOrThrow,
} from "../src/adapters/degraded-command-skill.mjs";
import { geminiCliAdapter } from "../src/adapters/gemini-cli.mjs";
import { minimaxAdapter, translateSubagentToolsForMinimax } from "../src/adapters/minimax.mjs";
import { opencodeAdapter } from "../src/adapters/opencode.mjs";
import { piAdapter } from "../src/adapters/pi.mjs";
import { workbuddyAdapter } from "../src/adapters/workbuddy.mjs";
import {
  checkZcodeMetadataBudget,
  reconcileZcodeMarketplace,
  reconcileZcodePlugins,
  rewriteZcodeCommandLocators,
  zcodeAdapter,
} from "../src/adapters/zcode.mjs";
import { createDirLink, removeLinkOnly } from "../src/core/fs-ops.mjs";
import { hashDirectory } from "../src/core/hash.mjs";
import { detectRunningHost } from "../src/core/host-detect.mjs";
import { buildZcodePayload, mapAgyToolToZcode, translateOutput } from "../src/shims/antigravity-hook.mjs";
import {
  buildSiltloopPayload as buildDshPayload,
  createDeepSeekCordisPlugin,
  mapDshToolToZcode,
  runSiltloopHook as runDshSiltloopHook,
} from "../src/shims/deepseek-cordis-bridge.mjs";
import {
  buildSiltloopPayload as buildMinimaxPayload,
  mapMinimaxToolToZcode,
  translateOutput as translateMinimaxOutput,
} from "../src/shims/minimax-hook.mjs";
import {
  buildSiltloopPayload as buildPiPayload,
  createPiExtension,
  mapPiToolToZcode,
  runSiltloopHook as runPiSiltloopHook,
} from "../src/shims/pi-extension-bridge.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const SHIM_PATH = join(REPO_ROOT, "src", "shims", "antigravity-hook.mjs");
const MINIMAX_SHIM_PATH = join(REPO_ROOT, "src", "shims", "minimax-hook.mjs");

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

test("antigravityAdapter.plan：全組件（3 插件＋2 技能＋4 子代理）契約驗證", () => {
  const actions = antigravityAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "user",
    mode: "auto",
    homeDir: "C:/fake-home",
  });
  assert.equal(actions.length, 9);

  // 1. memory-loop
  const ml = actions.find((a) => a.name === "memory-loop");
  assert.ok(ml);
  assert.equal(ml.kind, "plugin");
  assert.equal(ml.mode, "copy");
  assert.ok(ml.files["plugin.json"]);
  assert.ok(ml.files["hooks.json"]);
  assert.equal(ml.files["hooks/hooks.json"], undefined);
  assert.ok(ml.files["shims/antigravity-hook.mjs"]);
  assert.ok(ml.files["hooks/recall-memory.mjs"]);
  assert.ok(ml.files["hooks/lib/project.mjs"]);
  assert.doesNotMatch(ml.files["skills/memory-add/SKILL.md"], /installed_plugins\.json/);
  assert.doesNotMatch(ml.files["skills/memory-add/SKILL.md"], /\$ARGUMENTS/, "降級技能不應殘留 $ARGUMENTS");
  assert.doesNotMatch(ml.files["skills/memory-loop/SKILL.md"], /\$ARGUMENTS/, "降級技能不應殘留 $ARGUMENTS");
  assert.match(ml.files["skills/memory-add/SKILL.md"], /\.gemini/);

  const mlHooks = JSON.parse(ml.files["hooks.json"]);
  const ss = mlHooks["memory-loop-session"]?.SessionStart;
  assert.ok(Array.isArray(ss) && ss.length === 1);
  assert.equal(ss[0].type, "command");
  assert.equal(ss[0].timeout, 10);
  assert.match(ss[0].command, /antigravity-hook\.mjs recall-memory/);

  // 2. project-guardrails（SessionStart 扁平 2 條 + PreToolUse 分組 matcher:"*" + guardrails 降級技能）
  const pg = actions.find((a) => a.name === "project-guardrails");
  assert.ok(pg);
  assert.equal(pg.kind, "plugin");
  assert.equal(pg.mode, "copy");
  assert.equal(pg.files["hooks/hooks.json"], undefined);
  assert.ok(pg.files["hooks/session-rules.mjs"]);
  assert.ok(pg.files["hooks/session-entrypoints.mjs"]);
  assert.ok(pg.files["hooks/pretooluse-guard.mjs"]);
  assert.ok(pg.files["shims/antigravity-hook.mjs"]);
  assert.match(pg.files["skills/guardrails/SKILL.md"], /run_command/);
  assert.doesNotMatch(pg.files["skills/guardrails/SKILL.md"], /\$ARGUMENTS/);
  const pgHooks = JSON.parse(pg.files["hooks.json"]);
  assert.equal(pgHooks["project-guardrails-session"]?.SessionStart?.length, 2);
  const preGroups = pgHooks["project-guardrails-pretool"]?.PreToolUse;
  assert.ok(Array.isArray(preGroups) && preGroups.length === 1);
  assert.equal(preGroups[0].matcher, "*");
  assert.equal(preGroups[0].hooks[0].type, "command");
  assert.match(preGroups[0].hooks[0].command, /antigravity-hook\.mjs pretooluse-guard/);

  // 3. skill-forge（SessionStart 扁平 + Stop 扁平 + scripts/skill-budget.mjs + 2 降級技能）
  const sf = actions.find((a) => a.name === "skill-forge");
  assert.ok(sf);
  assert.equal(sf.kind, "plugin");
  assert.equal(sf.mode, "copy");
  assert.equal(sf.files["hooks/hooks.json"], undefined);
  assert.ok(sf.files["hooks/session-skill-rules.mjs"]);
  assert.ok(sf.files["hooks/stop-skill-nudge.mjs"]);
  assert.ok(sf.files["scripts/skill-budget.mjs"]);
  assert.ok(sf.files["shims/antigravity-hook.mjs"]);
  // S1 + MU11：skill-forge 降級技能全文與鉤子可執行程式碼不得殘留 .zcode/skills 或 .zcode/commands
  for (const [rel, content] of Object.entries(sf.files)) {
    if (rel.startsWith("scripts/")) continue;
    const text = Buffer.isBuffer(content) ? content.toString("utf-8") : String(content);
    const checkText = rel.endsWith(".mjs")
      ? text
          .split(/\r?\n/)
          .filter((l) => !/^\s*(?:\/\/|\*)/.test(l))
          .join("\n")
      : text;
    assert.doesNotMatch(checkText, /\.zcode[\\/](?:skills|commands)/, `skill-forge 渲染檔 ${rel} 不得殘留 .zcode/skills 或 .zcode/commands`);
  }
  assert.match(sf.files["hooks/lib/project.mjs"].toString("utf-8"), /join\(root,\s*"\.agents",\s*"skills"\)/);
  const sfBody = sf.files["skills/skill-forge/SKILL.md"].replace(/^---[\s\S]*?---\n/, "");
  assert.match(sfBody, /\.agents\/skills\//, "skill-forge 正文應對齊 D-SK1 落點");
  assert.doesNotMatch(sf.files["hooks/session-skill-rules.mjs"].toString("utf-8"), /上下文已被压缩/);
  assert.ok(sf.degraded.some((d) => d.includes("SessionStart matcher")), "skill-forge 應在 degraded 揭露 SessionStart matcher 忽略");
  assert.doesNotMatch(sf.files["skills/skill-forge/SKILL.md"], /\$ARGUMENTS/);
  assert.doesNotMatch(sf.files["skills/skill-audit/SKILL.md"], /installed_plugins\.json/);
  assert.doesNotMatch(sf.files["skills/skill-audit/SKILL.md"], /\$ARGUMENTS/);
  const sfHooks = JSON.parse(sf.files["hooks.json"]);
  assert.equal(sfHooks["skill-forge-session"]?.SessionStart?.length, 1);
  assert.equal(sfHooks["skill-forge-stop"]?.Stop?.length, 1);
  assert.equal(sfHooks["skill-forge-stop"].Stop[0].type, "command");
  assert.match(sfHooks["skill-forge-stop"].Stop[0].command, /antigravity-hook\.mjs stop-skill-nudge/);

  // 4. skills（cross-review + doc-protocol）
  for (const sk of ["cross-review", "doc-protocol"]) {
    const act = actions.find((a) => a.name === sk);
    assert.ok(act, `缺少技能 ${sk}`);
    assert.equal(act.kind, "skill");
    assert.equal(act.mode, "junction");
  }

  // 5. 4 subagents（implementer / researcher / spec-reviewer / standards-reviewer）
  for (const sub of ["implementer", "researcher", "spec-reviewer", "standards-reviewer"]) {
    const act = actions.find((a) => a.name === sub);
    assert.ok(act, `缺少子代理 ${sub}`);
    assert.equal(act.kind, "subagent");
    assert.equal(act.mode, "copy");
    assert.ok(act.files["plugin.json"]);
    const agentMd = act.files[`agents/${sub}.md`];
    assert.ok(agentMd, `缺少 agents/${sub}.md`);
    assert.match(agentMd, /\bsubagent:\s*true\b/);
    assert.match(agentMd, /\bmainAgent:\s*false\b/, "S3：子代理前言必須宣告 mainAgent: false");
    assert.match(agentMd, /\bread_file\b/);
    assert.match(agentMd, /\bmanage_task\b/, "S3：含 Bash 權限的子代理必須映射 manage_task");
    assert.doesNotMatch(agentMd, /^\s+-\s+(?:Read|Bash|Skill)$/m, "應將 ZCode 工具名轉譯為 Antigravity 工具名");
    assert.doesNotMatch(agentMd, /调\s*(?:\*\*)?Skill\s*工具(?:\*\*)?/, "S3：內文不得要求呼叫已移除的 Skill 工具");
    assert.doesNotMatch(agentMd, /\bBash\s*只用来跑/, "S3：內文應改寫 Bash 為 run_command");
    assert.ok(Array.isArray(act.degraded) && act.degraded.length > 0, `S3：${sub} 必須如實揭露被移除的前言或工具欄位`);
  }
  const implAct = actions.find((a) => a.name === "implementer");
  assert.ok(implAct.degraded.some((d) => d.includes("tools:Skill dropped")), "implementer 必揭露 Skill 授權移除");
  const resAct = actions.find((a) => a.name === "researcher");
  assert.ok(resAct.degraded.some((d) => d.includes("tools:WebFetch -> search_web")), "researcher 必揭露 WebFetch 降級");
});

test("antigravityAdapter.plan（R1+R7）：--mode copy 雜湊與磁碟一致；project scope 定位式指向 .agents/plugins/", () => {
  const copyActions = antigravityAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "user",
    mode: "copy",
    only: ["cross-review"],
    homeDir: "C:/fake-home",
  });
  assert.equal(copyActions.length, 1);
  const act = copyActions[0];
  assert.equal(act.mode, "copy");

  // R1：實際落盤後 hashDirectory 必須與 renderedSha256 完全一致
  const dir = tmp("inst-adp-copy-");
  const owned = Object.keys(act.files);
  for (const rel of owned) {
    const abs = join(dir, ...rel.split("/"));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, act.files[rel]);
  }
  assert.equal(hashDirectory(dir, owned), act.renderedSha256, "copy 渲染雜湊必須與磁碟雜湊一致");

  // R7：project scope 降級技能必須指向專案 .agents/plugins/，不可寫死 ~/.gemini/config
  const projActions = antigravityAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "project",
    only: ["memory-loop"],
    projectRoot: dir,
  });
  const projAdd = projActions[0].files["skills/memory-add/SKILL.md"];
  assert.match(projAdd, /\.agents/);
  assert.doesNotMatch(projAdd, /\.gemini/);
});

test("antigravity-hook shim（R9+R10）：正常轉譯＋子鉤子非零失敗／缺失／逾時皆 fail-open {} 並留 stderr 痕跡", () => {
  const zp = buildZcodePayload({
    conversationId: "conv-1",
    workspacePaths: ["/ws/demo"],
    hookEventName: "PreToolUse",
    toolCall: {
      id: "t1",
      name: "run_command",
      args: { CommandLine: "echo hi", Path: "a/.env", Content: "SECRET=1", Target: "old", Replacement: "new" },
    },
  });
  assert.equal(zp.hook_event_name, "PreToolUse");
  assert.equal(zp.cwd, "/ws/demo");
  assert.equal(zp.session_id, "conv-1");
  assert.equal(zp.tool_name, "Bash", "B1：run_command 應正規化為 Bash");
  assert.equal(zp.raw_tool_name, "run_command", "B1：保留宿主原工具名供原名規則一併比對");
  assert.equal(zp.tool_input.CommandLine, "echo hi");
  assert.equal(zp.tool_input.command, "echo hi");
  assert.equal(zp.tool_input.file_path, "a/.env");
  assert.equal(zp.tool_input.content, "SECRET=1");
  assert.equal(zp.tool_input.old_string, "old");
  assert.equal(zp.tool_input.new_string, "new");
  assert.equal(mapAgyToolToZcode("write_file"), "Write");
  assert.equal(mapAgyToolToZcode("edit_file"), "Edit");
  assert.equal(mapAgyToolToZcode("read_file"), "Read");
  assert.equal(mapAgyToolToZcode("view_file"), "Read");
  assert.equal(mapAgyToolToZcode("browser_click"), "browser_click", "未知工具名原樣透傳，不猜測");

  // B2：Stop 載荷無 lastAssistantMessage 時，應從 transcriptPath 擷取最後一筆 PLANNER_RESPONSE
  const transcriptDir = tmp("inst-shim-transcript-");
  const transcriptPath = join(transcriptDir, "transcript.jsonl");
  writeFileSync(
    transcriptPath,
    [
      JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", content: "hello" }),
      JSON.stringify({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", content: "first reply" }),
      JSON.stringify({ step_index: 2, source: "MODEL", type: "PLANNER_RESPONSE", content: "final assistant summary text" }),
    ].join("\n") + "\n",
  );
  const zpStopFromTranscript = buildZcodePayload({
    conversationId: "conv-2",
    hookEventName: "Stop",
    transcriptPath,
    continuationActive: true,
  });
  assert.equal(zpStopFromTranscript.stop_hook_active, true, "Antigravity continuationActive 必須映射到 stop_hook_active");
  assert.equal(zpStopFromTranscript.last_assistant_message, "final assistant summary text");
  assert.equal(zpStopFromTranscript.lastAssistantMessage, "final assistant summary text");

  assert.deepEqual(
    translateOutput("SessionStart", JSON.stringify({ hookSpecificOutput: { additionalContext: "hello memory" } })),
    { injectSteps: [{ systemMessage: { systemMessage: "hello memory" } }] },
  );
  assert.deepEqual(
    translateOutput("PreToolUse", JSON.stringify({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "forbidden" } })),
    { decision: "deny", reason: "forbidden" },
  );
  assert.deepEqual(
    translateOutput("Stop", JSON.stringify({ decision: "block", reason: "distill first" })),
    { decision: "continue", reason: "distill first" },
  );
  assert.deepEqual(translateOutput("SessionStart", ""), {});
  assert.deepEqual(translateOutput("SessionStart", "{broken"), {});

  // R9 + M37/M38：實跑子行程非零退出、缺少鉤子與逾時，皆應輸出 {}（exit 0）且 stderr 留 fail_open 痕跡
  const fakePlugin = tmp("inst-shim-fail-");
  mkdirSync(join(fakePlugin, "hooks"), { recursive: true });
  writeFileSync(
    join(fakePlugin, "hooks", "broken.mjs"),
    'process.stdout.write(JSON.stringify({hookSpecificOutput:{additionalContext:"must-not-leak"}})); process.stderr.write("boom"); process.exit(1);\n',
  );
  writeFileSync(join(fakePlugin, "hooks", "slow.mjs"), "setTimeout(() => {}, 5000);\n");

  const rBroken = spawnSync(process.execPath, [SHIM_PATH, "broken"], {
    input: JSON.stringify({ hookEventName: "SessionStart", cwd: fakePlugin }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: fakePlugin },
  });
  assert.equal(rBroken.status, 0);
  assert.deepEqual(JSON.parse(rBroken.stdout), {}, "子進程非零退出不得轉譯其 stdout");
  assert.match(rBroken.stderr, /\[antigravity-hook fail_open\].*reason=child_failed/);

  const rMissing = spawnSync(process.execPath, [SHIM_PATH, "no-such-hook"], {
    input: JSON.stringify({ hookEventName: "SessionStart", cwd: fakePlugin }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: fakePlugin },
  });
  assert.equal(rMissing.status, 0);
  assert.deepEqual(JSON.parse(rMissing.stdout), {});
  assert.match(rMissing.stderr, /\[antigravity-hook fail_open\].*reason=hook_not_found/);

  const rSlow = spawnSync(process.execPath, [SHIM_PATH, "slow"], {
    input: JSON.stringify({ hookEventName: "SessionStart", cwd: fakePlugin }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: fakePlugin, HARNESS_SHIM_TIMEOUT_MS: "120" },
  });
  assert.equal(rSlow.status, 0);
  assert.deepEqual(JSON.parse(rSlow.stdout), {});
  assert.match(rSlow.stderr, /\[antigravity-hook fail_open\].*reason=timeout/);
});

test("M1/M2/M3/M4/M5 capabilities 契約斷言（adapter-skills-spec §2.1 & pi-deepseek-measured §5）：9 個 adapter 齊全、排除 gemini-desktop", () => {
  const VALID_PRECEDENCE = new Set(["same", "agents_first", "native_first", "native_only"]);
  const VALID_SCOPE = new Set(["project", "user"]);
  const VALID_MODE = new Set(["junction", "copy"]);
  const VALID_HOOK_LOC = new Set(["plugin_root", "settings_json", "hooks_json", "js_plugin", "cordis_plugin"]);
  const VALID_SUBAGENT_FMT = new Set(["markdown", "toml", "extension", "none"]);

  assert.deepEqual(
    [...ADAPTERS.keys()],
    ["antigravity", "codex", "opencode", "gemini-cli", "workbuddy", "zcode", "minimax", "pi", "deepseek"],
  );
  assert.equal(ADAPTERS.has("gemini-desktop"), false, "D-SK2：消費版 Gemini Desktop 必須明確排除");

  for (const [id, adapter] of ADAPTERS) {
    const c = adapter.capabilities;
    assert.ok(c && typeof c === "object", `${id} 缺少 capabilities`);
    assert.ok(c.projectSkillsDir === null || typeof c.projectSkillsDir === "string", `${id}.projectSkillsDir 必須為 string | null`);
    assert.ok(c.userSkillsDir === null || typeof c.userSkillsDir === "string", `${id}.userSkillsDir 必須為 string | null`);
    assert.ok(VALID_SCOPE.has(c.defaultSkillScope), `${id}.defaultSkillScope 非法：${c.defaultSkillScope}`);
    assert.ok(VALID_PRECEDENCE.has(c.nativeVsAgentsPrecedence), `${id}.nativeVsAgentsPrecedence 非法：${c.nativeVsAgentsPrecedence}`);
    assert.ok(VALID_MODE.has(c.defaultSkillMode), `${id}.defaultSkillMode 非法：${c.defaultSkillMode}`);
    assert.ok(
      typeof c.supportsJunction === "boolean" || c.supportsJunction === "unverified",
      `${id}.supportsJunction 必須為 boolean | "unverified"`,
    );
    assert.ok(Number.isInteger(c.maxSkillDepth) && c.maxSkillDepth >= 1, `${id}.maxSkillDepth 必須為正整數`);
    assert.equal(typeof c.requiresProjectTrust, "boolean", `${id}.requiresProjectTrust 必須為 boolean`);
    assert.ok(VALID_HOOK_LOC.has(c.hookConfigLocation), `${id}.hookConfigLocation 非法：${c.hookConfigLocation}`);
    assert.equal(typeof c.hookTrustGate, "boolean", `${id}.hookTrustGate 必須為 boolean`);
    assert.ok(VALID_SUBAGENT_FMT.has(c.subagentFormat), `${id}.subagentFormat 非法：${c.subagentFormat}`);
  }

  // 逐一核對 5 家 adapter 契約值（對齊 adapter-skills-spec §2.2 + subagent-hook-support §4.3）
  assert.equal(antigravityAdapter.capabilities.projectSkillsDir, ".agents/skills");
  assert.equal(antigravityAdapter.capabilities.userSkillsDir, "~/.gemini/config/skills");
  assert.equal(antigravityAdapter.capabilities.defaultSkillMode, "junction");
  assert.equal(antigravityAdapter.capabilities.hookConfigLocation, "plugin_root");
  assert.equal(antigravityAdapter.capabilities.hookTrustGate, false);
  assert.equal(antigravityAdapter.capabilities.subagentFormat, "markdown");

  assert.equal(codexAdapter.capabilities.projectSkillsDir, ".agents/skills");
  assert.equal(codexAdapter.capabilities.userSkillsDir, "~/.agents/skills");
  assert.equal(codexAdapter.capabilities.nativeVsAgentsPrecedence, "same");
  assert.equal(codexAdapter.capabilities.defaultSkillMode, "junction");
  assert.equal(codexAdapter.capabilities.supportsJunction, true);
  assert.equal(codexAdapter.capabilities.hookConfigLocation, "hooks_json");
  assert.equal(codexAdapter.capabilities.hookTrustGate, true);
  assert.equal(codexAdapter.capabilities.subagentFormat, "toml");

  assert.equal(opencodeAdapter.capabilities.projectSkillsDir, ".agents/skills");
  assert.equal(opencodeAdapter.capabilities.nativeVsAgentsPrecedence, "agents_first");
  assert.equal(opencodeAdapter.capabilities.defaultSkillMode, "junction");
  assert.equal(opencodeAdapter.capabilities.supportsJunction, true);
  assert.equal(opencodeAdapter.capabilities.hookConfigLocation, "js_plugin");
  assert.equal(opencodeAdapter.capabilities.hookTrustGate, false);
  assert.equal(opencodeAdapter.capabilities.subagentFormat, "markdown");

  assert.equal(geminiCliAdapter.capabilities.projectSkillsDir, ".agents/skills");
  assert.equal(geminiCliAdapter.capabilities.nativeVsAgentsPrecedence, "agents_first");
  assert.equal(geminiCliAdapter.capabilities.supportsJunction, "unverified");
  assert.equal(geminiCliAdapter.capabilities.hookConfigLocation, "settings_json");
  assert.equal(geminiCliAdapter.capabilities.hookTrustGate, false);
  assert.equal(geminiCliAdapter.capabilities.subagentFormat, "markdown");

  assert.equal(workbuddyAdapter.capabilities.projectSkillsDir, ".workbuddy/skills");
  assert.equal(workbuddyAdapter.capabilities.userSkillsDir, "~/.workbuddy/skills");
  assert.equal(workbuddyAdapter.capabilities.nativeVsAgentsPrecedence, "native_only");
  assert.equal(workbuddyAdapter.capabilities.defaultSkillMode, "copy");
  assert.equal(workbuddyAdapter.capabilities.supportsJunction, "unverified");
  assert.equal(workbuddyAdapter.capabilities.hookConfigLocation, "settings_json");
  assert.equal(workbuddyAdapter.capabilities.hookTrustGate, true);
  assert.equal(workbuddyAdapter.capabilities.subagentFormat, "markdown");

  // M3：zcode 全欄核對（adapter-skills-spec §2.2 + subagent-hook-support §1/§2/§4.3）
  assert.equal(zcodeAdapter.capabilities.plugins, true);
  assert.deepEqual(zcodeAdapter.capabilities.hookEvents, [
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PermissionRequest",
    "PostToolUse",
    "PostToolUseFailure",
    "Stop",
  ]);
  assert.equal(zcodeAdapter.capabilities.hookHandlerType, "command");
  assert.equal(zcodeAdapter.capabilities.hookProtocol, "claude_snake_json");
  assert.equal(zcodeAdapter.capabilities.hookConfigLocation, "hooks_json");
  assert.equal(zcodeAdapter.capabilities.hookTrustGate, true);
  assert.equal(zcodeAdapter.capabilities.subagentFormat, "markdown");
  assert.equal(zcodeAdapter.capabilities.skills, true);
  assert.equal(zcodeAdapter.capabilities.rulesUser, true);
  assert.equal(zcodeAdapter.capabilities.rulesProject, true);
  assert.equal(zcodeAdapter.capabilities.subagents, true);
  assert.equal(zcodeAdapter.capabilities.commands, true);
  assert.equal(zcodeAdapter.capabilities.mcp, true);
  assert.equal(zcodeAdapter.capabilities.skillPrecedence, "user_first");
  assert.equal(zcodeAdapter.capabilities.projectSkillsDir, ".agents/skills");
  assert.equal(zcodeAdapter.capabilities.nativeProjectSkillsDir, ".zcode/skills");
  assert.equal(zcodeAdapter.capabilities.userSkillsDir, "~/.agents/skills");
  assert.equal(zcodeAdapter.capabilities.defaultSkillScope, "project");
  assert.equal(zcodeAdapter.capabilities.nativeVsAgentsPrecedence, "native_first");
  assert.equal(zcodeAdapter.capabilities.defaultSkillMode, "junction");
  assert.equal(zcodeAdapter.capabilities.supportsJunction, "unverified");
  assert.equal(zcodeAdapter.capabilities.maxSkillDepth, 1);
  assert.equal(zcodeAdapter.capabilities.requiresProjectTrust, false);

  // M4：minimax 全欄核對（adapter-skills-spec §2.2 + subagent-hook-support §1/§2/§4.3 + Local Plugin V1）
  assert.equal(minimaxAdapter.capabilities.plugins, true);
  assert.deepEqual(minimaxAdapter.capabilities.hookEvents, [
    "SessionStart",
    "SessionEnd",
    "UserPromptSubmit",
    "PreToolUse",
    "PermissionRequest",
    "PostToolUse",
    "SubagentStart",
    "SubagentStop",
    "Stop",
    "PreCompact",
    "PostCompact",
  ]);
  assert.equal(minimaxAdapter.capabilities.hookHandlerType, "command");
  assert.equal(minimaxAdapter.capabilities.hookProtocol, "claude_snake_json");
  assert.equal(minimaxAdapter.capabilities.hookConfigLocation, "hooks_json");
  assert.equal(minimaxAdapter.capabilities.hookTrustGate, false);
  assert.equal(minimaxAdapter.capabilities.subagentFormat, "markdown");
  assert.equal(minimaxAdapter.capabilities.skills, true);
  assert.equal(minimaxAdapter.capabilities.rulesUser, true);
  assert.equal(minimaxAdapter.capabilities.rulesProject, true);
  assert.equal(minimaxAdapter.capabilities.subagents, true);
  assert.equal(minimaxAdapter.capabilities.commands, false);
  assert.equal(minimaxAdapter.capabilities.mcp, true);
  assert.equal(minimaxAdapter.capabilities.skillPrecedence, "workspace_first");
  assert.equal(minimaxAdapter.capabilities.projectSkillsDir, ".agents/skills");
  assert.equal(minimaxAdapter.capabilities.nativeProjectSkillsDir, ".minimax/skills");
  assert.equal(minimaxAdapter.capabilities.userSkillsDir, "~/.agents/skills");
  assert.equal(minimaxAdapter.capabilities.defaultSkillScope, "project");
  assert.equal(minimaxAdapter.capabilities.nativeVsAgentsPrecedence, "native_first");
  assert.equal(minimaxAdapter.capabilities.defaultSkillMode, "junction");
  assert.equal(minimaxAdapter.capabilities.supportsJunction, "unverified");
  assert.equal(minimaxAdapter.capabilities.maxSkillDepth, 1);
  assert.equal(minimaxAdapter.capabilities.requiresProjectTrust, false);

  // M5：pi 全欄核對（pi-deepseek-measured §5）
  assert.equal(piAdapter.capabilities.plugins, true);
  assert.deepEqual(piAdapter.capabilities.hookEvents, ["SessionStart", "PreToolUse", "PostToolUse", "Stop"]);
  assert.equal(piAdapter.capabilities.hookHandlerType, "js_plugin");
  assert.equal(piAdapter.capabilities.hookProtocol, "pi_extension_api");
  assert.equal(piAdapter.capabilities.hookConfigLocation, "js_plugin");
  assert.equal(piAdapter.capabilities.hookTrustGate, true);
  assert.equal(piAdapter.capabilities.subagentFormat, "extension");
  assert.equal(piAdapter.capabilities.skills, true);
  assert.equal(piAdapter.capabilities.subagents, false);
  assert.equal(piAdapter.capabilities.projectSkillsDir, ".agents/skills");
  assert.equal(piAdapter.capabilities.nativeProjectSkillsDir, ".pi/skills");
  assert.equal(piAdapter.capabilities.userSkillsDir, "~/.agents/skills");
  assert.equal(piAdapter.capabilities.defaultSkillScope, "project");
  assert.equal(piAdapter.capabilities.nativeVsAgentsPrecedence, "native_first");
  assert.equal(piAdapter.capabilities.defaultSkillMode, "junction");
  assert.equal(piAdapter.capabilities.supportsJunction, true);
  assert.equal(piAdapter.capabilities.maxSkillDepth, 1);
  assert.equal(piAdapter.capabilities.requiresProjectTrust, true);

  // M5：deepseek 全欄核對（pi-deepseek-measured §5）
  assert.equal(deepseekAdapter.capabilities.plugins, true);
  assert.deepEqual(deepseekAdapter.capabilities.hookEvents, ["SessionStart", "PreToolUse", "PostToolUse"]);
  assert.equal(deepseekAdapter.capabilities.hookHandlerType, "cordis_plugin");
  assert.equal(deepseekAdapter.capabilities.hookProtocol, "cordis_waterfall");
  assert.equal(deepseekAdapter.capabilities.hookConfigLocation, "cordis_plugin");
  assert.equal(deepseekAdapter.capabilities.hookTrustGate, false);
  assert.equal(deepseekAdapter.capabilities.subagentFormat, "none");
  assert.equal(deepseekAdapter.capabilities.skills, true);
  assert.equal(deepseekAdapter.capabilities.subagents, false);
  assert.equal(deepseekAdapter.capabilities.projectSkillsDir, ".agents/skills");
  assert.equal(deepseekAdapter.capabilities.nativeProjectSkillsDir, ".dsh/skills");
  assert.equal(deepseekAdapter.capabilities.userSkillsDir, "~/.agents/skills");
  assert.equal(deepseekAdapter.capabilities.defaultSkillScope, "project");
  assert.equal(deepseekAdapter.capabilities.nativeVsAgentsPrecedence, "native_first");
  assert.equal(deepseekAdapter.capabilities.defaultSkillMode, "junction");
  assert.equal(deepseekAdapter.capabilities.supportsJunction, true);
  assert.equal(deepseekAdapter.capabilities.maxSkillDepth, 1);
  assert.equal(deepseekAdapter.capabilities.requiresProjectTrust, false);
});

test("M2 首批技能 Adapter（codex / opencode / gemini-cli / workbuddy）plan 與 detect 契約", () => {
  const scratch = tmp("inst-m2-skills-adp-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  mkdirSync(join(fakeHome, ".codex"), { recursive: true });
  mkdirSync(join(fakeHome, ".config", "opencode"), { recursive: true });
  mkdirSync(join(fakeHome, ".workbuddy"), { recursive: true });
  mkdirSync(fakeProj, { recursive: true });

  // codex / opencode / gemini-cli 共享 .agents/skills + 預設 junction
  for (const adp of [codexAdapter, opencodeAdapter, geminiCliAdapter]) {
    const acts = adp.plan({ repoRoot: REPO_ROOT, scope: "project", mode: "auto", homeDir: fakeHome, projectRoot: fakeProj });
    assert.equal(acts.length, 2);
    for (const a of acts) {
      assert.equal(a.kind, "skill");
      assert.equal(a.mode, "junction");
      assert.equal(a.targetPath, join(fakeProj, ".agents", "skills", a.name));
    }
    const copyActs = adp.plan({ repoRoot: REPO_ROOT, scope: "user", mode: "copy", homeDir: fakeHome, projectRoot: fakeProj });
    assert.equal(copyActs.length, 2);
    assert.ok(copyActs.every((a) => a.mode === "copy" && a.targetPath === join(fakeHome, ".agents", "skills", a.name)));
  }

  // workbuddy 走原生 .workbuddy/skills + 預設強制 copy（D-SK3）
  const wbProj = workbuddyAdapter.plan({ repoRoot: REPO_ROOT, scope: "project", mode: "auto", homeDir: fakeHome, projectRoot: fakeProj });
  assert.equal(wbProj.length, 2);
  for (const a of wbProj) {
    assert.equal(a.kind, "skill");
    assert.equal(a.mode, "copy", "D-SK3：workbuddy --mode auto 必為 copy");
    assert.equal(a.targetPath, join(fakeProj, ".workbuddy", "skills", a.name));
  }
  const wbUser = workbuddyAdapter.plan({ repoRoot: REPO_ROOT, scope: "user", mode: "auto", homeDir: fakeHome, projectRoot: fakeProj });
  assert.equal(wbUser.length, 2);
  assert.ok(wbUser.every((a) => a.mode === "copy" && a.targetPath === join(fakeHome, ".workbuddy", "skills", a.name)));

  // detect 狀態
  assert.equal(codexAdapter.detect({ homeDir: fakeHome, env: {} }).installed, true);
  assert.equal(opencodeAdapter.detect({ homeDir: fakeHome, env: {} }).installed, true);
  assert.equal(workbuddyAdapter.detect({ homeDir: fakeHome, env: {} }).installed, true);
  assert.equal(geminiCliAdapter.detect({ homeDir: fakeHome, env: {} }).installed, false);

  // S2：家目錄只有 Antigravity 的 .gemini/config 與 .gemini/antigravity 時，gemini-cli 必為 installed=false
  mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
  mkdirSync(join(fakeHome, ".gemini", "antigravity"), { recursive: true });
  assert.equal(
    geminiCliAdapter.detect({ homeDir: fakeHome, env: {} }).installed,
    false,
    "S2：僅存在 Antigravity 的 ~/.gemini/config 不得判定 gemini-cli 已安裝",
  );
  // PATH 上有 gemini 可執行檔時判定 installed=true
  const fakeBin = join(scratch, "bin");
  mkdirSync(fakeBin, { recursive: true });
  writeFileSync(join(fakeBin, process.platform === "win32" ? "gemini.cmd" : "gemini"), "#!/bin/sh\n");
  assert.equal(geminiCliAdapter.detect({ homeDir: fakeHome, env: { PATH: fakeBin } }).installed, true);
  // 存在 ~/.gemini/settings.json 時判定 installed=true
  writeFileSync(join(fakeHome, ".gemini", "settings.json"), "{}\n");
  assert.equal(geminiCliAdapter.detect({ homeDir: fakeHome, env: {} }).installed, true);
  // S2：Gemini.exe（消費版桌面 App）不得觸發 gemini-cli hostRunning=true
  const geminiHost = detectRunningHost("gemini-cli", {
    listProcesses: () => ({ ok: true, names: ["Gemini.exe", "node.exe"], method: "mock" }),
  });
  assert.equal(geminiHost.running, false);
  assert.equal(geminiHost.status, "unknown");

  // G1（MU4 + MU7）：subagent 契約檢查與 workbuddy junction WARN 必須有鑑別力
  const subDirOk = join(scratch, "sub-ok");
  const subDirBad = join(scratch, "sub-bad");
  mkdirSync(join(subDirOk, "agents"), { recursive: true });
  mkdirSync(join(subDirBad, "agents"), { recursive: true });
  writeFileSync(join(subDirOk, "plugin.json"), '{"name":"siltloop-agent-implementer"}\n');
  writeFileSync(join(subDirOk, "agents", "implementer.md"), "---\nname: implementer\nsubagent: true\nmainAgent: false\n---\nbody\n");
  writeFileSync(join(subDirBad, "plugin.json"), '{"name":"siltloop-agent-researcher"}\n');
  writeFileSync(join(subDirBad, "agents", "researcher.md"), "---\nname: researcher\nsubagent: true\n---\nbody\n");
  const subChecks = antigravityAdapter.checkContract(
    { homeDir: fakeHome, env: {} },
    [
      { id: "antigravity:user:subagent:implementer", kind: "subagent", name: "implementer", targetPath: subDirOk },
      { id: "antigravity:user:subagent:researcher", kind: "subagent", name: "researcher", targetPath: subDirBad },
    ],
  );
  assert.ok(subChecks.some((c) => c.subject.endsWith(":implementer") && c.severity === "PASS"));
  assert.ok(subChecks.some((c) => c.subject.endsWith(":researcher") && c.severity === "FAIL" && c.message.includes("mainAgent: false")));

  const wbChecks = workbuddyAdapter.checkContract(
    { homeDir: fakeHome, env: {} },
    [{ id: "workbuddy:project:skill:cross-review", kind: "skill", name: "cross-review", mode: "junction", targetPath: join(fakeProj, ".workbuddy", "skills", "cross-review") }],
  );
  assert.ok(wbChecks.some((c) => c.severity === "WARN" && c.message.includes("D-SK3")));
});

test("M1 adapter 動態探測（detect / probeTrace）：cli_flag > env > default_home > fallback_home", () => {
  const scratch = tmp("inst-adp-detect-");
  const fakeHome = join(scratch, "home");
  const envCfg = join(scratch, "env-cfg");
  const cliCfg = join(scratch, "cli-cfg");
  mkdirSync(fakeHome, { recursive: true });

  // 1. 全空時 installed=false，resolvedFrom=default_home_missing，probeTrace 有記錄
  const d0 = antigravityAdapter.detect({ homeDir: fakeHome, env: {} });
  assert.equal(d0.installed, false);
  assert.equal(d0.resolvedFrom, "default_home_missing");
  assert.ok(Array.isArray(d0.probeTrace) && d0.probeTrace.length >= 2);

  // 2. 僅有 ~/.gemini/antigravity 時 fallback_home 命中（installed=true）
  mkdirSync(join(fakeHome, ".gemini", "antigravity"), { recursive: true });
  const dFb = antigravityAdapter.detect({ homeDir: fakeHome, env: {} });
  assert.equal(dFb.installed, true);
  assert.ok(dFb.probeTrace.some((p) => p.source === "fallback_home" && p.exists === true));

  // 3. ~/.gemini/config 存在時 default_home 獲選
  mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
  const dDef = antigravityAdapter.detect({ homeDir: fakeHome, env: {} });
  assert.equal(dDef.installed, true);
  assert.equal(dDef.resolvedFrom, "default_home");
  assert.equal(dDef.configRoot, join(fakeHome, ".gemini", "config"));

  // 4. ANTIGRAVITY_CONFIG_ROOT 環境變數存在時優先於 default_home
  mkdirSync(envCfg, { recursive: true });
  const dEnv = antigravityAdapter.detect({ homeDir: fakeHome, env: { ANTIGRAVITY_CONFIG_ROOT: envCfg } });
  assert.equal(dEnv.installed, true);
  assert.equal(dEnv.resolvedFrom, "env");
  assert.equal(dEnv.configRoot, envCfg);
  assert.ok(dEnv.probeTrace.some((p) => p.source === "env" && p.selected === true));

  // 5. 顯式 --home（homeExplicit=true）優先於環境變數（S3）
  const dHomeExplicit = antigravityAdapter.detect({
    homeDir: fakeHome,
    homeExplicit: true,
    env: { GEMINI_CONFIG_DIR: envCfg },
  });
  assert.equal(dHomeExplicit.resolvedFrom, "cli_home");
  assert.equal(dHomeExplicit.configRoot, join(fakeHome, ".gemini", "config"));

  // 6. 環境變數指向不存在目錄且家目錄無 config 時，detect 與 plan 統一回落預設家目錄（S3）
  const emptyHome = join(scratch, "empty-home");
  mkdirSync(emptyHome, { recursive: true });
  const missingEnvDir = join(scratch, "no-such-env-dir");
  const dMissingEnv = antigravityAdapter.detect({
    homeDir: emptyHome,
    env: { GEMINI_CONFIG_DIR: missingEnvDir },
  });
  assert.equal(dMissingEnv.resolvedFrom, "default_home_missing");
  assert.equal(dMissingEnv.configRoot, join(emptyHome, ".gemini", "config"));
  const pMissingEnv = antigravityAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "user",
    only: ["memory-loop"],
    homeDir: emptyHome,
    env: { GEMINI_CONFIG_DIR: missingEnvDir },
  });
  assert.equal(pMissingEnv[0].targetPath, join(dMissingEnv.configRoot, "plugins", "memory-loop"));

  // 7. 顯式 --config-root（cli_flag）最高優先級
  mkdirSync(cliCfg, { recursive: true });
  const dCli = antigravityAdapter.detect({
    homeDir: fakeHome,
    homeExplicit: true,
    configRoot: cliCfg,
    env: { ANTIGRAVITY_CONFIG_ROOT: envCfg },
    projectRoot: scratch,
  });
  assert.equal(dCli.installed, true);
  assert.equal(dCli.resolvedFrom, "cli_flag");
  assert.equal(dCli.configRoot, cliCfg);
  assert.ok(dCli.probeTrace.some((p) => p.source === "project_skills"));
});

test("M3 zcodeAdapter detect & plan：skills 共享 .agents/skills、subagents 同步並保留本機 model/thoughtLevel、支援 storage.dir", () => {
  const scratch = tmp("inst-m3-zcode-plan-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  const customStorage = join(scratch, "custom-storage");
  mkdirSync(join(fakeHome, ".zcode", "cli"), { recursive: true });
  mkdirSync(fakeProj, { recursive: true });
  writeFileSync(
    join(fakeHome, ".zcode", "cli", "config.json"),
    JSON.stringify({ storage: { dir: customStorage } }, null, 2),
  );

  // 1. detect 讀取 storage.dir 決定 user agentsDir；補齊 resolvedConfigRoot / isLink / installState 與 ZCODE_STORAGE_DIR（S4）
  const det = zcodeAdapter.detect({ homeDir: fakeHome, env: {}, projectRoot: fakeProj });
  assert.equal(det.installed, true);
  assert.equal(det.installState, "installed");
  assert.equal(det.isLink, false);
  assert.equal(det.resolvedConfigRoot, realpathSync(join(fakeHome, ".zcode")));
  assert.equal(det.resolvedFrom, "default_home");
  assert.equal(det.agentsDir, join(customStorage, "agents"));
  assert.equal(det.skillsDir, join(fakeHome, ".agents", "skills"));
  assert.equal(det.projectSkillsDir, join(fakeProj, ".agents", "skills"));
  assert.equal(det.projectAgentsDir, join(fakeProj, ".zcode", "agents"));

  // S4：ZCODE_STORAGE_DIR 覆寫 config.json 的 storage.dir；不採信未實測的 ZCODE_HOME / ZCODE_CONFIG_DIR
  const envStorage = join(scratch, "env-storage");
  const bogusRoot = join(scratch, "bogus-root");
  mkdirSync(bogusRoot, { recursive: true });
  const detEnvStorage = zcodeAdapter.detect({
    homeDir: fakeHome,
    env: { ZCODE_STORAGE_DIR: envStorage, ZCODE_HOME: bogusRoot, ZCODE_CONFIG_DIR: bogusRoot },
    projectRoot: fakeProj,
  });
  assert.equal(detEnvStorage.configRoot, join(fakeHome, ".zcode"), "不得採信 ZCODE_HOME/ZCODE_CONFIG_DIR 覆寫 configRoot");
  assert.equal(detEnvStorage.agentsDir, join(envStorage, "agents"), "ZCODE_STORAGE_DIR 必須優先於 config.json storage.dir");
  assert.ok(detEnvStorage.probeTrace.some((p) => p.source === "env" && p.key === "ZCODE_STORAGE_DIR" && p.selected === true));

  // S4：~/.zcode 為 junction／符號連結時，回報 isLink=true 與 resolvedConfigRoot 真實落點
  const linkHome = join(scratch, "link-home");
  const realZcode = join(scratch, "real-zcode-dir");
  mkdirSync(linkHome, { recursive: true });
  mkdirSync(realZcode, { recursive: true });
  const linkZcode = join(linkHome, ".zcode");
  createDirLink(realZcode, linkZcode);
  try {
    const detLink = zcodeAdapter.detect({ homeDir: linkHome, env: {}, projectRoot: fakeProj });
    assert.equal(detLink.installed, true);
    assert.equal(detLink.installState, "installed");
    assert.equal(detLink.isLink, true);
    assert.equal(detLink.configRoot, linkZcode);
    assert.equal(detLink.resolvedConfigRoot, realpathSync(realZcode));
  } finally {
    removeLinkOnly(linkZcode);
  }

  // host-detect 辨識 ZCode.exe
  const zcHost = detectRunningHost("zcode", {
    listProcesses: () => ({ ok: true, names: ["ZCode.exe"], method: "mock" }),
  });
  assert.equal(zcHost.running, true);
  assert.deepEqual(zcHost.matchedProcesses, ["ZCode.exe"]);

  // 2. plan（project scope）：3 plugins（.zcode/plugins/* + .zcode/config.json plugins.dirs）+ 2 skills（.agents/skills，預設 junction）+ 4 subagents（.zcode/agents/*.md，file copy）
  const projActions = zcodeAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "project",
    mode: "auto",
    homeDir: fakeHome,
    projectRoot: fakeProj,
  });
  assert.equal(projActions.length, 9);
  const plugins = projActions.filter((a) => a.kind === "plugin");
  const skills = projActions.filter((a) => a.kind === "skill");
  const subagents = projActions.filter((a) => a.kind === "subagent");
  assert.equal(plugins.length, 3);
  assert.equal(skills.length, 2);
  assert.equal(subagents.length, 4);
  for (const pl of plugins) {
    assert.equal(pl.mode, "copy");
    assert.equal(pl.targetPath, join(fakeProj, ".zcode", "plugins", pl.name));
    assert.ok(pl.files[".zcode-plugin/plugin.json"], `${pl.name} 缺少 .zcode-plugin/plugin.json`);
    assert.ok(pl.files["hooks/hooks.json"], `${pl.name} 缺少 hooks/hooks.json`);
    assert.equal(pl.configPatches.length, 1);
    assert.deepEqual(pl.configPatches[0], {
      type: "json-array-add",
      filePath: join(fakeProj, ".zcode", "config.json"),
      keyPath: "plugins.dirs",
      value: pl.targetPath,
    });
  }
  const mlProj = plugins.find((p) => p.name === "memory-loop");
  assert.doesNotMatch(mlProj.files["commands/memory-add.md"], /installed_plugins\.json/, "接管態命令不可依賴 installed_plugins.json");
  assert.doesNotMatch(mlProj.files["commands/memory-loop.md"], /installed_plugins\.json/, "接管態命令不可依賴 installed_plugins.json");
  const sfProj = plugins.find((p) => p.name === "skill-forge");
  assert.doesNotMatch(sfProj.files["commands/skill-audit.md"], /installed_plugins\.json/, "接管態命令不可依賴 installed_plugins.json");

  // 2b. plan（user scope）：3 plugins 指向 ~/.zcode/plugins/* 並登記於 ~/.zcode/cli/config.json plugins.dirs
  const userPlugins = zcodeAdapter
    .plan({
      repoRoot: REPO_ROOT,
      scope: "user",
      only: ["memory-loop", "project-guardrails", "skill-forge"],
      homeDir: fakeHome,
      projectRoot: fakeProj,
    })
    .filter((a) => a.kind === "plugin");
  assert.equal(userPlugins.length, 3);
  for (const pl of userPlugins) {
    assert.equal(pl.targetPath, join(fakeHome, ".zcode", "plugins", pl.name));
    assert.equal(pl.configPatches[0].filePath, join(fakeHome, ".zcode", "cli", "config.json"));
    assert.equal(pl.configPatches[0].keyPath, "plugins.dirs");
    assert.equal(pl.configPatches[0].value, pl.targetPath);
  }
  for (const sk of skills) {
    assert.equal(sk.mode, "junction");
    assert.equal(sk.targetPath, join(fakeProj, ".agents", "skills", sk.name));
  }
  for (const sub of subagents) {
    assert.equal(sub.mode, "copy");
    assert.equal(sub.targetType, "file");
    assert.equal(sub.targetPath, join(fakeProj, ".zcode", "agents", `${sub.name}.md`));
    assert.ok(sub.portableSha256);
  }

  // 3. 目標已有 subagent 且帶本機 model / thoughtLevel → plan 渲染結果必須保留兩欄
  mkdirSync(join(fakeProj, ".zcode", "agents"), { recursive: true });
  writeFileSync(
    join(fakeProj, ".zcode", "agents", "implementer.md"),
    '---\nname: "implementer"\ndescription: "old"\nmodel: "glm-4.7"\nthoughtLevel: high\n---\nold body\n',
  );
  const replanned = zcodeAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "project",
    only: ["implementer"],
    homeDir: fakeHome,
    projectRoot: fakeProj,
  });
  assert.equal(replanned.length, 1);
  assert.match(replanned[0].content, /model: "glm-4\.7"/);
  assert.match(replanned[0].content, /thoughtLevel: high/);
  assert.doesNotMatch(replanned[0].content, /old body/);
});

test("M3 zcodeAdapter metadataBudget 檢查：健康 PASS、缺 appDir WARN、內建技能計入、自檢帶出、>=85% 警戒 WARN、超限 WARN、字串/非正數 FAIL、壞 JSON FAIL、cliDir 同根（S2/S5）", () => {
  const scratch = tmp("inst-m3-zcode-budget-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  const fakeAppDir = join(scratch, "app");
  const cliDir = join(fakeHome, ".zcode", "cli");
  const cfgPath = join(cliDir, "config.json");
  mkdirSync(cliDir, { recursive: true });
  mkdirSync(fakeAppDir, { recursive: true });
  mkdirSync(join(fakeProj, ".git"), { recursive: true });
  mkdirSync(join(fakeProj, ".agents", "skills", "demo-skill"), { recursive: true });
  writeFileSync(
    join(fakeProj, ".agents", "skills", "demo-skill", "SKILL.md"),
    "---\nname: demo-skill\ndescription: A concise demo skill for budget testing.\n---\nbody\n",
  );

  // 1. 預設正數預算（20000）且提供 appDir → PASS
  writeFileSync(cfgPath, JSON.stringify({ skills: { metadataBudget: 20000 } }));
  const rOk = checkZcodeMetadataBudget({
    configJsonPath: cfgPath,
    homeDir: fakeHome,
    projectRoot: fakeProj,
    appDir: fakeAppDir,
    env: {},
  });
  assert.ok(rOk.checks.some((c) => c.subject === "zcode:metadataBudget" && c.severity === "PASS"));

  // 1b（S2）：找不到應用目錄時不可給 PASS，必回 WARN 並明確提示內建技能未計入
  const rNoApp = checkZcodeMetadataBudget({
    configJsonPath: cfgPath,
    homeDir: fakeHome,
    projectRoot: fakeProj,
    env: {},
  });
  assert.ok(
    rNoApp.checks.some(
      (c) => c.subject === "zcode:metadataBudget" && c.severity === "WARN" && c.message.includes("內建技能未計入"),
    ),
  );

  // 1c（S2）：應用自帶技能必計入總量；內建技能推高至超限時改報 WARN（含內建條數與啟動日誌自檢）
  const builtinSkillDir = join(fakeAppDir, "resources", "glm", "packages", "bundled-skills", "skills", "heavy-builtin");
  mkdirSync(builtinSkillDir, { recursive: true });
  writeFileSync(
    join(builtinSkillDir, "SKILL.md"),
    `---\nname: heavy-builtin\ndescription: ${"B".repeat(240)}\n---\nbody\n`,
  );
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  mkdirSync(join(cliDir, "log"), { recursive: true });
  writeFileSync(
    join(cliDir, "log", `zcode-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.jsonl`),
    `${JSON.stringify({ event: "bootstrap.app.startup.plugins.completed", context: { skillRootCount: 2 } })}\n`,
  );
  writeFileSync(cfgPath, JSON.stringify({ skills: { metadataBudget: 500 } }));
  const rBuiltin = checkZcodeMetadataBudget({
    configJsonPath: cfgPath,
    homeDir: fakeHome,
    projectRoot: fakeProj,
    appDir: fakeAppDir,
    env: {},
  });
  const builtinCheck = rBuiltin.checks.find((c) => c.subject === "zcode:metadataBudget");
  assert.equal(builtinCheck.severity, "WARN");
  assert.match(builtinCheck.message, /內建 1 條/);
  assert.match(builtinCheck.message, /宿主記錄 2 個帶 skill 外掛根/);

  // 2. 寫成字串 "20000" → FAIL（ZCode 用戶級設定校驗會失敗並回落 hooks/MCP）
  writeFileSync(cfgPath, JSON.stringify({ skills: { metadataBudget: "20000" } }));
  const rStr = checkZcodeMetadataBudget({ configJsonPath: cfgPath, homeDir: fakeHome, projectRoot: fakeProj, appDir: fakeAppDir, env: {} });
  assert.ok(rStr.checks.some((c) => c.subject === "zcode:metadataBudget" && c.severity === "FAIL" && c.message.includes("不可為字串")));

  // 3. 寫成 <= 0 → FAIL
  writeFileSync(cfgPath, JSON.stringify({ skills: { metadataBudget: 0 } }));
  const rZero = checkZcodeMetadataBudget({ configJsonPath: cfgPath, homeDir: fakeHome, projectRoot: fakeProj, appDir: fakeAppDir, env: {} });
  assert.ok(rZero.checks.some((c) => c.subject === "zcode:metadataBudget" && c.severity === "FAIL"));

  // 4. 超出上限（設極小預算 50）→ WARN（超限），且訊息引用實際 configJsonPath
  writeFileSync(cfgPath, JSON.stringify({ skills: { metadataBudget: 50 } }));
  const rOver = checkZcodeMetadataBudget({ configJsonPath: cfgPath, homeDir: fakeHome, projectRoot: fakeProj, appDir: fakeAppDir, env: {} });
  const overCheck = rOver.checks.find((c) => c.subject === "zcode:metadataBudget");
  assert.equal(overCheck.severity, "WARN");
  assert.match(overCheck.message, /已超出/);
  assert.ok(overCheck.message.includes(cfgPath));

  // 5. 接近上限（85%–100%）→ WARN（警戒線）
  const totalMatch = /估算用量 (\d+)/.exec(overCheck.message);
  const actualTotal = Number(totalMatch[1]);
  writeFileSync(cfgPath, JSON.stringify({ skills: { metadataBudget: Math.ceil(actualTotal / 0.9) } }));
  const rWarn = checkZcodeMetadataBudget({ configJsonPath: cfgPath, homeDir: fakeHome, projectRoot: fakeProj, appDir: fakeAppDir, env: {} });
  assert.ok(rWarn.checks.some((c) => c.subject === "zcode:metadataBudget" && c.severity === "WARN" && c.message.includes("85%")));

  // 6. 壞 JSON → FAIL
  writeFileSync(cfgPath, "{ broken");
  const rBad = checkZcodeMetadataBudget({ configJsonPath: cfgPath, homeDir: fakeHome, projectRoot: fakeProj, appDir: fakeAppDir, env: {} });
  assert.ok(rBad.checks.some((c) => c.subject === cfgPath && c.severity === "FAIL"));

  // 7（S5）：指定獨立 cliDir（如 --config-root）時，清單收集必讀該 cliDir 的註冊表而非 homeDir/.zcode/cli
  const customRoot = join(scratch, "custom-zcode");
  const customCli = join(customRoot, "cli");
  const customPlug = join(scratch, "custom-plug");
  mkdirSync(join(customCli, "plugins"), { recursive: true });
  mkdirSync(join(customPlug, "skills", "custom-p-skill"), { recursive: true });
  writeFileSync(
    join(customPlug, "skills", "custom-p-skill", "SKILL.md"),
    `---\nname: custom-p-skill\ndescription: ${"P".repeat(200)}\n---\nbody\n`,
  );
  writeFileSync(
    join(customCli, "plugins", "installed_plugins.json"),
    JSON.stringify({ plugins: [{ id: "custom-p@local", name: "custom-p", version: "1.0.0", installPath: customPlug }] }),
  );
  const customCfg = join(customCli, "config.json");
  writeFileSync(customCfg, JSON.stringify({ skills: { metadataBudget: 20000 } }));
  const emptyApp = join(scratch, "empty-app");
  mkdirSync(emptyApp, { recursive: true });
  const rCustom = checkZcodeMetadataBudget({
    configJsonPath: customCfg,
    homeDir: fakeHome,
    projectRoot: fakeProj,
    cliDir: customCli,
    appDir: emptyApp,
    env: {},
  });
  const customCheck = rCustom.checks.find((c) => c.subject === "zcode:metadataBudget");
  assert.equal(customCheck.severity, "PASS");
  assert.match(customCheck.message, /可確定 2 條/, "應計入 project 的 demo-skill 與 customCli 註冊表的 custom-p-skill");
});

test("M3 zcodeAdapter GUI marketplace 對帳（不碰 cache）：缺註冊表、缺插件、停用、路徑缺失、版本落差、同版內容差異（S3）、逐位元組全一致", () => {
  const scratch = tmp("inst-m3-zcode-mkt-");
  const cliDir = join(scratch, "cli");
  const pluginsDir = join(cliDir, "plugins");
  const cacheDir = join(pluginsDir, "cache");
  mkdirSync(cacheDir, { recursive: true });
  const sentinel = join(cacheDir, "sentinel.txt");
  writeFileSync(sentinel, "do-not-touch-cache\n");
  const cacheBefore = hashDirectory(cacheDir);

  // 1. 尚無 installed_plugins.json → WARN
  const rMissing = reconcileZcodeMarketplace({ cliDir, config: {}, repoRoot: REPO_ROOT });
  assert.ok(rMissing.some((c) => c.subject === "zcode:marketplace" && c.severity === "WARN"));

  // 2. 混合狀態：memory-loop 逐位元組一致 PASS、project-guardrails 停用 WARN、skill-forge 版本落差 WARN
  const instMl = join(scratch, "installed", "memory-loop");
  const instPg = join(scratch, "installed", "project-guardrails");
  const instSf = join(scratch, "installed", "skill-forge");
  cpSync(join(REPO_ROOT, "plugins", "memory-loop"), instMl, { recursive: true });
  cpSync(join(REPO_ROOT, "plugins", "project-guardrails"), instPg, { recursive: true });
  cpSync(join(REPO_ROOT, "plugins", "skill-forge"), instSf, { recursive: true });

  const regPath = join(pluginsDir, "installed_plugins.json");
  writeFileSync(
    regPath,
    JSON.stringify({
      plugins: [
        { id: "memory-loop@local", name: "memory-loop", version: "1.2.0", installPath: instMl },
        { id: "project-guardrails@local", name: "project-guardrails", version: "1.1.15", installPath: instPg },
        { id: "skill-forge@local", name: "skill-forge", version: "0.0.1", installPath: instSf },
      ],
    }),
  );
  const rMixed = reconcileZcodeMarketplace({
    cliDir,
    config: { plugins: { enabledPlugins: { "project-guardrails@local": false } } },
    repoRoot: REPO_ROOT,
  });
  assert.ok(
    rMixed.some((c) => c.subject === "zcode:marketplace:memory-loop" && c.severity === "PASS" && c.message.includes("逐位元組相同")),
  );
  assert.ok(rMixed.some((c) => c.subject === "zcode:marketplace:project-guardrails" && c.severity === "WARN" && c.message.includes("停用")));
  assert.ok(rMixed.some((c) => c.subject === "zcode:marketplace:skill-forge" && c.severity === "WARN" && c.message.includes("版本落差")));

  // 2b（S3）：版本字串相同但內容不同（或空目錄）→ 不可報 PASS，必報 WARN 並說明差幾檔
  const instMlDrift = join(scratch, "installed-drift", "memory-loop");
  cpSync(join(REPO_ROOT, "plugins", "memory-loop"), instMlDrift, { recursive: true });
  writeFileSync(join(instMlDrift, "hooks", "lib", "io.mjs"), "// drifted content\n");
  const instPgEol = join(scratch, "installed-drift", "project-guardrails");
  cpSync(join(REPO_ROOT, "plugins", "project-guardrails"), instPgEol, { recursive: true });
  const pgJsonPath = join(instPgEol, ".zcode-plugin", "plugin.json");
  const pgOrig = readFileSync(pgJsonPath, "utf-8");
  writeFileSync(pgJsonPath, pgOrig.includes("\r\n") ? pgOrig.replace(/\r\n/g, "\n") : pgOrig.replace(/\n/g, "\r\n"));
  const instSfEmpty = join(scratch, "installed-drift", "skill-forge");
  mkdirSync(instSfEmpty, { recursive: true });

  writeFileSync(
    regPath,
    JSON.stringify({
      plugins: [
        { id: "memory-loop@local", name: "memory-loop", version: "1.2.0", installPath: instMlDrift },
        { id: "project-guardrails@local", name: "project-guardrails", version: "1.1.15", installPath: instPgEol },
        { id: "skill-forge@local", name: "skill-forge", version: "1.2.3", installPath: instSfEmpty },
      ],
    }),
  );
  const rDrift = reconcileZcodeMarketplace({ cliDir, config: {}, repoRoot: REPO_ROOT });
  assert.ok(
    rDrift.some((c) => c.subject === "zcode:marketplace:memory-loop" && c.severity === "WARN" && c.message.includes("內容不同 1")),
  );
  assert.ok(
    rDrift.some((c) => c.subject === "zcode:marketplace:project-guardrails" && c.severity === "WARN" && c.message.includes("僅換行不同 1")),
  );
  assert.ok(
    rDrift.some((c) => c.subject === "zcode:marketplace:skill-forge" && c.severity === "WARN" && c.message.includes("快取缺少")),
  );

  // 3. 登記路徑不存在 → WARN
  writeFileSync(
    regPath,
    JSON.stringify({
      plugins: [{ id: "memory-loop@local", name: "memory-loop", version: "1.2.0", installPath: join(scratch, "gone") }],
    }),
  );
  const rGone = reconcileZcodeMarketplace({ cliDir, config: {}, repoRoot: REPO_ROOT });
  assert.ok(rGone.some((c) => c.subject === "zcode:marketplace:memory-loop" && c.severity === "WARN" && c.message.includes("路徑不存在")));
  assert.ok(rGone.some((c) => c.subject === "zcode:marketplace:skill-forge" && c.severity === "WARN" && c.message.includes("未在")));

  // 4. 全程絕對未碰 plugins/cache/
  assert.equal(hashDirectory(cacheDir), cacheBefore, "GUI marketplace 對帳絕不可修改 plugins/cache/");
});

test("N8 zcodeAdapter 三插件接管態對帳（reconcileZcodePlugins）：未接管 WARN、接管全綠 PASS、缺 plugins.dirs FAIL、停用 WARN、舊市場並存 WARN", () => {
  const scratch = tmp("inst-n8-zcode-takeover-");
  const cliDir = join(scratch, "cli");
  const cacheDir = join(cliDir, "plugins", "cache");
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(join(cacheDir, "sentinel.txt"), "immutable\n");
  const cacheBefore = hashDirectory(cacheDir);

  // 1. 未接管且無舊市場 → 3 個 WARN（提示 siltloop install）
  const rEmpty = reconcileZcodePlugins({ cliDir, config: {}, entries: [] });
  for (const p of ["memory-loop", "project-guardrails", "skill-forge"]) {
    assert.ok(
      rEmpty.some((c) => c.subject === `zcode:plugin:${p}` && c.severity === "WARN" && c.message.includes("尚未由 siltloop 接管")),
    );
  }

  // 2. 建立三個接管安裝目錄
  const instDirs = {};
  const entries = [];
  for (const p of ["memory-loop", "project-guardrails", "skill-forge"]) {
    const dir = join(scratch, "plugins", p);
    cpSync(join(REPO_ROOT, "plugins", p), dir, { recursive: true });
    instDirs[p] = dir;
    entries.push({ id: `zcode:user:plugin:${p}`, harness: "zcode", scope: "user", kind: "plugin", name: p, targetPath: dir });
  }

  // 3. 全部登記於 plugins.dirs 且無舊市場衝突 → 3 個 PASS
  const rPass = reconcileZcodePlugins({
    cliDir,
    config: { plugins: { dirs: Object.values(instDirs) } },
    entries,
  });
  for (const p of ["memory-loop", "project-guardrails", "skill-forge"]) {
    assert.ok(
      rPass.some((c) => c.subject === `zcode:plugin:${p}` && c.severity === "PASS" && c.message.includes("接管態一致")),
      `${p} 應回報接管態一致 PASS`,
    );
  }

  // 4. memory-loop 缺少 plugins.dirs 登記 → FAIL；project-guardrails 被停用 → WARN；skill-forge 與舊市場並存 → WARN
  writeFileSync(
    join(cliDir, "plugins", "installed_plugins.json"),
    JSON.stringify({
      plugins: [{ id: "skill-forge@zcode-plugin", name: "skill-forge", version: "1.2.2", installPath: join(scratch, "old-sf") }],
    }),
  );
  const rMixed = reconcileZcodePlugins({
    cliDir,
    config: {
      plugins: {
        dirs: [instDirs["project-guardrails"], instDirs["skill-forge"]],
        enabledPlugins: { "project-guardrails@inline": false },
      },
    },
    entries,
  });
  assert.ok(
    rMixed.some((c) => c.subject === "zcode:plugin:memory-loop" && c.severity === "FAIL" && c.message.includes("plugins.dirs")),
  );
  assert.ok(
    rMixed.some((c) => c.subject === "zcode:plugin:project-guardrails" && c.severity === "WARN" && c.message.includes("停用")),
  );
  assert.ok(
    rMixed.some((c) => c.subject === "zcode:plugin:skill-forge" && c.severity === "WARN" && c.message.includes("同名舊版")),
  );

  // 5. 全程不動 plugins/cache/
  assert.equal(hashDirectory(cacheDir), cacheBefore);
});

test("N8 S1/S2/S5/G1/G4 回歸：命令定位式安全跳脫與 fail-fast、project scope 過濾與損毀偵測、多筆市場列與合併 enabledPlugins", () => {
  // S1：含 $、`、"、'、$& 的路徑安全單引號跳脫，不觸發 Bash 雙引號展開；未命中時 fail-fast 拋錯
  const trickyPath = join(tmpdir(), "dir with $HOME `id` \"dq\" 'sq' $&", "memory-loop");
  const sampleMd =
    'ML=$(node -e "const p=require(require(\'os\').homedir()+\'/.zcode/cli/plugins/installed_plugins.json\').plugins.find(x=>x.name===\'memory-loop\');if(!p)process.exit(1);process.stdout.write(p.installPath)")/hooks/lib/project.mjs\n';
  const rewritten = rewriteZcodeCommandLocators(sampleMd, trickyPath, {
    pluginName: "memory-loop",
    rel: "commands/memory-add.md",
  });
  assert.doesNotMatch(rewritten, /installed_plugins\.json/);
  assert.match(rewritten, /^ML=\$\(node -e '/, "外層必須為單引號以避免 Bash 雙引號內展開 $ 與反引號");
  assert.ok(rewritten.includes("$HOME"), "保留字面 $HOME");
  assert.ok(rewritten.includes("$&"), "JS replace 不可誤將 $& 展開為匹配原字串");
  assert.ok(rewritten.includes("'\\''"), "單引號必須轉義為 '\\''");

  // S1 fail-fast：若上游命令格式變動導致正則未命中、仍殘留 installed_plugins.json → 立即拋錯
  assert.throws(
    () =>
      rewriteZcodeCommandLocators("custom installed_plugins.json lookup\n", trickyPath, {
        pluginName: "memory-loop",
        rel: "commands/memory-add.md",
      }),
    /殘留 installed_plugins\.json/,
  );

  // S2 + S5 + G1 + G4：project scope 對帳、跨專案隔離、projectRoot=null、損毀 JSON、多 scope 並存、多筆市場列
  const scratch = tmp("inst-n8-s2s5-");
  const cliDir = join(scratch, "cli");
  const projA = join(scratch, "proj-a");
  const projB = join(scratch, "proj-b");
  mkdirSync(join(cliDir, "plugins"), { recursive: true });
  mkdirSync(join(projA, ".zcode"), { recursive: true });
  mkdirSync(join(projB, ".zcode"), { recursive: true });

  const makePlug = (baseDir, name) => {
    const dir = join(baseDir, ".zcode", "plugins", name);
    cpSync(join(REPO_ROOT, "plugins", name), dir, { recursive: true });
    return dir;
  };
  const mlUserDir = join(scratch, "user-plugins", "memory-loop");
  cpSync(join(REPO_ROOT, "plugins", "memory-loop"), mlUserDir, { recursive: true });
  const mlProjADir = makePlug(projA, "memory-loop");
  const pgProjADir = makePlug(projA, "project-guardrails");
  const sfProjADir = makePlug(projA, "skill-forge");
  const mlProjBDir = makePlug(projB, "memory-loop");

  const projACfg = join(projA, ".zcode", "config.json");
  const projBCfg = join(projB, ".zcode", "config.json");
  writeFileSync(
    projACfg,
    JSON.stringify({
      plugins: {
        dirs: [mlProjADir, pgProjADir, sfProjADir],
        enabledPlugins: { "skill-forge@old-mkt": false },
      },
    }),
  );
  writeFileSync(projBCfg, JSON.stringify({ plugins: { dirs: [mlProjBDir] } }));

  const projEntries = [
    {
      id: "zcode:project:plugin:memory-loop",
      harness: "zcode",
      scope: "project",
      kind: "plugin",
      name: "memory-loop",
      targetPath: mlProjADir,
      configPatches: [{ type: "json-array-add", filePath: projACfg, keyPath: "plugins.dirs", value: mlProjADir }],
    },
    {
      id: "zcode:project:plugin:project-guardrails",
      harness: "zcode",
      scope: "project",
      kind: "plugin",
      name: "project-guardrails",
      targetPath: pgProjADir,
      configPatches: [{ type: "json-array-add", filePath: projACfg, keyPath: "plugins.dirs", value: pgProjADir }],
    },
    {
      id: "zcode:project:plugin:skill-forge",
      harness: "zcode",
      scope: "project",
      kind: "plugin",
      name: "skill-forge",
      targetPath: sfProjADir,
      configPatches: [{ type: "json-array-add", filePath: projACfg, keyPath: "plugins.dirs", value: sfProjADir }],
    },
    // 其他專案的 project entry：在檢查 projA 時必須被過濾，不可誤報
    {
      id: "zcode:project:plugin:memory-loop#projB",
      harness: "zcode",
      scope: "project",
      kind: "plugin",
      name: "memory-loop",
      targetPath: mlProjBDir,
      configPatches: [{ type: "json-array-add", filePath: projBCfg, keyPath: "plugins.dirs", value: mlProjBDir }],
    },
  ];

  // S5：installed_plugins.json 含同名多筆（首筆停用、次筆啟用）→ 不可漏報次筆衝突；
  // skill-forge 舊市場在 projA 的 enabledPlugins 被停用 → projA 應 PASS
  writeFileSync(
    join(cliDir, "plugins", "installed_plugins.json"),
    JSON.stringify({
      plugins: [
        { id: "project-guardrails@disabled-old", name: "project-guardrails", version: "1.0.0", installPath: join(scratch, "old1") },
        { id: "project-guardrails@active-old", name: "project-guardrails", version: "1.1.0", installPath: join(scratch, "old2") },
        { id: "skill-forge@old-mkt", name: "skill-forge", version: "1.2.0", installPath: join(scratch, "old3") },
      ],
    }),
  );

  const rProjA = reconcileZcodePlugins({
    cliDir,
    config: { plugins: { enabledPlugins: { "project-guardrails@disabled-old": false } } },
    projectRoot: projA,
    entries: projEntries,
  });
  assert.equal(rProjA.filter((c) => c.subject.startsWith("zcode:plugin:memory-loop")).length, 1, "S2：應過濾 projB 的 entry");
  assert.ok(rProjA.some((c) => c.subject === "zcode:plugin:memory-loop" && c.severity === "PASS"));
  assert.ok(
    rProjA.some(
      (c) =>
        c.subject === "zcode:plugin:project-guardrails" &&
        c.severity === "WARN" &&
        c.message.includes("project-guardrails@active-old"),
    ),
    "S5：首筆停用、次筆啟用時仍須檢出並存衝突",
  );
  assert.ok(
    rProjA.some((c) => c.subject === "zcode:plugin:skill-forge" && c.severity === "PASS"),
    "S5：project scope 合併 projectEnabledPlugins 後，已停用的舊市場版不得誤報衝突",
  );

  // S2：projectRoot=null 時仍依 entry.configPatches.filePath 讀取對應專案設定檔，不誤落回 user config.json
  const rNoProjRoot = reconcileZcodePlugins({
    cliDir,
    config: {},
    projectRoot: null,
    entries: [projEntries[0]],
  });
  assert.ok(
    rNoProjRoot.some((c) => c.subject === "zcode:plugin:memory-loop" && c.severity === "PASS"),
    "S2：projectRoot=null 時應依 configPatches.filePath 正確對帳",
  );

  // G1：user + project 多 scope 並存時，subject 應分別帶 :user 與 :project
  const rMultiScope = reconcileZcodePlugins({
    cliDir,
    config: { plugins: { dirs: [mlUserDir] } },
    projectRoot: projA,
    entries: [
      { id: "zcode:user:plugin:memory-loop", harness: "zcode", scope: "user", kind: "plugin", name: "memory-loop", targetPath: mlUserDir },
      projEntries[0],
    ],
  });
  assert.ok(rMultiScope.some((c) => c.subject === "zcode:plugin:memory-loop:user" && c.severity === "PASS"));
  assert.ok(rMultiScope.some((c) => c.subject === "zcode:plugin:memory-loop:project" && c.severity === "PASS"));

  // G4：project scope 缺 plugins.dirs 時，修復提示必須帶 --scope project
  writeFileSync(projACfg, JSON.stringify({ plugins: { dirs: [] } }));
  const rMissingDir = reconcileZcodePlugins({
    cliDir,
    config: {},
    projectRoot: projA,
    entries: [projEntries[0]],
  });
  assert.ok(
    rMissingDir.some(
      (c) =>
        c.subject === "zcode:plugin:memory-loop" &&
        c.severity === "FAIL" &&
        c.message.includes("--scope project"),
    ),
  );

  // S2：專案級 .zcode/config.json JSON 損毀 → 直接回報 FAIL 指出 JSON 損毀，不可誤報未登記
  writeFileSync(projACfg, "{ broken json");
  const rCorrupt = reconcileZcodePlugins({
    cliDir,
    config: {},
    projectRoot: projA,
    entries: [projEntries[0]],
  });
  assert.ok(
    rCorrupt.some(
      (c) =>
        c.subject === "zcode:plugin:memory-loop" &&
        c.severity === "FAIL" &&
        c.message.includes("JSON 損毀") &&
        c.message.includes(projACfg),
    ),
  );
});

test("M4 minimaxAdapter.plan：全組件（3 插件＋2 技能＋4 子代理）Local Plugin V1 契約驗證", () => {
  const scratch = tmp("inst-m4-mm-plan-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  mkdirSync(join(fakeHome, ".minimax"), { recursive: true });
  mkdirSync(fakeProj, { recursive: true });

  const actions = minimaxAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "user",
    mode: "auto",
    homeDir: fakeHome,
    projectRoot: fakeProj,
  });
  assert.equal(actions.length, 9);

  // 1. memory-loop
  const ml = actions.find((a) => a.name === "memory-loop");
  assert.ok(ml);
  assert.equal(ml.kind, "plugin");
  assert.equal(ml.mode, "copy");
  assert.equal(ml.targetPath, join(fakeHome, ".minimax", "plugins", "memory-loop"));
  const mlManifest = JSON.parse(ml.files[".minimax-plugin/plugin.json"]);
  assert.equal(mlManifest.schemaVersion, 1);
  assert.equal(mlManifest.name, "memory-loop");
  assert.equal(mlManifest.icon, "icon.png");
  assert.equal(mlManifest.category, "Code");
  assert.deepEqual(mlManifest.hooks, ["hooks/hooks.json"]);
  assert.deepEqual(mlManifest.skills, ["skills/memory-add/SKILL.md", "skills/memory-loop/SKILL.md"]);
  assert.ok(Buffer.isBuffer(ml.files["icon.png"]) && ml.files["icon.png"][0] === 0x89 && ml.files["icon.png"][1] === 0x50);
  assert.ok(ml.files["shims/minimax-hook.mjs"]);
  assert.doesNotMatch(ml.files["skills/memory-add/SKILL.md"], /installed_plugins\.json/);
  assert.doesNotMatch(ml.files["skills/memory-add/SKILL.md"], /\$ARGUMENTS/);
  const mlHooks = JSON.parse(ml.files["hooks/hooks.json"]);
  const mlSs = mlHooks.hooks.SessionStart[0].hooks[0];
  assert.equal(mlSs.type, "command");
  assert.match(mlSs.command, /minimax-hook\.mjs" recall-memory/);
  assert.match(mlSs.commandWindows, /minimax-hook\.mjs" recall-memory/);
  assert.ok(Number.isInteger(mlSs.timeout) && mlSs.timeout >= 1 && mlSs.timeout <= 10);

  // 2. project-guardrails
  const pg = actions.find((a) => a.name === "project-guardrails");
  assert.ok(pg);
  assert.equal(pg.kind, "plugin");
  const pgHooks = JSON.parse(pg.files["hooks/hooks.json"]);
  assert.equal(pgHooks.hooks.SessionStart[0].hooks.length, 2);
  assert.equal(pgHooks.hooks.PreToolUse[0].matcher, undefined, "PreToolUse 應省略 matcher 以攔截所有工具");
  assert.match(pgHooks.hooks.PreToolUse[0].hooks[0].command, /pretooluse-guard/);
  assert.match(pg.files["skills/guardrails/SKILL.md"], /minimax-hook\.mjs/);

  // 3. skill-forge（D-SK1 渲染態無 .zcode/skills 或 .zcode/commands 殘留）
  const sf = actions.find((a) => a.name === "skill-forge");
  assert.ok(sf);
  assert.equal(sf.kind, "plugin");
  const sfHooks = JSON.parse(sf.files["hooks/hooks.json"]);
  assert.equal(sfHooks.hooks.SessionStart[0].matcher, "compact|clear");
  assert.equal(sfHooks.hooks.Stop[0].matcher, undefined, "Stop 應省略 matcher");
  assert.equal(sfHooks.hooks.Stop[0].hooks[0].timeout, 8);
  for (const [rel, content] of Object.entries(sf.files)) {
    if (rel.startsWith("scripts/") || rel === "icon.png") continue;
    const text = Buffer.isBuffer(content) ? content.toString("utf-8") : String(content);
    const checkText = rel.endsWith(".mjs")
      ? text
          .split(/\r?\n/)
          .filter((l) => !/^\s*(?:\/\/|\*)/.test(l))
          .join("\n")
      : text;
    assert.doesNotMatch(checkText, /\.zcode[\\/](?:skills|commands)/, `skill-forge 渲染檔 ${rel} 不得殘留 .zcode/skills 或 .zcode/commands`);
  }

  // 4. 2 standalone skills（共享 ~/.agents/skills 或 .agents/skills，預設 junction）
  for (const sk of ["cross-review", "doc-protocol"]) {
    const act = actions.find((a) => a.name === sk);
    assert.ok(act);
    assert.equal(act.kind, "skill");
    assert.equal(act.mode, "junction");
    assert.equal(act.targetPath, join(fakeHome, ".agents", "skills", sk));
  }

  // 5. 4 subagents（Local Plugin V1 Agent-only package + 小寫原生工具名）
  for (const sub of ["implementer", "researcher", "spec-reviewer", "standards-reviewer"]) {
    const act = actions.find((a) => a.name === sub);
    assert.ok(act, `缺少子代理 ${sub}`);
    assert.equal(act.kind, "subagent");
    assert.equal(act.mode, "copy");
    const m = JSON.parse(act.files[".minimax-plugin/plugin.json"]);
    assert.equal(m.schemaVersion, 1);
    assert.deepEqual(m.agents, [`agents/${sub}.md`]);
    assert.ok(`${m.name}:${sub}`.length <= 64);
    const agentMd = act.files[`agents/${sub}.md`];
    assert.ok(agentMd);
    assert.match(agentMd, new RegExp(`^name: ${sub}$`, "m"));
    assert.match(agentMd, /^\s+-\s+read$/m);
    assert.match(agentMd, /^\s+-\s+bash$/m);
    assert.match(agentMd, /^x-mavis:\n  displayName: /m);
    assert.doesNotMatch(agentMd, /^\s+-\s+(?:Read|Edit|Write|Bash|Skill|WebFetch|WebSearch|task|Task)$/m);
    assert.ok(act.degraded.length > 0);
  }
  const resAct = actions.find((a) => a.name === "researcher");
  assert.ok(resAct.degraded.some((d) => d.includes("tools:WebSearch dropped")));

  // 6. project scope 落點（.minimax/plugins/ + .agents/skills/）
  const projActions = minimaxAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "project",
    only: ["memory-loop", "cross-review"],
    homeDir: fakeHome,
    projectRoot: fakeProj,
  });
  const projMl = projActions.find((a) => a.name === "memory-loop");
  assert.equal(projMl.targetPath, join(fakeProj, ".minimax", "plugins", "memory-loop"));
  assert.match(projMl.files["skills/memory-add/SKILL.md"], /\.minimax/);
  assert.doesNotMatch(projMl.files["skills/memory-add/SKILL.md"], /homedir\(\)/);
  assert.equal(projActions.find((a) => a.name === "cross-review").targetPath, join(fakeProj, ".agents", "skills", "cross-review"));
});

test("M4 minimax-hook shim：工具名正規化、輸出校驗與非零失敗／缺失／逾時 fail-open", () => {
  assert.equal(mapMinimaxToolToZcode("bash"), "Bash");
  assert.equal(mapMinimaxToolToZcode("write"), "Write");
  assert.equal(mapMinimaxToolToZcode("edit"), "Edit");
  assert.equal(mapMinimaxToolToZcode("read"), "Read");
  assert.equal(mapMinimaxToolToZcode("web_fetch"), "WebFetch");
  assert.equal(mapMinimaxToolToZcode("custom_mcp"), "custom_mcp");

  const payload = buildMinimaxPayload({
    hook_event_name: "PreToolUse",
    cwd: "/ws/demo",
    tool_name: "write",
    tool_input: { path: "a/.env", content: "SECRET=1" },
  });
  assert.equal(payload.tool_name, "Write");
  assert.equal(payload.raw_tool_name, "write");
  assert.equal(payload.tool_input.file_path, "a/.env");

  assert.deepEqual(
    translateMinimaxOutput("SessionStart", JSON.stringify({ hookSpecificOutput: { additionalContext: "hi" } })),
    { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "hi" } },
  );
  assert.deepEqual(
    translateMinimaxOutput("PreToolUse", JSON.stringify({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "no" } })),
    { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "no" } },
  );
  assert.deepEqual(
    translateMinimaxOutput("Stop", JSON.stringify({ decision: "block", reason: "distill" })),
    { decision: "block", reason: "distill" },
  );
  assert.equal(translateMinimaxOutput("SessionStart", ""), null);
  assert.equal(translateMinimaxOutput("SessionStart", "{broken"), null);

  // 子行程 fail-open 實測：broken / missing / timeout 皆 exit 0 + 空 stdout + stderr fail_open
  const fakePlugin = tmp("inst-mm-shim-fail-");
  mkdirSync(join(fakePlugin, "hooks"), { recursive: true });
  writeFileSync(
    join(fakePlugin, "hooks", "broken.mjs"),
    'process.stdout.write(JSON.stringify({hookSpecificOutput:{additionalContext:"must-not-leak"}})); process.stderr.write("boom"); process.exit(1);\n',
  );
  writeFileSync(join(fakePlugin, "hooks", "slow.mjs"), "setTimeout(() => {}, 5000);\n");

  const rBroken = spawnSync(process.execPath, [MINIMAX_SHIM_PATH, "broken"], {
    input: JSON.stringify({ hook_event_name: "SessionStart", cwd: fakePlugin }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: fakePlugin },
  });
  assert.equal(rBroken.status, 0);
  assert.equal(rBroken.stdout.trim(), "");
  assert.match(rBroken.stderr, /\[minimax-hook fail_open\].*reason=child_failed/);

  const rMissing = spawnSync(process.execPath, [MINIMAX_SHIM_PATH, "no-such-hook"], {
    input: JSON.stringify({ hook_event_name: "SessionStart", cwd: fakePlugin }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: fakePlugin },
  });
  assert.equal(rMissing.status, 0);
  assert.equal(rMissing.stdout.trim(), "");
  assert.match(rMissing.stderr, /\[minimax-hook fail_open\].*reason=hook_not_found/);

  const rSlow = spawnSync(process.execPath, [MINIMAX_SHIM_PATH, "slow"], {
    input: JSON.stringify({ hook_event_name: "SessionStart", cwd: fakePlugin }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: fakePlugin, HARNESS_SHIM_TIMEOUT_MS: "120" },
  });
  assert.equal(rSlow.status, 0);
  assert.equal(rSlow.stdout.trim(), "");
  assert.match(rSlow.stderr, /\[minimax-hook fail_open\].*reason=timeout/);
});

test("M4 minimaxAdapter detect / host-detect / checkContract：優先序、junction、hooks.json 與契約檢查", () => {
  const scratch = tmp("inst-m4-mm-detect-");
  const fakeHome = join(scratch, "home");
  const envData = join(scratch, "env-minimax");
  const cliData = join(scratch, "cli-minimax");
  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(envData, { recursive: true });
  mkdirSync(cliData, { recursive: true });

  // 1. 全空 → installed=false
  const d0 = minimaxAdapter.detect({ homeDir: fakeHome, env: {} });
  assert.equal(d0.installed, false);
  assert.equal(d0.resolvedFrom, "default_home_missing");

  // 2. MINIMAX_DATA_DIR 優先於 default_home；--home 優先於 env；--config-root 最高
  const dEnv = minimaxAdapter.detect({ homeDir: fakeHome, env: { MINIMAX_DATA_DIR: envData } });
  assert.equal(dEnv.installed, true);
  assert.equal(dEnv.resolvedFrom, "env");
  assert.equal(dEnv.configRoot, envData);

  const dHomeExp = minimaxAdapter.detect({ homeDir: fakeHome, homeExplicit: true, env: { MINIMAX_DATA_DIR: envData } });
  assert.equal(dHomeExp.resolvedFrom, "cli_home");
  assert.equal(dHomeExp.configRoot, join(fakeHome, ".minimax"));

  const dCli = minimaxAdapter.detect({ homeDir: fakeHome, homeExplicit: true, configRoot: cliData, env: { MINIMAX_DATA_DIR: envData } });
  assert.equal(dCli.resolvedFrom, "cli_flag");
  assert.equal(dCli.configRoot, cliData);

  // 3. junction 連結偵測
  const realMm = join(scratch, "real-mm");
  mkdirSync(realMm, { recursive: true });
  const linkMm = join(fakeHome, ".minimax");
  createDirLink(realMm, linkMm);
  try {
    const dLink = minimaxAdapter.detect({ homeDir: fakeHome, env: {} });
    assert.equal(dLink.installed, true);
    assert.equal(dLink.isLink, true);
    assert.equal(dLink.resolvedConfigRoot, realpathSync(realMm));
  } finally {
    removeLinkOnly(linkMm);
  }

  // 4. host-detect 辨識 MiniMax Code.exe 與 mcode.exe
  const mmHost = detectRunningHost("minimax", {
    listProcesses: () => ({ ok: true, names: ["MiniMax Code.exe", "node.exe"], method: "mock" }),
  });
  assert.equal(mmHost.running, true);
  assert.deepEqual(mmHost.matchedProcesses, ["MiniMax Code.exe"]);

  // 5. checkContract：用戶級 hooks.json 缺少 enabled:true → WARN；壞 JSON → FAIL；啟用合法 → PASS
  mkdirSync(join(fakeHome, ".minimax"), { recursive: true });
  const userHooksPath = join(fakeHome, ".minimax", "hooks.json");
  writeFileSync(userHooksPath, JSON.stringify({ hooks: {} }));
  const cNoEnabled = minimaxAdapter.checkContract({ homeDir: fakeHome, env: {} }, []);
  assert.ok(cNoEnabled.some((c) => c.severity === "WARN" && c.message.includes('"enabled": true')));

  writeFileSync(userHooksPath, JSON.stringify({ enabled: true, hooks: {} }));
  const cOk = minimaxAdapter.checkContract({ homeDir: fakeHome, env: {} }, []);
  assert.ok(cOk.some((c) => c.severity === "PASS" && c.subject === userHooksPath));

  writeFileSync(userHooksPath, "{ broken");
  const cBad = minimaxAdapter.checkContract({ homeDir: fakeHome, env: {} }, []);
  assert.ok(cBad.some((c) => c.severity === "FAIL" && c.subject === userHooksPath));
  rmSync(userHooksPath, { force: true });

  // 6. checkContract：subagent 含大寫工具名或無效圖示必回 FAIL
  const badSub = join(scratch, "bad-sub");
  mkdirSync(join(badSub, ".minimax-plugin"), { recursive: true });
  mkdirSync(join(badSub, "agents"), { recursive: true });
  writeFileSync(
    join(badSub, ".minimax-plugin", "plugin.json"),
    JSON.stringify({
      schemaVersion: 1,
      name: "siltloop-agent-implementer",
      version: "1.0.0",
      description: "desc",
      author: "test",
      icon: "icon.png",
      category: "Code",
      exampleQueries: ["run"],
      apps: [],
      mcpServers: [],
      skills: [],
      agents: ["agents/implementer.md"],
    }),
  );
  writeFileSync(
    join(badSub, "icon.png"),
    Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"),
  );
  writeFileSync(join(badSub, "agents", "implementer.md"), "---\nname: implementer\ndescription: x\ntools:\n  - Read\n---\nbody\n");
  const cBadSub = minimaxAdapter.checkContract(
    { homeDir: fakeHome, env: {} },
    [{ id: "minimax:user:subagent:implementer", kind: "subagent", name: "implementer", targetPath: badSub }],
  );
  assert.ok(cBadSub.some((c) => c.severity === "FAIL" && c.message.includes("原生小寫工具名")));
});

test("M4 審查修復（S1–S5）：環境變數不誤 break、無矛盾 agentsDir、動態定位式、checkContract 補漏、Task/Agent 雙向轉譯", () => {
  const scratch = tmp("inst-m4-mm-s1s5-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  const mavisDir = join(scratch, "mavis-data");
  const customCfg = join(scratch, "custom-cfg");
  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(fakeProj, { recursive: true });
  mkdirSync(mavisDir, { recursive: true });
  mkdirSync(customCfg, { recursive: true });

  // S1：MINIMAX_DATA_DIR 不存在時不可提早 break，必繼續回落採用存在的 MAVIS_DATA_DIR
  const dFallback = minimaxAdapter.detect({
    homeDir: fakeHome,
    projectRoot: fakeProj,
    env: { MINIMAX_DATA_DIR: join(scratch, "nonexistent-mm"), MAVIS_DATA_DIR: mavisDir },
  });
  assert.equal(dFallback.installed, true);
  assert.equal(dFallback.resolvedFrom, "env");
  assert.equal(dFallback.configRoot, mavisDir);
  assert.ok(
    dFallback.probeTrace.some((t) => t.source === "env" && t.key === "MINIMAX_DATA_DIR" && t.exists === false && t.selected === false),
  );
  assert.ok(
    dFallback.probeTrace.some((t) => t.source === "env" && t.key === "MAVIS_DATA_DIR" && t.exists === true && t.selected === true),
  );

  // S2：detect 不回傳與 Local Plugin V1 落點矛盾的 agentsDir / projectAgentsDir
  assert.equal("agentsDir" in dFallback, false, "MiniMax subagent 落於 plugins/，不應宣告 agentsDir");
  assert.equal("projectAgentsDir" in dFallback, false, "MiniMax subagent 落於 .minimax/plugins/，不應宣告 projectAgentsDir");
  assert.equal(dFallback.pluginsDir, join(mavisDir, "plugins"));
  assert.equal(dFallback.projectPluginsDir, join(fakeProj, ".minimax", "plugins"));

  // S3：user 與 project 定位式不寫死 ~/.minimax 或 cwd，能動態定位 MAVIS_DATA_DIR、--config-root 與專案子目錄
  const runLocatorExpr = (skillMd, varName, { cwd = scratch, env = {} } = {}) => {
    const re = new RegExp(`${varName}=\\$\\(node -e "([^"]+)"\\)`);
    const m = re.exec(skillMd);
    assert.ok(m, `應包含 ${varName}=$(node -e "...") 定位式`);
    const r = spawnSync(process.execPath, ["-e", m[1]], { cwd, env: { ...process.env, ...env }, encoding: "utf-8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };

  // S3a: user scope（預設）於執行期命中 MAVIS_DATA_DIR（且 MINIMAX_DATA_DIR 指向不存在路徑時仍能找到）
  const mavisMlTarget = join(mavisDir, "plugins", "memory-loop", "hooks", "lib", "project.mjs");
  mkdirSync(dirname(mavisMlTarget), { recursive: true });
  writeFileSync(mavisMlTarget, "// stub\n");
  const userActs = minimaxAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "user",
    only: ["memory-loop", "skill-forge"],
    homeDir: fakeHome,
    env: {},
  });
  const mlSkillUser = userActs.find((a) => a.name === "memory-loop").files["skills/memory-add/SKILL.md"];
  assert.equal(
    runLocatorExpr(mlSkillUser, "ML", {
      env: { MINIMAX_DATA_DIR: join(scratch, "no-such"), MAVIS_DATA_DIR: mavisDir },
    }),
    mavisMlTarget,
  );

  // S3b: user scope 傳入 --config-root 時，即使無環境變數亦能定位至該客製根目錄
  const customSfTarget = join(customCfg, "plugins", "skill-forge");
  mkdirSync(customSfTarget, { recursive: true });
  const customActs = minimaxAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "user",
    only: ["skill-forge"],
    homeDir: fakeHome,
    configRoot: customCfg,
    env: {},
  });
  const sfSkillCustom = customActs.find((a) => a.name === "skill-forge").files["skills/skill-audit/SKILL.md"];
  assert.equal(
    runLocatorExpr(sfSkillCustom, "SF", { env: { MINIMAX_DATA_DIR: "", MAVIS_DATA_DIR: "" } }),
    customSfTarget,
  );

  // S3c: project scope 從專案深層子目錄觸發，仍可向上定位 .minimax/plugins/
  const projMlTarget = join(fakeProj, ".minimax", "plugins", "memory-loop", "hooks", "lib", "project.mjs");
  const nestedCwd = join(fakeProj, "packages", "sub");
  mkdirSync(dirname(projMlTarget), { recursive: true });
  mkdirSync(nestedCwd, { recursive: true });
  writeFileSync(projMlTarget, "// stub\n");
  const projActs = minimaxAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "project",
    only: ["memory-loop"],
    homeDir: fakeHome,
    projectRoot: fakeProj,
  });
  const mlSkillProj = projActs.find((a) => a.name === "memory-loop").files["skills/memory-add/SKILL.md"];
  assert.equal(runLocatorExpr(mlSkillProj, "ML", { cwd: nestedCwd }), projMlTarget);

  // S4：checkContract 補漏（缺失 skill、缺少 manifest.hooks、hooks.json 指向不存在腳本、subagent 含 inline/小寫 agent）
  const missingSkillDir = join(scratch, "missing-skill");
  mkdirSync(missingSkillDir, { recursive: true });
  const cMissingSkill = minimaxAdapter.checkContract(
    { homeDir: fakeHome, env: {} },
    [{ id: "minimax:user:skill:cross-review", kind: "skill", name: "cross-review", mode: "copy", targetPath: missingSkillDir }],
  );
  assert.ok(cMissingSkill.some((c) => c.severity === "FAIL" && c.message.includes("SKILL.md")));

  const validPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const badPlug = join(scratch, "bad-plug");
  mkdirSync(join(badPlug, ".minimax-plugin"), { recursive: true });
  mkdirSync(join(badPlug, "shims"), { recursive: true });
  mkdirSync(join(badPlug, "hooks"), { recursive: true });
  writeFileSync(join(badPlug, "icon.png"), validPng);
  writeFileSync(join(badPlug, "shims", "minimax-hook.mjs"), "// stub\n");
  writeFileSync(
    join(badPlug, ".minimax-plugin", "plugin.json"),
    JSON.stringify({
      schemaVersion: 1,
      name: "memory-loop",
      version: "1.0.0",
      description: "desc",
      author: "test",
      icon: "icon.png",
      category: "Code",
      exampleQueries: ["run"],
      apps: [],
      mcpServers: [],
      skills: [],
    }),
  );
  // S4a: manifest.hooks 缺失必回 FAIL
  const cNoHooksManifest = minimaxAdapter.checkContract(
    { homeDir: fakeHome, env: {} },
    [{ id: "minimax:user:plugin:memory-loop", kind: "plugin", name: "memory-loop", targetPath: badPlug }],
  );
  assert.ok(cNoHooksManifest.some((c) => c.severity === "FAIL" && c.message.includes("manifest.hooks")));

  // S4b: manifest.hooks 存在，但 hooks/hooks.json 引用不存在的鉤子腳本必回 FAIL
  writeFileSync(
    join(badPlug, ".minimax-plugin", "plugin.json"),
    JSON.stringify({
      schemaVersion: 1,
      name: "memory-loop",
      version: "1.0.0",
      description: "desc",
      author: "test",
      icon: "icon.png",
      category: "Code",
      exampleQueries: ["run"],
      apps: [],
      mcpServers: [],
      skills: [],
      hooks: ["hooks/hooks.json"],
    }),
  );
  writeFileSync(
    join(badPlug, "hooks", "hooks.json"),
    JSON.stringify({
      hooks: {
        SessionStart: [
          {
            hooks: [
              {
                type: "command",
                command: 'node "${PLUGIN_ROOT}/shims/minimax-hook.mjs" missing-script',
                commandWindows: 'node "${PLUGIN_ROOT}\\shims\\minimax-hook.mjs" missing-script',
                timeout: 5,
              },
            ],
          },
        ],
      },
    }),
  );
  const cMissingHookScript = minimaxAdapter.checkContract(
    { homeDir: fakeHome, env: {} },
    [{ id: "minimax:user:plugin:memory-loop", kind: "plugin", name: "memory-loop", targetPath: badPlug }],
  );
  assert.ok(cMissingHookScript.some((c) => c.severity === "FAIL" && c.message.includes("missing-script.mjs")));

  // S4c: subagent inline tools 含 agent 或帶引號 task 必回 FAIL
  const badSubInline = join(scratch, "bad-sub-inline");
  mkdirSync(join(badSubInline, ".minimax-plugin"), { recursive: true });
  mkdirSync(join(badSubInline, "agents"), { recursive: true });
  writeFileSync(join(badSubInline, "icon.png"), validPng);
  writeFileSync(
    join(badSubInline, ".minimax-plugin", "plugin.json"),
    JSON.stringify({
      schemaVersion: 1,
      name: "siltloop-agent-researcher",
      version: "1.0.0",
      description: "desc",
      author: "test",
      icon: "icon.png",
      category: "Code",
      exampleQueries: ["run"],
      apps: [],
      mcpServers: [],
      skills: [],
      agents: ["agents/researcher.md"],
    }),
  );
  writeFileSync(
    join(badSubInline, "agents", "researcher.md"),
    '---\nname: researcher\ndescription: x\ntools: [read, "agent"]\n---\nbody\n',
  );
  const cBadSubInline = minimaxAdapter.checkContract(
    { homeDir: fakeHome, env: {} },
    [{ id: "minimax:user:subagent:researcher", kind: "subagent", name: "researcher", targetPath: badSubInline }],
  );
  assert.ok(cBadSubInline.some((c) => c.severity === "FAIL" && c.message.includes("agent")));

  // S5：Task / Agent 工具轉譯（subagent 端剔除並記錄 degraded；shim 端 task→Task、agent→Agent）
  const tr = translateSubagentToolsForMinimax(["Read", "Task", "Agent", "task", "agent", "Bash"]);
  assert.deepEqual(tr.mappedTools, ["read", "bash"]);
  assert.equal(tr.degraded.length, 4);
  assert.ok(tr.degraded.some((d) => d.includes("tools:Task dropped")));
  assert.ok(tr.degraded.some((d) => d.includes("tools:Agent dropped")));
  assert.ok(tr.degraded.some((d) => d.includes("tools:task dropped")));
  assert.ok(tr.degraded.some((d) => d.includes("tools:agent dropped")));

  assert.equal(mapMinimaxToolToZcode("task"), "Task");
  assert.equal(mapMinimaxToolToZcode("agent"), "Agent");
  const pTask = buildMinimaxPayload({ hook_event_name: "PreToolUse", cwd: fakeProj, tool_name: "task" });
  assert.equal(pTask.tool_name, "Task");
  assert.equal(pTask.raw_tool_name, "task");
  const pAgent = buildMinimaxPayload({ hook_event_name: "PreToolUse", cwd: fakeProj, tool_name: "agent" });
  assert.equal(pAgent.tool_name, "Agent");
  assert.equal(pAgent.raw_tool_name, "agent");
});

test("M5 piAdapter detect / plan / checkContract 與 Pi ExtensionAPI 橋接器契約", () => {
  const scratch = tmp("inst-m5-pi-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  const envPiDir = join(scratch, "env-pi");
  mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
  mkdirSync(fakeProj, { recursive: true });
  mkdirSync(envPiDir, { recursive: true });

  // 1. detect：default_home、PI_CODING_AGENT_DIR、cli_home、PATH pi CLI
  const dDef = piAdapter.detect({ homeDir: fakeHome, env: {}, projectRoot: fakeProj });
  assert.equal(dDef.installed, true);
  assert.equal(dDef.resolvedFrom, "default_home");
  assert.equal(dDef.pluginsDir, join(fakeHome, ".pi", "agent", "extensions"));
  assert.equal(dDef.projectPluginsDir, join(fakeProj, ".pi", "extensions"));
  assert.equal(dDef.projectSkillsDir, join(fakeProj, ".agents", "skills"));

  const dEnv = piAdapter.detect({ homeDir: fakeHome, env: { PI_CODING_AGENT_DIR: envPiDir }, projectRoot: fakeProj });
  assert.equal(dEnv.resolvedFrom, "env");
  assert.equal(dEnv.configRoot, envPiDir);

  const dHomeExplicit = piAdapter.detect({
    homeDir: fakeHome,
    homeExplicit: true,
    env: { PI_CODING_AGENT_DIR: envPiDir },
  });
  assert.equal(dHomeExplicit.resolvedFrom, "cli_home");

  // 2. plan（project scope）：3 Pi extensions + 5 degraded command skills + 2 shared skills（junction）+ 4 degraded subagent skills（copy, depth=1）
  const acts = piAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "project",
    mode: "auto",
    homeDir: fakeHome,
    projectRoot: fakeProj,
    env: {},
  });
  assert.equal(acts.length, 14);
  const plugins = acts.filter((a) => a.kind === "plugin");
  const skills = acts.filter((a) => a.kind === "skill");
  assert.equal(plugins.length, 3);
  assert.equal(skills.length, 11);

  for (const p of plugins) {
    assert.equal(p.targetPath, join(fakeProj, ".pi", "extensions", p.name));
    assert.ok(p.files["index.js"]);
    assert.ok(p.files["package.json"]);
    assert.ok(p.files["shims/pi-extension-bridge.mjs"]);
    assert.ok(p.degraded.some((d) => d.includes("Project Trust")));
    // S1：插件內不殘留無效 skills/ 子目錄，package.json 不宣告 pi.skills
    assert.ok(!Object.keys(p.files).some((k) => k.startsWith("skills/")), `Pi 擴充 ${p.name} 不應殘留內嵌 skills/`);
    const pkg = JSON.parse(p.files["package.json"]);
    assert.equal(pkg.pi.skills, undefined);
  }

  for (const cmdName of ALL_DEGRADED_COMMAND_SKILL_NAMES) {
    const cmdSkill = skills.find((s) => s.name === cmdName);
    assert.ok(cmdSkill, `S1：缺少降級命令技能 ${cmdName}`);
    assert.equal(cmdSkill.mode, "copy");
    assert.equal(cmdSkill.targetPath, join(fakeProj, ".agents", "skills", cmdName));
    assert.match(cmdSkill.files["SKILL.md"], new RegExp(`^name: ${cmdName}$`, "m"));
    assert.doesNotMatch(cmdSkill.files["SKILL.md"], /installed_plugins\.json/);
    assert.doesNotMatch(cmdSkill.files["SKILL.md"], /\$ARGUMENTS/);
  }

  const implSkill = skills.find((s) => s.name === "implementer");
  assert.ok(implSkill);
  assert.equal(implSkill.mode, "copy");
  assert.equal(implSkill.targetPath, join(fakeProj, ".agents", "skills", "siltloop-subagent-implementer"));
  assert.match(implSkill.files["SKILL.md"], /^name: siltloop-subagent-implementer$/m);
  assert.ok(implSkill.degraded.some((d) => d.includes("subagents -> skills")));

  // 3. pi-extension-bridge 單元測試：工具名正規化、session_start+before_agent_start、tool_call block、agent_before_settle continue
  assert.equal(mapPiToolToZcode("bash"), "Bash");
  assert.equal(mapPiToolToZcode("powershell"), "Bash");
  assert.equal(mapPiToolToZcode("find"), "Glob");
  assert.equal(mapPiToolToZcode("custom_tool"), "custom_tool");

  const payload = buildPiPayload("PreToolUse", { toolName: "powershell", input: { command: "rm -rf /", path: "a.txt" }, toolCallId: "tc1" }, { cwd: fakeProj });
  assert.equal(payload.tool_name, "Bash");
  assert.equal(payload.raw_tool_name, "powershell");
  assert.equal(payload.tool_input.file_path, "a.txt");

  const registered = new Map();
  const commands = [];
  const fakePi = {
    on(ev, fn) {
      registered.set(ev, fn);
      return () => {};
    },
    registerCommand(name, opts) {
      commands.push({ name, opts });
    },
  };
  const ext = createPiExtension({
    pluginName: "demo",
    pluginRoot: scratch,
    hooks: {
      SessionStart: ["s1"],
      PreToolUse: ["g1"],
      PostToolUse: ["p1"],
      Stop: ["st1"],
    },
    runHook: (name) => {
      if (name === "s1") return { hookSpecificOutput: { additionalContext: "SESSION_CTX" } };
      if (name === "g1") return { hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "NO_DANGER" } };
      if (name === "p1") return { hookSpecificOutput: { additionalContext: "POST_NOTE" } };
      if (name === "st1") return { decision: "block", reason: "NUDGE_SKILL" };
      return null;
    },
  });
  ext(fakePi);
  assert.equal(commands[0].name, "siltloop-demo");

  registered.get("session_start")({ reason: "startup" }, { cwd: fakeProj });
  const bas1 = registered.get("before_agent_start")({ prompt: "hi" }, { cwd: fakeProj });
  assert.equal(bas1.message.content, "SESSION_CTX");
  assert.equal(registered.get("before_agent_start")({ prompt: "hi2" }, { cwd: fakeProj }), undefined, "SessionStart 注入應為一次性");

  const tcRes = registered.get("tool_call")({ toolName: "bash", input: { command: "bad" } }, { cwd: fakeProj });
  assert.deepEqual(tcRes, { block: true, reason: "NO_DANGER" });

  const trRes = registered.get("tool_result")({ toolName: "read", content: [{ type: "text", text: "ok" }] }, { cwd: fakeProj });
  assert.equal(trRes.content.length, 2);
  assert.equal(trRes.content[1].text, "POST_NOTE");

  const stopRes = registered.get("agent_before_settle")(
    { outcome: "completed", context: { contextMessages: [{ role: "assistant", content: "done" }] } },
    { cwd: fakeProj },
  );
  assert.equal(stopRes.continue, true);
  assert.equal(stopRes.entries[0].type, "custom_message");
  assert.equal(stopRes.entries[0].content, "NUDGE_SKILL");

  // 4. checkContract：缺 index.js 回 FAIL；project scope 合法擴充附帶 Trust WARN + PASS
  const badPiPlug = join(scratch, "bad-pi-plug");
  mkdirSync(badPiPlug, { recursive: true });
  const badChecks = piAdapter.checkContract(
    { homeDir: fakeHome, env: {} },
    [{ id: "pi:project:plugin:memory-loop", kind: "plugin", scope: "project", name: "memory-loop", targetPath: badPiPlug }],
  );
  assert.ok(badChecks.some((c) => c.severity === "FAIL" && c.message.includes("index.js")));
});

test("M5 deepseekAdapter detect / plan / checkContract 與 DeepSeek Cordis 插件橋接器契約", async () => {
  const scratch = tmp("inst-m5-dsh-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  const envDshDir = join(scratch, "env-dsh");
  mkdirSync(join(fakeHome, ".dsh"), { recursive: true });
  mkdirSync(fakeProj, { recursive: true });
  mkdirSync(envDshDir, { recursive: true });

  // 1. detect：default_home、DSH_HOME、host-detect
  const dDef = deepseekAdapter.detect({ homeDir: fakeHome, env: {}, projectRoot: fakeProj });
  assert.equal(dDef.installed, true);
  assert.equal(dDef.resolvedFrom, "default_home");
  assert.equal(dDef.pluginsDir, join(fakeHome, ".dsh", "plugins"));
  assert.equal(dDef.projectPluginsDir, join(fakeProj, ".dsh", "plugins"));
  assert.equal(dDef.projectSkillsDir, join(fakeProj, ".agents", "skills"));

  const dEnv = deepseekAdapter.detect({ homeDir: fakeHome, env: { DSH_HOME: envDshDir }, projectRoot: fakeProj });
  assert.equal(dEnv.resolvedFrom, "env");
  assert.equal(dEnv.configRoot, envDshDir);

  const dshHost = detectRunningHost("deepseek", {
    listProcesses: () => ({ ok: true, names: ["DeepSeek Harness.exe"], method: "mock" }),
  });
  assert.equal(dshHost.running, true);
  assert.deepEqual(dshHost.matchedProcesses, ["DeepSeek Harness.exe"]);

  // 2. plan（project scope）：3 Cordis plugins（絕不產出 .dsh/hooks.json）+ 5 degraded command skills + 2 shared skills + 4 degraded subagent skills
  const dshActs = deepseekAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "project",
    mode: "auto",
    homeDir: fakeHome,
    projectRoot: fakeProj,
    env: {},
  });
  const piActs = piAdapter.plan({
    repoRoot: REPO_ROOT,
    scope: "project",
    mode: "auto",
    homeDir: fakeHome,
    projectRoot: fakeProj,
    env: {},
  });
  assert.equal(dshActs.length, 14);
  for (const p of dshActs.filter((a) => a.kind === "plugin")) {
    assert.equal(p.targetPath, join(fakeProj, ".dsh", "plugins", p.name));
    assert.equal(p.files["hooks/hooks.json"], undefined, "DSH 0.4.0-rc.2 不讀 hooks.json，不可產出");
    assert.ok(p.files["package.json"]);
    assert.ok(p.files["index.mjs"]);
    assert.ok(p.files["cordis.patch.yml"]);
    assert.ok(p.files["shims/deepseek-cordis-bridge.mjs"]);
    assert.ok(!Object.keys(p.files).some((k) => k.startsWith("skills/")), `DSH 插件 ${p.name} 不應殘留內嵌 skills/`);
  }

  // 關鍵共享契約（S1）：pi 與 deepseek 的 5 個降級命令技能與 4 個降級 subagent 技能產出必須位元組與雜湊完全一致，確保雙開零衝突
  for (const cmdName of ALL_DEGRADED_COMMAND_SKILL_NAMES) {
    const aPi = piActs.find((a) => a.kind === "skill" && a.name === cmdName);
    const aDsh = dshActs.find((a) => a.kind === "skill" && a.name === cmdName);
    assert.ok(aPi && aDsh, `S1：pi 與 deepseek 皆應產出降級命令技能 ${cmdName}`);
    assert.equal(aPi.targetPath, join(fakeProj, ".agents", "skills", cmdName));
    assert.equal(aPi.targetPath, aDsh.targetPath);
    assert.equal(aPi.mode, "copy");
    assert.equal(aDsh.mode, "copy");
    assert.equal(aPi.sourceSha256, aDsh.sourceSha256);
    assert.equal(aPi.renderedSha256, aDsh.renderedSha256);
  }
  for (const sub of ["implementer", "researcher", "spec-reviewer", "standards-reviewer"]) {
    const aPi = piActs.find((a) => a.name === sub);
    const aDsh = dshActs.find((a) => a.name === sub);
    assert.equal(aPi.targetPath, aDsh.targetPath);
    assert.equal(aPi.mode, "copy");
    assert.equal(aDsh.mode, "copy");
    assert.equal(aPi.sourceSha256, aDsh.sourceSha256);
    assert.equal(aPi.renderedSha256, aDsh.renderedSha256);
  }

  // 3. deepseek-cordis-bridge 單元測試：tools/pre-execute deny/ask/allow、tools/post-execute block & additionalContexts
  assert.equal(mapDshToolToZcode("run_command"), "Bash");
  assert.equal(mapDshToolToZcode("subagent_fork"), "Agent");
  const dshPayload = buildDshPayload("PreToolUse", { name: "write_file", arguments: { path: ".env" }, callId: "c1" }, { cwd: fakeProj });
  assert.equal(dshPayload.tool_name, "Write");
  assert.equal(dshPayload.raw_tool_name, "write_file");
  assert.equal(dshPayload.tool_input.file_path, ".env");

  const listeners = new Map();
  const fakeCtx = {
    on(ev, fn) {
      listeners.set(ev, fn);
    },
  };
  let mode = "deny";
  const plugin = createDeepSeekCordisPlugin({
    pluginName: "demo",
    pluginRoot: scratch,
    hooks: { SessionStart: ["s1"], PreToolUse: ["g1"], PostToolUse: ["p1"] },
    runHook: (name) => {
      if (name === "s1") return { hookSpecificOutput: { additionalContext: "DSH_SESSION" } };
      if (name === "g1") {
        if (mode === "deny") return { hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "DENY_IT" } };
        if (mode === "ask") return { hookSpecificOutput: { permissionDecision: "ask", permissionDecisionReason: "ASK_IT" } };
        return null;
      }
      if (name === "p1") return { hookSpecificOutput: { additionalContext: "DSH_POST" } };
      return null;
    },
  });
  assert.equal(plugin.name, "siltloop-demo");
  plugin.apply(fakeCtx, { cwd: fakeProj });

  const preFn = listeners.get("tools/pre-execute");
  const postFn = listeners.get("tools/post-execute");
  assert.deepEqual(await preFn({ name: "bash", arguments: { command: "rm -rf /" } }, async () => ({ kind: "allow" })), {
    kind: "deny",
    reason: "DENY_IT",
  });
  mode = "ask";
  assert.deepEqual(await preFn({ name: "bash", arguments: { command: "npm i" } }, async () => ({ kind: "allow" })), {
    kind: "ask",
    reason: "ASK_IT",
  });
  mode = "allow";
  assert.deepEqual(await preFn({ name: "read", arguments: { path: "README.md" } }, async () => ({ kind: "allow" })), {
    kind: "allow",
  });

  const postRes = await postFn({ name: "read", arguments: { path: "README.md" } }, { content: [] }, async () => ({ kind: "accept" }));
  assert.equal(postRes.kind, "accept");
  assert.deepEqual(postRes.additionalContexts, ["DSH_SESSION", "DSH_POST"]);

  // 4. checkContract：殘留無效 .dsh/hooks.json 回 WARN；缺 index.mjs 回 FAIL
  mkdirSync(join(fakeProj, ".dsh"), { recursive: true });
  writeFileSync(join(fakeProj, ".dsh", "hooks.json"), "{}\n");
  const badDshPlug = join(scratch, "bad-dsh-plug");
  mkdirSync(badDshPlug, { recursive: true });
  const cDsh = deepseekAdapter.checkContract(
    { homeDir: fakeHome, projectRoot: fakeProj, env: {} },
    [{ id: "deepseek:project:plugin:memory-loop", kind: "plugin", scope: "project", name: "memory-loop", targetPath: badDshPlug }],
  );
  assert.ok(cDsh.some((c) => c.severity === "WARN" && c.message.includes(".dsh/hooks.json")));
  assert.ok(cDsh.some((c) => c.severity === "FAIL" && c.message.includes("package.json")));
});

test("M5 審查修復 S2-S5：post-execute next() 單次、SessionStart 狀態 Map、Pi Stop 防重入、replace 命中驗證與真實子進程 fail-open", async () => {
  const scratch = tmp("inst-m5-s2s5-");
  const projA = join(scratch, "proj-a");
  const projB = join(scratch, "proj-b");
  mkdirSync(projA, { recursive: true });
  mkdirSync(projB, { recursive: true });

  // --- S2：DeepSeek tools/post-execute next() 單次呼叫（下游拋錯不可二次呼叫；鉤子拋錯仍只呼叫一次；block 時零次） ---
  {
    const listeners = new Map();
    const fakeCtx = { on: (ev, fn) => listeners.set(ev, fn) };
    let hookBehavior = "ok";
    const plugin = createDeepSeekCordisPlugin({
      pluginName: "s2-demo",
      pluginRoot: scratch,
      hooks: { SessionStart: ["s1"], PostToolUse: ["p1"] },
      runHook: (name) => {
        if (name === "s1") return { hookSpecificOutput: { additionalContext: "CTX_S2" } };
        if (hookBehavior === "throw") throw new Error("hook exploded");
        if (hookBehavior === "block") return { decision: "block", reason: "BLOCK_IT" };
        return { hookSpecificOutput: { additionalContext: "POST_S2" } };
      },
    });
    plugin.apply(fakeCtx, { cwd: projA });
    const postFn = listeners.get("tools/post-execute");

    // S2a：下游 next() 拋錯時，next() 僅被呼叫 1 次，且錯誤正常向外拋出
    let nextCalls = 0;
    await assert.rejects(
      () =>
        postFn({ name: "read", sessionId: "s2-err" }, { content: [] }, async () => {
          nextCalls += 1;
          throw new Error("downstream boom");
        }),
      /downstream boom/,
    );
    assert.equal(nextCalls, 1, "S2：下游 next() 拋錯時絕不可在 catch 中二次呼叫 next()");

    // S2b：siltloop 鉤子本身拋錯時 fail-open 並呼叫 next() 恰好 1 次
    hookBehavior = "throw";
    let nextCallsThrow = 0;
    const resThrow = await postFn({ name: "read", sessionId: "s2-hook-err" }, { content: [] }, async () => {
      nextCallsThrow += 1;
      return { kind: "accept" };
    });
    assert.equal(nextCallsThrow, 1, "S2：鉤子拋錯時仍應呼叫 next() 恰好 1 次");
    assert.equal(resThrow.kind, "accept");

    // S2c：PostToolUse 回 block 時不呼叫 next()
    hookBehavior = "block";
    let nextCallsBlock = 0;
    const resBlock = await postFn({ name: "read", sessionId: "s2-block" }, { content: [] }, async () => {
      nextCallsBlock += 1;
      return { kind: "accept" };
    });
    assert.equal(nextCallsBlock, 0);
    assert.equal(resBlock.kind, "block");
  }

  // --- S3：SessionStart 狀態 Map 多會話隔離（Pi 與 DeepSeek 兩側皆驗證） ---
  {
    // DeepSeek 多會話隔離
    const dshListeners = new Map();
    const dshPlugin = createDeepSeekCordisPlugin({
      pluginName: "s3-dsh",
      pluginRoot: scratch,
      hooks: { SessionStart: ["s1"] },
      runHook: (_name, _root, payload) => ({
        hookSpecificOutput: { additionalContext: `DSH_CTX:${payload.session_id || payload.cwd}` },
      }),
    });
    dshPlugin.apply({ on: (ev, fn) => dshListeners.set(ev, fn) }, { cwd: projA });
    const postFn = dshListeners.get("tools/post-execute");
    const ssFn = dshListeners.get("session.start");

    ssFn({ sessionId: "sess-A", cwd: projA });
    ssFn({ sessionId: "sess-B", cwd: projB });

    const rA1 = await postFn({ name: "read", sessionId: "sess-A", cwd: projA }, {}, async () => ({ kind: "accept" }));
    assert.deepEqual(rA1.additionalContexts, ["DSH_CTX:sess-A"]);
    const rB1 = await postFn({ name: "read", sessionId: "sess-B", cwd: projB }, {}, async () => ({ kind: "accept" }));
    assert.deepEqual(rB1.additionalContexts, ["DSH_CTX:sess-B"]);
    // 各自第二次呼叫不再重複注入
    const rA2 = await postFn({ name: "read", sessionId: "sess-A", cwd: projA }, {}, async () => ({ kind: "accept" }));
    assert.equal(rA2.additionalContexts, undefined);
    // 未先觸發 session.start 的第三個會話仍會獨立惰性收集
    const rC1 = await postFn({ name: "read", sessionId: "sess-C", cwd: projA }, {}, async () => ({ kind: "accept" }));
    assert.deepEqual(rC1.additionalContexts, ["DSH_CTX:sess-C"]);

    // Pi 多會話隔離
    const piHandlers = new Map();
    const piExt = createPiExtension({
      pluginName: "s3-pi",
      pluginRoot: scratch,
      hooks: { SessionStart: ["s1"] },
      runHook: (_name, _root, payload) => ({
        hookSpecificOutput: { additionalContext: `PI_CTX:${payload.session_id || payload.cwd}` },
      }),
    });
    piExt({ on: (ev, fn) => piHandlers.set(ev, fn), registerCommand: () => {} });

    piHandlers.get("session_start")({ reason: "startup" }, { cwd: projA, sessionId: "pi-A" });
    piHandlers.get("session_start")({ reason: "startup" }, { cwd: projB, sessionId: "pi-B" });

    const pA1 = piHandlers.get("before_agent_start")({ prompt: "a1" }, { cwd: projA, sessionId: "pi-A" });
    assert.equal(pA1.message.content, "PI_CTX:pi-A");
    const pB1 = piHandlers.get("before_agent_start")({ prompt: "b1" }, { cwd: projB, sessionId: "pi-B" });
    assert.equal(pB1.message.content, "PI_CTX:pi-B");
    assert.equal(piHandlers.get("before_agent_start")({ prompt: "a2" }, { cwd: projA, sessionId: "pi-A" }), undefined);
    // 惰性初始化第三個會話
    const pC1 = piHandlers.get("before_agent_start")({ prompt: "c1" }, { cwd: projA, sessionId: "pi-C" });
    assert.equal(pC1.message.content, "PI_CTX:pi-C");
  }

  // --- S4：Pi Stop（agent_before_settle）防重入 ---
  {
    const piHandlers = new Map();
    let stopHookCalls = 0;
    const piExt = createPiExtension({
      pluginName: "s4-stop",
      pluginRoot: scratch,
      hooks: { Stop: ["st1"] },
      runHook: (_name, _root, payload) => {
        stopHookCalls += 1;
        assert.equal(payload.stop_hook_active, false, "進入真實 Stop 鉤子時 stop_hook_active 應為 false");
        return { decision: "block", reason: "DISTILL_NOW" };
      },
    });
    piExt({ on: (ev, fn) => piHandlers.set(ev, fn), registerCommand: () => {} });
    const settle = piHandlers.get("agent_before_settle");

    // 第 1 次結算：觸發 block + continue: true
    const s1 = settle({ outcome: "completed", context: { contextMessages: [{ role: "assistant", content: "done" }] } }, { cwd: projA, sessionId: "stop-1" });
    assert.equal(s1.continue, true);
    assert.equal(stopHookCalls, 1);

    // 第 2 次結算（同一會話的續行輪）：防重入短路，直接放行且不再呼叫 Stop 鉤子
    const s2 = settle({ outcome: "completed", context: { contextMessages: [{ role: "assistant", content: "explained" }] } }, { cwd: projA, sessionId: "stop-1" });
    assert.equal(s2, undefined, "S4：續行輪結算必須直接放行防止無限迴圈");
    assert.equal(stopHookCalls, 1);

    // 第 3 次結算（新的使用者回合）：旗標已重置，可再次正常觸發
    const s3 = settle({ outcome: "completed", context: { contextMessages: [{ role: "user", content: "next" }, { role: "assistant", content: "done2" }] } }, { cwd: projA, sessionId: "stop-1" });
    assert.equal(s3.continue, true);
    assert.equal(stopHookCalls, 2);

    // 顯式 event.stop_hook_active=true 或本輪已含同 customType 的 custom_message 亦立即放行
    const s4 = settle({ outcome: "completed", stop_hook_active: true }, { cwd: projA, sessionId: "stop-2" });
    assert.equal(s4, undefined);
    const s5 = settle(
      {
        outcome: "completed",
        context: {
          contextMessages: [
            { role: "user", content: "hi" },
            { type: "custom_message", customType: "siltloop:s4-stop:stop", content: "DISTILL_NOW" },
            { role: "assistant", content: "ok" },
          ],
        },
      },
      { cwd: projA, sessionId: "stop-3" },
    );
    assert.equal(s5, undefined);
    assert.equal(stopHookCalls, 2);
  }

  // --- S5a：replaceOrThrow 命中驗證（未命中必拋錯，防止靜默退化） ---
  assert.equal(replaceOrThrow("hello .zcode/skills", /\.zcode\/skills/, ".agents/skills", "ok"), "hello .agents/skills");
  assert.throws(
    () => replaceOrThrow("no match here", /\.zcode\/skills/, ".agents/skills", "missing-target"),
    /replaceOrThrow failed.*missing-target/,
  );
  assert.throws(
    () => replaceOrThrow("same text", /same text/, "same text", "no-op"),
    /output unchanged.*no-op/,
  );

  // 模擬上游 skill-forge 鉤子改版導致目標字串消失 → piAdapter 與 deepseekAdapter 皆必立即拋錯而非靜默產出壞檔
  const brokenRepo = join(scratch, "broken-repo");
  cpSync(join(REPO_ROOT, "plugins", "skill-forge"), join(brokenRepo, "plugins", "skill-forge"), { recursive: true });
  cpSync(join(REPO_ROOT, "src", "shims"), join(brokenRepo, "src", "shims"), { recursive: true });
  writeFileSync(join(brokenRepo, "plugins", "skill-forge", "hooks", "session-skill-rules.mjs"), "// mutated upstream without target\n");
  assert.throws(
    () => piAdapter.plan({ repoRoot: brokenRepo, scope: "project", only: ["skill-forge"], homeDir: scratch, projectRoot: projA }),
    /replaceOrThrow failed.*session-skill-rules/,
  );
  assert.throws(
    () => deepseekAdapter.plan({ repoRoot: brokenRepo, scope: "project", only: ["skill-forge"], homeDir: scratch, projectRoot: projA }),
    /replaceOrThrow failed.*session-skill-rules/,
  );

  // --- S5b：真實子進程 fail-open 測試（Pi 與 DeepSeek 兩條橋接器：broken / missing / timeout / invalid JSON） ---
  const fakePlugin = join(scratch, "fail-open-plug");
  mkdirSync(join(fakePlugin, "hooks"), { recursive: true });
  writeFileSync(
    join(fakePlugin, "hooks", "broken.mjs"),
    'process.stdout.write(JSON.stringify({hookSpecificOutput:{additionalContext:"leak"}})); process.stderr.write("err"); process.exit(1);\n',
  );
  writeFileSync(join(fakePlugin, "hooks", "slow.mjs"), "setTimeout(() => {}, 5000);\n");
  writeFileSync(join(fakePlugin, "hooks", "bad-json.mjs"), 'process.stdout.write("{not-valid-json");\n');

  const logFile = join(scratch, "shim-fail-open.log");
  const prevDebug = process.env.HARNESS_SHIM_DEBUG;
  const prevLog = process.env.HARNESS_SHIM_LOG;
  process.env.HARNESS_SHIM_DEBUG = "1";
  process.env.HARNESS_SHIM_LOG = logFile;
  try {
    for (const [label, runner] of [
      ["pi", runPiSiltloopHook],
      ["deepseek", runDshSiltloopHook],
    ]) {
      assert.equal(runner("broken", fakePlugin, { hook_event_name: "SessionStart", cwd: projA }), null, `${label} broken must fail-open`);
      assert.equal(runner("no-such-hook", fakePlugin, { hook_event_name: "SessionStart", cwd: projA }), null, `${label} missing must fail-open`);
      assert.equal(
        runner("slow", fakePlugin, { hook_event_name: "SessionStart", cwd: projA }, { timeoutMs: 120 }),
        null,
        `${label} timeout must fail-open`,
      );
      assert.equal(runner("bad-json", fakePlugin, { hook_event_name: "SessionStart", cwd: projA }), null, `${label} bad-json must fail-open`);
    }
  } finally {
    if (prevDebug === undefined) delete process.env.HARNESS_SHIM_DEBUG;
    else process.env.HARNESS_SHIM_DEBUG = prevDebug;
    if (prevLog === undefined) delete process.env.HARNESS_SHIM_LOG;
    else process.env.HARNESS_SHIM_LOG = prevLog;
  }

  const logLines = readFileSync(logFile, "utf-8")
    .trim()
    .split(/\r?\n/)
    .map((l) => JSON.parse(l));
  assert.equal(logLines.length, 8, "兩條橋接器各 4 種 fail-open 場景應各記一筆診斷日誌");
  const reasons = logLines.map((x) => x.reason);
  assert.equal(reasons.filter((r) => r === "child_failed").length, 2);
  assert.equal(reasons.filter((r) => r === "hook_not_found").length, 2);
  assert.equal(reasons.filter((r) => r === "timeout").length, 2);
  assert.equal(reasons.filter((r) => r === "exception").length, 2);
});
