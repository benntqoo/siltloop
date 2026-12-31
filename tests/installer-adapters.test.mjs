// T2：Antigravity Adapter 契約（R1 copy 雜湊一致性、R7 project scope、R9 shim 失敗留痕、R10 反向用例）。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ADAPTERS } from "../src/adapters/index.mjs";
import { antigravityAdapter } from "../src/adapters/antigravity.mjs";
import { codexAdapter } from "../src/adapters/codex.mjs";
import { geminiCliAdapter } from "../src/adapters/gemini-cli.mjs";
import { opencodeAdapter } from "../src/adapters/opencode.mjs";
import { workbuddyAdapter } from "../src/adapters/workbuddy.mjs";
import { hashDirectory } from "../src/core/hash.mjs";
import { buildZcodePayload, translateOutput } from "../src/shims/antigravity-hook.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const SHIM_PATH = join(REPO_ROOT, "src", "shims", "antigravity-hook.mjs");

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
  assert.match(sf.files["skills/skill-forge/SKILL.md"], /\.agents\/skills\//, "skill-forge 應對齊 D-SK1 落點說明");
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
    assert.match(agentMd, /\bread_file\b/);
    assert.doesNotMatch(agentMd, /^\s+-\s+(?:Read|Bash|Skill)$/m, "應將 ZCode 工具名轉譯為 Antigravity 工具名");
  }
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
    toolCall: { id: "t1", name: "run_command", args: { CommandLine: "echo hi", Path: "a/.env" } },
  });
  assert.equal(zp.hook_event_name, "PreToolUse");
  assert.equal(zp.cwd, "/ws/demo");
  assert.equal(zp.session_id, "conv-1");
  assert.equal(zp.tool_name, "run_command");
  assert.equal(zp.tool_input.CommandLine, "echo hi");
  assert.equal(zp.tool_input.command, "echo hi");
  assert.equal(zp.tool_input.file_path, "a/.env");

  const zpStop = buildZcodePayload({
    conversationId: "conv-2",
    hookEventName: "Stop",
    continuationActive: true,
  });
  assert.equal(zpStop.stop_hook_active, true, "Antigravity continuationActive 必須映射到 stop_hook_active");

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

test("M1/M2 capabilities 契約斷言（adapter-skills-spec §2.1 & subagent-hook-support §4.3）：5 個 adapter 齊全、排除 gemini-desktop", () => {
  const VALID_PRECEDENCE = new Set(["same", "agents_first", "native_first", "native_only"]);
  const VALID_SCOPE = new Set(["project", "user"]);
  const VALID_MODE = new Set(["junction", "copy"]);
  const VALID_HOOK_LOC = new Set(["plugin_root", "settings_json", "hooks_json", "js_plugin"]);
  const VALID_SUBAGENT_FMT = new Set(["markdown", "toml", "extension", "none"]);

  assert.deepEqual([...ADAPTERS.keys()], ["antigravity", "codex", "opencode", "gemini-cli", "workbuddy"]);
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
  assert.ok(wbUser.every((a) => a.mode === "copy" && a.targetPath === join(fakeHome, ".workbuddy", "skills", a.name)));

  // detect 狀態
  assert.equal(codexAdapter.detect({ homeDir: fakeHome, env: {} }).installed, true);
  assert.equal(opencodeAdapter.detect({ homeDir: fakeHome, env: {} }).installed, true);
  assert.equal(workbuddyAdapter.detect({ homeDir: fakeHome, env: {} }).installed, true);
  assert.equal(geminiCliAdapter.detect({ homeDir: fakeHome, env: {} }).installed, false);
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
