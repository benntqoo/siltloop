// src/adapters/deepseek.mjs — DeepSeek Harness (dsh) 0.4.0-rc.2 Adapter（M5：3 個 Cordis 插件＋2 共享技能＋4 子代理降級技能、capabilities 全欄）。
// 依據 docs/research/pi-deepseek-measured.md（L1 實測）與 docs/spec/adapter-skills-spec.md §2 實作。
// 關鍵 L1 實測修正：DSH 0.4.0-rc.2 無 .dsh/hooks.json 載入器，改以同進程 Cordis 插件管線（tools/pre-execute、tools/post-execute）實作。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { inspectConfigRoot } from "../core/fs-ops.mjs";
import { hashDirectory, hashFileMap, walkRelativeFiles } from "../core/hash.mjs";
import { planSkillAction, resolveSkillTargetDir } from "../core/planner.mjs";
import { STANDARD_SKILLS } from "./skills-adapter.mjs";
import { SUBAGENT_NAMES, planDegradedSubagentSkillAction } from "./subagent-skill.mjs";

const ZCODE_ML_LOCATOR_RE =
  /ML=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)\/hooks\/lib\/project\.mjs/g;
const ZCODE_SF_LOCATOR_RE =
  /SF=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)/g;

function findCliOnPath(cliName, env = process.env, platform = process.platform) {
  const rawPath = env?.PATH ?? env?.Path ?? "";
  if (!rawPath) return null;
  const exts = platform === "win32" ? [".cmd", ".exe", ".bat", ""] : [""];
  for (const dir of rawPath.split(delimiter)) {
    const trimmed = dir.trim().replace(/^"|"$/g, "");
    if (!trimmed) continue;
    for (const ext of exts) {
      const candidate = join(trimmed, `${cliName}${ext}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function jsSingleQuote(str) {
  return `'${String(str).replace(/\\/g, "/").replace(/'/g, "\\'")}'`;
}

function mlLocatorForScope(scope, { baseRoot = null, customRoot = false } = {}) {
  if (scope === "project") {
    return 'ML=$(node -e "const fs=require(\'fs\'),p=require(\'path\');let d=process.cwd();for(;;){const c=p.join(d,\'.dsh\',\'plugins\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\');if(fs.existsSync(c)){process.stdout.write(c);break}const u=p.dirname(d);if(u===d){process.stdout.write(p.resolve(\'.dsh\',\'plugins\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\'));break}d=u}")';
  }
  const extra = customRoot && baseRoot ? `${jsSingleQuote(baseRoot)},` : "";
  return `ML=$(node -e "const fs=require('fs'),os=require('os'),p=require('path');const rs=[${extra}process.env.DSH_HOME,p.join(os.homedir(),'.dsh')].filter(Boolean);const f=rs.map(r=>p.join(r,'plugins','memory-loop','hooks','lib','project.mjs')).find(c=>fs.existsSync(c));process.stdout.write(f||p.join(rs[0],'plugins','memory-loop','hooks','lib','project.mjs'))")`;
}

function sfLocatorForScope(scope, { baseRoot = null, customRoot = false } = {}) {
  if (scope === "project") {
    return 'SF=$(node -e "const fs=require(\'fs\'),p=require(\'path\');let d=process.cwd();for(;;){const c=p.join(d,\'.dsh\',\'plugins\',\'skill-forge\');if(fs.existsSync(c)){process.stdout.write(c);break}const u=p.dirname(d);if(u===d){process.stdout.write(p.resolve(\'.dsh\',\'plugins\',\'skill-forge\'));break}d=u}")';
  }
  const extra = customRoot && baseRoot ? `${jsSingleQuote(baseRoot)},` : "";
  return `SF=$(node -e "const fs=require('fs'),os=require('os'),p=require('path');const rs=[${extra}process.env.DSH_HOME,p.join(os.homedir(),'.dsh')].filter(Boolean);const f=rs.map(r=>p.join(r,'plugins','skill-forge')).find(c=>fs.existsSync(c));process.stdout.write(f||p.join(rs[0],'plugins','skill-forge'))")`;
}

function stripFrontmatter(md) {
  const norm = md.replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(norm);
  if (!m) return { fm: "", body: norm };
  return { fm: m[1], body: m[2] };
}

function renderDegradedCommandSkill({ name, description, commandMd, scope, locatorOpts = {}, extraTransform = null }) {
  const { body } = stripFrontmatter(commandMd);
  let adapted = body
    .replace(ZCODE_ML_LOCATOR_RE, mlLocatorForScope(scope, locatorOpts))
    .replace(ZCODE_SF_LOCATOR_RE, sfLocatorForScope(scope, locatorOpts))
    .replace(/\$ARGUMENTS/g, "<使用者提供的參數或內容>");
  if (typeof extraTransform === "function") adapted = extraTransform(adapted);
  return [
    "---",
    `name: ${name}`,
    `description: ${JSON.stringify(description)}`,
    "---",
    "",
    `> 本技能由 \`siltloop\` 的 \`/${name}\` 命令適配至 DeepSeek Harness（\`scope=${scope}\`）。`,
    "",
    adapted.trim(),
    "",
  ].join("\n");
}

function copyHooksAndBridge(files, srcRoot, repoRoot) {
  const hooksDir = join(srcRoot, "hooks");
  for (const rel of walkRelativeFiles(hooksDir)) {
    if (rel === "hooks.json") continue;
    files[`hooks/${rel}`] = readFileSync(join(hooksDir, ...rel.split("/")));
  }
  files["shims/deepseek-cordis-bridge.mjs"] = readFileSync(
    join(repoRoot, "src", "shims", "deepseek-cordis-bridge.mjs"),
    "utf-8",
  );
}

function renderCordisPackageJson({ name, version, description, hooks }) {
  return `${JSON.stringify(
    {
      name: `@siltloop/dsh-${name}`,
      version,
      description,
      type: "module",
      main: "./index.mjs",
      exports: {
        ".": "./index.mjs",
        "./package.json": "./package.json",
      },
      siltloop: {
        cordisPlugin: true,
        hooks,
      },
    },
    null,
    2,
  )}\n`;
}

function renderCordisPluginEntry({ pluginName, hooks }) {
  return [
    `// Auto-generated by siltloop DeepSeek Harness adapter (${pluginName})`,
    'import { dirname } from "node:path";',
    'import { fileURLToPath } from "node:url";',
    'import { createDeepSeekCordisPlugin } from "./shims/deepseek-cordis-bridge.mjs";',
    "",
    "const pluginRoot = dirname(fileURLToPath(import.meta.url));",
    "",
    "const plugin = createDeepSeekCordisPlugin({",
    `  pluginName: ${JSON.stringify(pluginName)},`,
    "  pluginRoot,",
    `  hooks: ${JSON.stringify(hooks, null, 2).replace(/\n/g, "\n  ")},`,
    "});",
    "",
    "export const name = plugin.name;",
    "export const inject = plugin.inject;",
    "export const apply = plugin.apply;",
    "export const collectSessionContexts = plugin.collectSessionContexts;",
    "export default plugin;",
    "",
  ].join("\n");
}

function renderCordisPatchYml(pluginName) {
  return [
    `# DeepSeek Harness Cordis plugin patch snippet for @siltloop/dsh-${pluginName}`,
    `# Attach to a CLI/headless profile via: dsh plugin --profile <name> add <this-plugin-dir>`,
    `# Note: "desktop" profile is managed exclusively by the Electron app.`,
    "plugins:",
    `  "@siltloop/dsh-${pluginName}": {}`,
    "",
  ].join("\n");
}

function buildMemoryLoopFiles(repoRoot, scope, locatorOpts = {}) {
  const srcRoot = join(repoRoot, "plugins", "memory-loop");
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const hooks = { SessionStart: ["recall-memory"] };
  const files = {};

  copyHooksAndBridge(files, srcRoot, repoRoot);
  files["package.json"] = renderCordisPackageJson({
    name: "memory-loop",
    version: manifest.version,
    description: manifest.description,
    hooks,
  });
  files["index.mjs"] = renderCordisPluginEntry({ pluginName: "memory-loop", hooks });
  files["cordis.patch.yml"] = renderCordisPatchYml("memory-loop");

  const addCmd = readFileSync(join(srcRoot, "commands", "memory-add.md"), "utf-8");
  const loopCmd = readFileSync(join(srcRoot, "commands", "memory-loop.md"), "utf-8");
  files["skills/memory-add/SKILL.md"] = renderDegradedCommandSkill({
    name: "memory-add",
    description:
      "Write a durable project fact candidate into .agents/memory/inbox/ at task close-out (DeepSeek Harness skill adapted from /memory-add).",
    commandMd: addCmd,
    scope,
    locatorOpts,
  });
  files["skills/memory-loop/SKILL.md"] = renderDegradedCommandSkill({
    name: "memory-loop",
    description:
      "Distill .agents/memory/inbox/ candidates into MEMORY.md with --dry-run confirmation, or run status/audit/search/archive/view (DeepSeek Harness skill adapted from /memory-loop).",
    commandMd: loopCmd,
    scope,
    locatorOpts,
  });

  return { version: manifest.version, files, sourceDir: srcRoot };
}

function buildProjectGuardrailsFiles(repoRoot, scope) {
  const srcRoot = join(repoRoot, "plugins", "project-guardrails");
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const hooks = {
    SessionStart: ["session-rules", "session-entrypoints"],
    PreToolUse: ["pretooluse-guard"],
  };
  const files = {};

  copyHooksAndBridge(files, srcRoot, repoRoot);
  files["package.json"] = renderCordisPackageJson({
    name: "project-guardrails",
    version: manifest.version,
    description: manifest.description,
    hooks,
  });
  files["index.mjs"] = renderCordisPluginEntry({ pluginName: "project-guardrails", hooks });
  files["cordis.patch.yml"] = renderCordisPatchYml("project-guardrails");

  const guardCmd = readFileSync(join(srcRoot, "commands", "guardrails.md"), "utf-8");
  files["skills/guardrails/SKILL.md"] = renderDegradedCommandSkill({
    name: "guardrails",
    description:
      "Manage per-project guardrails.json (init, check, or append context/tool rules) in .agents/guardrails.json (DeepSeek Harness skill adapted from /guardrails).",
    commandMd: guardCmd,
    scope,
    extraTransform: (text) =>
      [
        "> **DeepSeek Harness 工具名與掛載說明**：本 Cordis 插件透過 `tools/pre-execute` waterfall 攔截工具呼叫，將小寫工具名（`bash`/`read`/`write`/`edit`/`grep`/`glob`/`subagent`）正規化為標準規則名並保留 `raw_tool_name`。DSH `0.4.0-rc.2` 不讀取 `.dsh/hooks.json`，需透過 Cordis profile 掛載此插件。",
        "",
        text,
      ].join("\n"),
  });

  return { version: manifest.version, files, sourceDir: srcRoot };
}

function buildSkillForgeFiles(repoRoot, scope, locatorOpts = {}) {
  const srcRoot = join(repoRoot, "plugins", "skill-forge");
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const hooks = { SessionStart: ["session-skill-rules"] };
  const files = {};

  copyHooksAndBridge(files, srcRoot, repoRoot);

  // 對齊 D-SK1：.agents/skills/（嚴格單層 depth: 1）
  if (files["hooks/lib/project.mjs"]) {
    files["hooks/lib/project.mjs"] = Buffer.from(
      files["hooks/lib/project.mjs"]
        .toString("utf-8")
        .replace(/join\(root,\s*"\.zcode",\s*"skills"\)/g, 'join(root, ".agents", "skills")')
        .replace(/join\(homedir\(\),\s*"\.zcode",\s*"skills"\)/g, 'join(homedir(), ".agents", "skills")'),
      "utf-8",
    );
  }
  if (files["hooks/session-skill-rules.mjs"]) {
    files["hooks/session-skill-rules.mjs"] = Buffer.from(
      files["hooks/session-skill-rules.mjs"]
        .toString("utf-8")
        .replace(/"~\/\.zcode\/skills"/g, '"~/.agents/skills"'),
      "utf-8",
    );
  }

  const scriptsDir = join(srcRoot, "scripts");
  if (existsSync(scriptsDir)) {
    for (const rel of walkRelativeFiles(scriptsDir)) {
      files[`scripts/${rel}`] = readFileSync(join(scriptsDir, ...rel.split("/")));
    }
  }

  files["package.json"] = renderCordisPackageJson({
    name: "skill-forge",
    version: manifest.version,
    description: manifest.description,
    hooks,
  });
  files["index.mjs"] = renderCordisPluginEntry({ pluginName: "skill-forge", hooks });
  files["cordis.patch.yml"] = renderCordisPatchYml("skill-forge");

  const adaptSkillForgeDoc = (text) =>
    text
      .replace(/~\/\.zcode\/skills\/?/g, (m) => (m.endsWith("/") ? "~/.agents/skills/" : "~/.agents/skills"))
      .replace(/\.zcode\/skills\/?/g, (m) => (m.endsWith("/") ? ".agents/skills/" : ".agents/skills"))
      .replace(/\.zcode\/commands\/?/g, ".agents/skills/")
      .replace(/~\/\.zcode\/cli\/config\.json/g, "~/.dsh/（ZCode 專用預算配置項在 DeepSeek Harness 不適用）");

  const forgeCmd = readFileSync(join(srcRoot, "commands", "skill-forge.md"), "utf-8");
  const auditCmd = readFileSync(join(srcRoot, "commands", "skill-audit.md"), "utf-8");

  files["skills/skill-forge/SKILL.md"] = renderDegradedCommandSkill({
    name: "skill-forge",
    description:
      "Distill a reusable project skill into <projectRoot>/.agents/skills/<name>/SKILL.md (strict depth 1) after multi-step work (DeepSeek Harness skill adapted from /skill-forge).",
    commandMd: forgeCmd,
    scope,
    locatorOpts,
    extraTransform: (text) =>
      [
        "> **落點對齊（D-SK1 + DSH 單層約束）**：沉澱技能落於 `<gitRoot>/.agents/skills/<skill-name>/SKILL.md`（嚴格單層 `depth: 1`，二層巢狀會被 DSH 忽略；中間子目錄的 `.agents/skills/` 亦不會被掃描）。",
        "",
        adaptSkillForgeDoc(text),
      ].join("\n"),
  });

  files["skills/skill-audit/SKILL.md"] = renderDegradedCommandSkill({
    name: "skill-audit",
    description:
      "Audit skill library metadata budget, spec compliance, overlap, and description quality (DeepSeek Harness skill adapted from /skill-audit).",
    commandMd: auditCmd,
    scope,
    locatorOpts,
    extraTransform: adaptSkillForgeDoc,
  });

  return { version: manifest.version, files, sourceDir: srcRoot };
}

export const deepseekAdapter = {
  id: "deepseek",
  displayName: "DeepSeek Harness (dsh)",
  tier: "tier2",
  knownComponents: [
    "memory-loop",
    "project-guardrails",
    "skill-forge",
    ...STANDARD_SKILLS.map((s) => s.name),
    ...SUBAGENT_NAMES,
  ],
  capabilities: {
    plugins: true,
    hookEvents: ["SessionStart", "PreToolUse", "PostToolUse"],
    hookHandlerType: "cordis_plugin",
    hookProtocol: "cordis_waterfall",
    // docs/research/pi-deepseek-measured.md §5
    hookConfigLocation: "cordis_plugin",
    hookTrustGate: false,
    subagentFormat: "none",
    skills: true,
    rulesUser: true,
    rulesProject: true,
    subagents: false, // 內建同進程 subagent/preset，無靜態 .dsh/agents/*.md 掃描器，降級為單層技能
    commands: false,
    mcp: true,
    skillPrecedence: "workspace_first",
    // docs/spec/adapter-skills-spec.md §2.1 & docs/research/pi-deepseek-measured.md §5
    projectSkillsDir: ".agents/skills",
    nativeProjectSkillsDir: ".dsh/skills",
    userSkillsDir: "~/.agents/skills",
    defaultSkillScope: "project",
    nativeVsAgentsPrecedence: "native_first",
    defaultSkillMode: "junction",
    supportsJunction: true,
    maxSkillDepth: 1,
    requiresProjectTrust: false,
  },

  detect({ homeDir = homedir(), homeExplicit = false, configRoot = null, env = process.env, projectRoot = null } = {}) {
    const probeTrace = [];
    let selectedRoot = null;
    let resolvedFrom = null;

    if (configRoot) {
      const p = resolve(configRoot);
      const exists = existsSync(p);
      probeTrace.push({ source: "cli_flag", path: p, exists, selected: true });
      selectedRoot = p;
      resolvedFrom = "cli_flag";
    }

    const defaultConfig = join(homeDir, ".dsh");
    const defaultExists = existsSync(defaultConfig);

    if (!selectedRoot && homeExplicit) {
      probeTrace.push({ source: "cli_home", path: defaultConfig, exists: defaultExists, selected: true });
      selectedRoot = defaultConfig;
      resolvedFrom = "cli_home";
    }

    const envVal = env?.DSH_HOME;
    if (typeof envVal === "string" && envVal.trim()) {
      const p = resolve(envVal.trim());
      const exists = existsSync(p);
      const selected = !selectedRoot && exists;
      probeTrace.push({
        source: "env",
        key: "DSH_HOME",
        path: p,
        exists,
        selected,
        ...(!exists ? { note: "env path does not exist, falling back to default_home" } : {}),
      });
      if (selected) {
        selectedRoot = p;
        resolvedFrom = "env";
      }
    }

    if (!homeExplicit) {
      const selectDefault = !selectedRoot && defaultExists;
      probeTrace.push({ source: "default_home", path: defaultConfig, exists: defaultExists, selected: selectDefault });
      if (selectDefault) {
        selectedRoot = defaultConfig;
        resolvedFrom = "default_home";
      }
    }

    if (!selectedRoot) {
      selectedRoot = defaultConfig;
      resolvedFrom = "default_home_missing";
    }

    const userSkillsPath = resolveSkillTargetDir({
      capabilities: this.capabilities,
      scope: "user",
      homeDir,
      configRoot: null,
      projectRoot: projectRoot ?? process.cwd(),
    });
    const projectSkillsPath = projectRoot
      ? resolveSkillTargetDir({
          capabilities: this.capabilities,
          scope: "project",
          homeDir,
          configRoot: null,
          projectRoot,
        })
      : null;

    if (userSkillsPath) {
      probeTrace.push({ source: "user_skills", path: userSkillsPath, exists: existsSync(userSkillsPath), selected: false });
    }
    if (projectSkillsPath) {
      probeTrace.push({
        source: "project_skills",
        path: projectSkillsPath,
        exists: existsSync(projectSkillsPath),
        selected: false,
      });
    }

    const pluginsDir = join(selectedRoot, "plugins");
    probeTrace.push({ source: "user_plugins", path: pluginsDir, exists: existsSync(pluginsDir), selected: false });

    const cliPath = findCliOnPath("dsh", env);
    probeTrace.push({ source: "path_cli", cli: "dsh", path: cliPath, exists: Boolean(cliPath), selected: false });

    const rootInfo = inspectConfigRoot(selectedRoot);
    const installed = rootInfo.exists || Boolean(cliPath);
    const installState =
      rootInfo.installState === "broken_link" ? "broken_link" : installed ? "installed" : "not_installed";

    return {
      id: "deepseek",
      installed,
      installState,
      configRoot: selectedRoot,
      resolvedConfigRoot: rootInfo.resolvedConfigRoot,
      isLink: rootInfo.isLink,
      resolvedFrom,
      pluginsDir,
      skillsDir: userSkillsPath,
      nativeSkillsDir: join(selectedRoot, "skills"),
      ...(projectSkillsPath ? { projectSkillsDir: projectSkillsPath } : {}),
      ...(projectRoot ? { projectPluginsDir: join(projectRoot, ".dsh", "plugins") } : {}),
      probeTrace,
    };
  },

  plan({
    repoRoot,
    scope = "user",
    mode = "auto",
    only = null,
    exclude = null,
    homeDir = homedir(),
    homeExplicit = false,
    configRoot = null,
    env = process.env,
    projectRoot = process.cwd(),
  }) {
    const detected = this.detect({ homeDir, homeExplicit, configRoot, env, projectRoot });
    const baseRoot = scope === "project" ? join(projectRoot, ".dsh") : detected.configRoot;
    const locatorOpts = {
      baseRoot,
      customRoot: scope === "user" && (detected.resolvedFrom === "cli_flag" || detected.resolvedFrom === "cli_home"),
    };
    const onlySet = only && only.length ? new Set(only) : null;
    const excludeSet = exclude && exclude.length ? new Set(exclude) : null;
    const keep = (name) => (!onlySet || onlySet.has(name)) && (!excludeSet || !excludeSet.has(name));

    const actions = [];

    // 1. 3 DeepSeek Cordis 插件（不寫無效的 .dsh/hooks.json）
    if (keep("memory-loop")) {
      const built = buildMemoryLoopFiles(repoRoot, scope, locatorOpts);
      actions.push({
        harness: "deepseek",
        scope,
        kind: "plugin",
        name: "memory-loop",
        version: built.version,
        mode: "copy",
        targetPath: join(baseRoot, "plugins", "memory-loop"),
        sourceSha256: hashDirectory(built.sourceDir),
        renderedSha256: hashFileMap(built.files),
        files: built.files,
        degraded: [
          "commands:/memory-add -> skill:memory-add",
          "commands:/memory-loop -> skill:memory-loop",
          "cordis plugin requires profile attachment (dsh plugin --profile <name> add <dir>; desktop profile is Electron-managed)",
        ],
      });
    }

    if (keep("project-guardrails")) {
      const built = buildProjectGuardrailsFiles(repoRoot, scope);
      actions.push({
        harness: "deepseek",
        scope,
        kind: "plugin",
        name: "project-guardrails",
        version: built.version,
        mode: "copy",
        targetPath: join(baseRoot, "plugins", "project-guardrails"),
        sourceSha256: hashDirectory(built.sourceDir),
        renderedSha256: hashFileMap(built.files),
        files: built.files,
        degraded: [
          "commands:/guardrails -> skill:guardrails",
          "cordis plugin requires profile attachment (dsh plugin --profile <name> add <dir>; desktop profile is Electron-managed)",
        ],
      });
    }

    if (keep("skill-forge")) {
      const built = buildSkillForgeFiles(repoRoot, scope, locatorOpts);
      actions.push({
        harness: "deepseek",
        scope,
        kind: "plugin",
        name: "skill-forge",
        version: built.version,
        mode: "copy",
        targetPath: join(baseRoot, "plugins", "skill-forge"),
        sourceSha256: hashDirectory(built.sourceDir),
        renderedSha256: hashFileMap(built.files),
        files: built.files,
        degraded: [
          "commands:/skill-forge -> skill:skill-forge",
          "commands:/skill-audit -> skill:skill-audit",
          "Stop hook -> degraded (dsh 0.4.0-rc.2 has no Stop waterfall event; invoke skill-forge skill manually)",
          "cordis plugin requires profile attachment (dsh plugin --profile <name> add <dir>; desktop profile is Electron-managed)",
        ],
      });
    }

    // 2. 2 Standalone Skills（共享 .agents/skills / ~/.agents/skills，L1 實測支援 junction 且嚴格單層）
    for (const s of STANDARD_SKILLS) {
      if (!keep(s.name)) continue;
      const act = planSkillAction({
        adapter: this,
        scope,
        mode,
        name: s.name,
        version: s.version,
        sourceDir: join(repoRoot, "skills", s.name),
        homeDir,
        configRoot: null,
        projectRoot,
        degraded: [],
      });
      if (act) actions.push(act);
    }

    // 3. 4 Subagents → 降級為單層扁平 Skill（搭配內建 subagent / subagent_fork 工具）
    for (const subName of SUBAGENT_NAMES) {
      if (!keep(subName)) continue;
      const act = planDegradedSubagentSkillAction({
        adapter: this,
        repoRoot,
        subName,
        scope,
        homeDir,
        configRoot: null,
        projectRoot,
        degraded: ["subagents -> skills (dsh uses in-process subagent/preset, no static .dsh/agents/*.md)"],
      });
      if (act) actions.push(act);
    }

    return actions;
  },

  checkContract(
    {
      homeDir = homedir(),
      homeExplicit = false,
      configRoot = null,
      env = process.env,
      projectRoot = process.cwd(),
    } = {},
    entries = [],
  ) {
    const det = this.detect({ homeDir, homeExplicit, configRoot, env, projectRoot });
    const checks = [];

    // 若使用者誤留舊假設的 .dsh/hooks.json，給出明確 WARN（L1 實測確認 DSH 0.4.0-rc.2 不會讀取）
    const bogusProjectHooks = projectRoot ? join(projectRoot, ".dsh", "hooks.json") : null;
    if (bogusProjectHooks && existsSync(bogusProjectHooks)) {
      checks.push({
        severity: "WARN",
        subject: bogusProjectHooks,
        message: "DeepSeek Harness 0.4.0-rc.2 不讀取 .dsh/hooks.json（僅支援 Cordis 插件管線）",
      });
    }
    const bogusUserHooks = join(det.configRoot, "hooks.json");
    if (existsSync(bogusUserHooks)) {
      checks.push({
        severity: "WARN",
        subject: bogusUserHooks,
        message: "DeepSeek Harness 0.4.0-rc.2 不讀取 ~/.dsh/hooks.json（僅支援 Cordis 插件管線）",
      });
    }

    for (const e of entries) {
      if (e.kind === "skill") {
        if (existsSync(join(e.targetPath, "SKILL.md"))) {
          checks.push({ severity: "PASS", subject: e.id, message: `DeepSeek Harness 技能契約合規（${e.mode}）` });
        } else {
          checks.push({ severity: "FAIL", subject: e.id, message: "缺少 SKILL.md" });
        }
        continue;
      }

      if (e.kind === "plugin") {
        const pkgPath = join(e.targetPath, "package.json");
        const indexPath = join(e.targetPath, "index.mjs");
        const bridgePath = join(e.targetPath, "shims", "deepseek-cordis-bridge.mjs");
        if (!existsSync(pkgPath)) {
          checks.push({ severity: "FAIL", subject: e.id, message: "缺少 Cordis 插件 package.json" });
          continue;
        }
        if (!existsSync(indexPath)) {
          checks.push({ severity: "FAIL", subject: e.id, message: "缺少 Cordis 插件入口 index.mjs" });
          continue;
        }
        if (!existsSync(bridgePath)) {
          checks.push({ severity: "FAIL", subject: e.id, message: "缺少 shims/deepseek-cordis-bridge.mjs" });
          continue;
        }
        try {
          const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
          if (pkg?.type !== "module" || pkg?.main !== "./index.mjs" || pkg?.siltloop?.cordisPlugin !== true) {
            checks.push({
              severity: "FAIL",
              subject: e.id,
              message: "package.json 不符合 DeepSeek Cordis ESM 插件契約（需 type=module, main=./index.mjs, siltloop.cordisPlugin=true）",
            });
            continue;
          }
        } catch (err) {
          checks.push({ severity: "FAIL", subject: e.id, message: `package.json 解析失敗：${err.message}` });
          continue;
        }
        const entrySrc = readFileSync(indexPath, "utf-8");
        if (!/export const apply\b/.test(entrySrc) || !/export const name\b/.test(entrySrc)) {
          checks.push({ severity: "FAIL", subject: e.id, message: "index.mjs 缺少 Cordis 必填導出 name / apply" });
          continue;
        }
        checks.push({ severity: "PASS", subject: e.id, message: "DeepSeek Harness Cordis 插件契約合法" });
      }
    }

    return checks;
  },
};
