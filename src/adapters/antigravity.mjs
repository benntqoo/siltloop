// src/adapters/antigravity.mjs — Antigravity Adapter（M2 全組件：3 插件＋2 技能＋4 子代理）。
// R7：按 scope（user / project）動態渲染降級技能的定位式，不再寫死用戶級路徑。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { hashDirectory, hashFileMap, walkRelativeFiles } from "../core/hash.mjs";
import { planSkillAction } from "../core/planner.mjs";

const ZCODE_ML_LOCATOR_RE =
  /ML=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)\/hooks\/lib\/project\.mjs/g;

const ZCODE_SF_LOCATOR_RE =
  /SF=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)/g;

const SUBAGENT_NAMES = ["implementer", "researcher", "spec-reviewer", "standards-reviewer"];

const AGY_TOOL_MAP = {
  Read: "read_file",
  Edit: "edit_file",
  Write: "write_file",
  Bash: "run_command",
  WebSearch: "search_web",
  WebFetch: "search_web",
  Skill: null,
};

function mlLocatorForScope(scope) {
  if (scope === "project") {
    return 'ML=$(node -e "process.stdout.write(require(\'path\').resolve(\'.agents\',\'plugins\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\'))")';
  }
  return 'ML=$(node -e "process.stdout.write(require(\'path\').join(require(\'os\').homedir(),\'.gemini\',\'config\',\'plugins\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\'))")';
}

function sfLocatorForScope(scope) {
  if (scope === "project") {
    return 'SF=$(node -e "process.stdout.write(require(\'path\').resolve(\'.agents\',\'plugins\',\'skill-forge\'))")';
  }
  return 'SF=$(node -e "process.stdout.write(require(\'path\').join(require(\'os\').homedir(),\'.gemini\',\'config\',\'plugins\',\'skill-forge\'))")';
}

function stripFrontmatter(md) {
  const norm = md.replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(norm);
  if (!m) return { fm: "", body: norm };
  return { fm: m[1], body: m[2] };
}

function renderDegradedCommandSkill({ name, description, commandMd, scope, extraTransform = null }) {
  const { body } = stripFrontmatter(commandMd);
  let adapted = body
    .replace(ZCODE_ML_LOCATOR_RE, mlLocatorForScope(scope))
    .replace(ZCODE_SF_LOCATOR_RE, sfLocatorForScope(scope))
    .replace(/\$ARGUMENTS/g, "<使用者提供的參數或內容>");
  if (typeof extraTransform === "function") adapted = extraTransform(adapted);
  return [
    "---",
    `name: ${name}`,
    `description: ${JSON.stringify(description)}`,
    "---",
    "",
    `> 本技能由 \`siltloop\` 的 \`/${name}\` 命令自動降級適配至 Antigravity（Antigravity 無自訂插件斜槓命令介面；scope=${scope}）。`,
    "",
    adapted.trim(),
    "",
  ].join("\n");
}

function copyHooksAndShim(files, srcRoot, repoRoot) {
  const hooksDir = join(srcRoot, "hooks");
  for (const rel of walkRelativeFiles(hooksDir)) {
    if (rel === "hooks.json") continue;
    files[`hooks/${rel}`] = readFileSync(join(hooksDir, ...rel.split("/")));
  }
  files["shims/antigravity-hook.mjs"] = readFileSync(
    join(repoRoot, "src", "shims", "antigravity-hook.mjs"),
    "utf-8",
  );
}

function makePluginManifestJson(manifest) {
  return `${JSON.stringify(
    {
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      author: manifest.author,
    },
    null,
    2,
  )}\n`;
}

function buildMemoryLoopFiles(repoRoot, scope) {
  const srcRoot = join(repoRoot, "plugins", "memory-loop");
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const files = {};

  files["plugin.json"] = makePluginManifestJson(manifest);
  files["hooks.json"] = `${JSON.stringify(
    {
      "memory-loop-session": {
        SessionStart: [
          {
            type: "command",
            command: "node ./shims/antigravity-hook.mjs recall-memory",
            timeout: 10,
          },
        ],
      },
    },
    null,
    2,
  )}\n`;

  copyHooksAndShim(files, srcRoot, repoRoot);

  const addCmd = readFileSync(join(srcRoot, "commands", "memory-add.md"), "utf-8");
  const loopCmd = readFileSync(join(srcRoot, "commands", "memory-loop.md"), "utf-8");
  files["skills/memory-add/SKILL.md"] = renderDegradedCommandSkill({
    name: "memory-add",
    description:
      "Write a durable project fact candidate into .agents/memory/inbox/ at task close-out (Antigravity skill adapted from /memory-add).",
    commandMd: addCmd,
    scope,
  });
  files["skills/memory-loop/SKILL.md"] = renderDegradedCommandSkill({
    name: "memory-loop",
    description:
      "Distill .agents/memory/inbox/ candidates into MEMORY.md with --dry-run confirmation, or run status/audit/search/archive/view (Antigravity skill adapted from /memory-loop).",
    commandMd: loopCmd,
    scope,
  });

  return { version: manifest.version, files, sourceDir: srcRoot };
}

function buildProjectGuardrailsFiles(repoRoot, scope) {
  const srcRoot = join(repoRoot, "plugins", "project-guardrails");
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const files = {};

  files["plugin.json"] = makePluginManifestJson(manifest);
  files["hooks.json"] = `${JSON.stringify(
    {
      "project-guardrails-session": {
        SessionStart: [
          {
            type: "command",
            command: "node ./shims/antigravity-hook.mjs session-rules",
            timeout: 10,
          },
          {
            type: "command",
            command: "node ./shims/antigravity-hook.mjs session-entrypoints",
            timeout: 10,
          },
        ],
      },
      "project-guardrails-pretool": {
        PreToolUse: [
          {
            matcher: "*",
            hooks: [
              {
                type: "command",
                command: "node ./shims/antigravity-hook.mjs pretooluse-guard",
                timeout: 10,
              },
            ],
          },
        ],
      },
    },
    null,
    2,
  )}\n`;

  copyHooksAndShim(files, srcRoot, repoRoot);

  const guardCmd = readFileSync(join(srcRoot, "commands", "guardrails.md"), "utf-8");
  files["skills/guardrails/SKILL.md"] = renderDegradedCommandSkill({
    name: "guardrails",
    description:
      "Manage per-project guardrails.json (init, check, or append context/tool rules) in .agents/guardrails.json (Antigravity skill adapted from /guardrails).",
    commandMd: guardCmd,
    scope,
  });

  return { version: manifest.version, files, sourceDir: srcRoot };
}

function buildSkillForgeFiles(repoRoot, scope) {
  const srcRoot = join(repoRoot, "plugins", "skill-forge");
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const files = {};

  files["plugin.json"] = makePluginManifestJson(manifest);
  files["hooks.json"] = `${JSON.stringify(
    {
      "skill-forge-session": {
        SessionStart: [
          {
            type: "command",
            command: "node ./shims/antigravity-hook.mjs session-skill-rules",
            timeout: 10,
          },
        ],
      },
      "skill-forge-stop": {
        Stop: [
          {
            type: "command",
            command: "node ./shims/antigravity-hook.mjs stop-skill-nudge",
            timeout: 10,
          },
        ],
      },
    },
    null,
    2,
  )}\n`;

  copyHooksAndShim(files, srcRoot, repoRoot);

  const scriptsDir = join(srcRoot, "scripts");
  if (existsSync(scriptsDir)) {
    for (const rel of walkRelativeFiles(scriptsDir)) {
      files[`scripts/${rel}`] = readFileSync(join(scriptsDir, ...rel.split("/")));
    }
  }

  const forgeCmd = readFileSync(join(srcRoot, "commands", "skill-forge.md"), "utf-8");
  const auditCmd = readFileSync(join(srcRoot, "commands", "skill-audit.md"), "utf-8");

  files["skills/skill-forge/SKILL.md"] = renderDegradedCommandSkill({
    name: "skill-forge",
    description:
      "Distill a reusable project skill into <projectRoot>/.agents/skills/<name>/SKILL.md (or ~/.agents/skills/ for cross-project skills) after multi-step work (Antigravity skill adapted from /skill-forge).",
    commandMd: forgeCmd,
    scope,
    extraTransform: (text) =>
      [
        "> **落點對齊（D-SK1）**：沉澱技能以專案級 `<projectRoot>/.agents/skills/<skill-name>/SKILL.md` 為主落點、全局 `~/.agents/skills/<skill-name>/SKILL.md` 為輔（單層扁平，`SKILL.md` 必為實體檔案）。",
        "",
        text,
      ].join("\n"),
  });

  files["skills/skill-audit/SKILL.md"] = renderDegradedCommandSkill({
    name: "skill-audit",
    description:
      "Audit skill library metadata budget, spec compliance, overlap, and description quality (Antigravity skill adapted from /skill-audit).",
    commandMd: auditCmd,
    scope,
  });

  return { version: manifest.version, files, sourceDir: srcRoot };
}

function parseSubagentSource(raw) {
  const { fm, body } = stripFrontmatter(raw);
  const lines = fm.split("\n");
  let name = "";
  let description = "";
  const tools = [];
  let inTools = false;
  for (const line of lines) {
    if (/^\s*-\s+(.+)$/.test(line) && inTools) {
      tools.push(line.replace(/^\s*-\s+/, "").trim().replace(/^["']|["']$/g, ""));
      continue;
    }
    inTools = false;
    const mName = /^name:\s*(.+)$/.exec(line);
    if (mName) {
      name = mName[1].trim().replace(/^["']|["']$/g, "");
      continue;
    }
    const mDesc = /^description:\s*(.+)$/.exec(line);
    if (mDesc) {
      description = mDesc[1].trim().replace(/^["']|["']$/g, "");
      continue;
    }
    if (/^tools:\s*$/.test(line)) {
      inTools = true;
    }
  }
  return { name, description, tools, body };
}

function buildSubagentPluginFiles(repoRoot, subagentName) {
  const srcPath = join(repoRoot, "subagents", `${subagentName}.md`);
  const raw = readFileSync(srcPath, "utf-8");
  const parsed = parseSubagentSource(raw);
  const name = parsed.name || subagentName;

  const mappedTools = [];
  const seenTools = new Set();
  for (const t of parsed.tools) {
    const mapped = Object.prototype.hasOwnProperty.call(AGY_TOOL_MAP, t) ? AGY_TOOL_MAP[t] : t;
    if (mapped && !seenTools.has(mapped)) {
      seenTools.add(mapped);
      mappedTools.push(mapped);
    }
  }

  const fmLines = [
    "---",
    `name: ${name}`,
    `description: ${JSON.stringify(parsed.description)}`,
  ];
  if (mappedTools.length > 0) {
    fmLines.push("tools:");
    for (const t of mappedTools) fmLines.push(`  - ${t}`);
  }
  fmLines.push("subagent: true");
  fmLines.push("---");

  const agentMd = `${fmLines.join("\n")}\n\n${parsed.body.trim()}\n`;
  const pluginJson = `${JSON.stringify(
    {
      name: `siltloop-agent-${name}`,
      version: "1.0.0",
      description: parsed.description || `siltloop subagent: ${name}`,
      author: { name: "siltloop contributors" },
    },
    null,
    2,
  )}\n`;

  const files = {
    "plugin.json": pluginJson,
    [`agents/${name}.md`]: agentMd,
  };
  return {
    name,
    version: "1.0.0",
    files,
    sourceSha256: hashFileMap({ [`${subagentName}.md`]: raw }),
    renderedSha256: hashFileMap(files),
  };
}

export const antigravityAdapter = {
  id: "antigravity",
  displayName: "Google Antigravity",
  tier: "tier1",
  knownComponents: [
    "memory-loop",
    "project-guardrails",
    "skill-forge",
    "cross-review",
    "doc-protocol",
    ...SUBAGENT_NAMES,
  ],
  capabilities: {
    plugins: true,
    hookEvents: ["SessionStart", "PreToolUse", "PostToolUse", "PreInvocation", "PostInvocation", "Stop"],
    hookHandlerType: "command",
    hookProtocol: "protojson_camel",
    // docs/research/subagent-hook-support.md §4.3
    hookConfigLocation: "plugin_root",
    hookTrustGate: false,
    subagentFormat: "markdown",
    skills: true,
    rulesUser: true,
    rulesProject: true,
    subagents: true,
    commands: false,
    mcp: true,
    skillPrecedence: "workspace_first",
    // docs/spec/adapter-skills-spec.md §2.1
    projectSkillsDir: ".agents/skills",
    userSkillsDir: "~/.gemini/config/skills",
    defaultSkillScope: "project",
    nativeVsAgentsPrecedence: "same",
    defaultSkillMode: "junction",
    supportsJunction: true,
    maxSkillDepth: 1,
    requiresProjectTrust: false,
  },

  detect({ homeDir = homedir(), homeExplicit = false, configRoot = null, env = process.env, projectRoot = null } = {}) {
    const probeTrace = [];
    let selectedRoot = null;
    let resolvedFrom = null;

    // S3 優先序（§8.1-3）：1. --config-root > 2. 顯式 --home > 3. 環境變數（僅存在時採用）> 4. 預設家目錄 > 5. fallback
    if (configRoot) {
      const p = resolve(configRoot);
      const exists = existsSync(p);
      probeTrace.push({ source: "cli_flag", path: p, exists, selected: true });
      selectedRoot = p;
      resolvedFrom = "cli_flag";
    }

    const defaultConfig = join(homeDir, ".gemini", "config");
    const defaultExists = existsSync(defaultConfig);

    if (!selectedRoot && homeExplicit) {
      probeTrace.push({ source: "cli_home", path: defaultConfig, exists: defaultExists, selected: true });
      selectedRoot = defaultConfig;
      resolvedFrom = "cli_home";
    }

    const envRoot = env?.ANTIGRAVITY_CONFIG_ROOT || env?.GEMINI_CONFIG_DIR || null;
    if (envRoot) {
      const p = resolve(envRoot);
      const exists = existsSync(p);
      const selected = !selectedRoot && exists;
      probeTrace.push({
        source: "env",
        key: env?.ANTIGRAVITY_CONFIG_ROOT ? "ANTIGRAVITY_CONFIG_ROOT" : "GEMINI_CONFIG_DIR",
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

    const fallbackAgy = join(homeDir, ".gemini", "antigravity");
    const fallbackExists = existsSync(fallbackAgy);
    probeTrace.push({
      source: "fallback_home",
      path: fallbackAgy,
      exists: fallbackExists,
      selected: false,
      note: "Antigravity app data root",
    });

    if (!selectedRoot) {
      // S3：環境變數指向不存在目錄時，顯示根與安裝根統一回落至預設家目錄，避免 list 與 plan 不一致
      selectedRoot = defaultConfig;
      resolvedFrom = "default_home_missing";
    }

    const installed = existsSync(selectedRoot) || (!configRoot && fallbackExists);
    const projectSkillsPath = projectRoot ? join(projectRoot, ".agents", "skills") : null;
    if (projectSkillsPath) {
      probeTrace.push({
        source: "project_skills",
        path: projectSkillsPath,
        exists: existsSync(projectSkillsPath),
        selected: false,
      });
    }

    return {
      id: "antigravity",
      installed,
      configRoot: selectedRoot,
      resolvedFrom,
      pluginsDir: join(selectedRoot, "plugins"),
      skillsDir: join(selectedRoot, "skills"),
      configJson: join(selectedRoot, "config.json"),
      ...(projectSkillsPath ? { projectSkillsDir: projectSkillsPath } : {}),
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
    const effectiveConfigRoot = configRoot ?? (detected.resolvedFrom === "env" ? detected.configRoot : null);
    const baseRoot =
      scope === "project" ? join(projectRoot, ".agents") : effectiveConfigRoot ?? join(homeDir, ".gemini", "config");
    const onlySet = only && only.length ? new Set(only) : null;
    const excludeSet = exclude && exclude.length ? new Set(exclude) : null;
    const keep = (name) => (!onlySet || onlySet.has(name)) && (!excludeSet || !excludeSet.has(name));

    const actions = [];

    if (keep("memory-loop")) {
      const built = buildMemoryLoopFiles(repoRoot, scope);
      actions.push({
        harness: "antigravity",
        scope,
        kind: "plugin",
        name: "memory-loop",
        version: built.version,
        mode: "copy",
        targetPath: join(baseRoot, "plugins", "memory-loop"),
        sourceSha256: hashDirectory(built.sourceDir),
        renderedSha256: hashFileMap(built.files),
        files: built.files,
        degraded: ["commands:/memory-add -> skill:memory-add", "commands:/memory-loop -> skill:memory-loop"],
      });
    }

    if (keep("project-guardrails")) {
      const built = buildProjectGuardrailsFiles(repoRoot, scope);
      actions.push({
        harness: "antigravity",
        scope,
        kind: "plugin",
        name: "project-guardrails",
        version: built.version,
        mode: "copy",
        targetPath: join(baseRoot, "plugins", "project-guardrails"),
        sourceSha256: hashDirectory(built.sourceDir),
        renderedSha256: hashFileMap(built.files),
        files: built.files,
        degraded: ["commands:/guardrails -> skill:guardrails"],
      });
    }

    if (keep("skill-forge")) {
      const built = buildSkillForgeFiles(repoRoot, scope);
      actions.push({
        harness: "antigravity",
        scope,
        kind: "plugin",
        name: "skill-forge",
        version: built.version,
        mode: "copy",
        targetPath: join(baseRoot, "plugins", "skill-forge"),
        sourceSha256: hashDirectory(built.sourceDir),
        renderedSha256: hashFileMap(built.files),
        files: built.files,
        degraded: ["commands:/skill-forge -> skill:skill-forge", "commands:/skill-audit -> skill:skill-audit"],
      });
    }

    for (const [skillName, skillVersion] of [
      ["cross-review", "1.2.0"],
      ["doc-protocol", "1.0.0"],
    ]) {
      if (!keep(skillName)) continue;
      const act = planSkillAction({
        adapter: this,
        scope,
        mode,
        name: skillName,
        version: skillVersion,
        sourceDir: join(repoRoot, "skills", skillName),
        homeDir,
        configRoot: effectiveConfigRoot,
        projectRoot,
        degraded: [],
      });
      if (act) actions.push(act);
    }

    for (const subName of SUBAGENT_NAMES) {
      if (!keep(subName)) continue;
      const built = buildSubagentPluginFiles(repoRoot, subName);
      actions.push({
        harness: "antigravity",
        scope,
        kind: "subagent",
        name: built.name,
        version: built.version,
        mode: "copy",
        targetPath: join(baseRoot, "plugins", `siltloop-agent-${built.name}`),
        sourceSha256: built.sourceSha256,
        renderedSha256: built.renderedSha256,
        files: built.files,
        degraded: [],
      });
    }

    return actions;
  },

  checkContract({ homeDir = homedir(), homeExplicit = false, configRoot = null, env = process.env } = {}, entries = []) {
    const checks = [];
    const root = this.detect({ homeDir, homeExplicit, configRoot, env }).configRoot;
    const cfgPath = join(root, "config.json");
    if (existsSync(cfgPath)) {
      try {
        const cfg = JSON.parse(readFileSync(cfgPath, "utf-8"));
        if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
          checks.push({ severity: "FAIL", subject: cfgPath, message: "Antigravity config.json 頂層不是物件" });
        } else {
          checks.push({ severity: "PASS", subject: cfgPath, message: "Antigravity config.json JSON 合法" });
        }
      } catch (err) {
        checks.push({ severity: "FAIL", subject: cfgPath, message: `Antigravity config.json 解析失敗：${err.message}` });
      }
    }

    const isFlatCommandList = (arr) =>
      Array.isArray(arr) &&
      arr.length > 0 &&
      arr.every((item) => item && item.type === "command" && typeof item.command === "string");

    const isGroupedMatcherList = (arr) =>
      Array.isArray(arr) &&
      arr.length > 0 &&
      arr.every((grp) => grp && typeof grp.matcher === "string" && isFlatCommandList(grp.hooks));

    for (const e of entries) {
      if (e.kind === "subagent") {
        const pj = join(e.targetPath, "plugin.json");
        const am = join(e.targetPath, "agents", `${e.name}.md`);
        if (!existsSync(pj) || !existsSync(am)) {
          checks.push({
            severity: "FAIL",
            subject: e.id,
            message: `Antigravity subagent 插件缺少 plugin.json 或 agents/${e.name}.md`,
          });
          continue;
        }
        try {
          JSON.parse(readFileSync(pj, "utf-8"));
          const md = readFileSync(am, "utf-8");
          if (!/^---\r?\n[\s\S]*?\bsubagent:\s*true\b[\s\S]*?\r?\n---/.test(md)) {
            checks.push({ severity: "FAIL", subject: e.id, message: `agents/${e.name}.md 缺少 subagent: true 前言宣告` });
          } else {
            checks.push({ severity: "PASS", subject: e.id, message: `Antigravity subagent 插件契約合法（agents/${e.name}.md）` });
          }
        } catch (err) {
          checks.push({ severity: "FAIL", subject: e.id, message: `subagent 契約檢查失敗：${err.message}` });
        }
        continue;
      }

      if (e.kind !== "plugin") continue;
      const rootHooks = join(e.targetPath, "hooks.json");
      const nestedHooks = join(e.targetPath, "hooks", "hooks.json");
      if (!existsSync(rootHooks)) {
        checks.push({ severity: "FAIL", subject: e.id, message: "原生 Antigravity 插件缺少根目錄 hooks.json" });
        continue;
      }
      if (existsSync(nestedHooks)) {
        checks.push({ severity: "WARN", subject: e.id, message: "存在多餘的 hooks/hooks.json（原生插件只讀根目錄 hooks.json）" });
      }
      try {
        const h = JSON.parse(readFileSync(rootHooks, "utf-8"));
        const groups = Object.values(h);
        let contractOk = true;
        const hasFlatSessionStart = groups.some((g) => g && isFlatCommandList(g.SessionStart));
        if (!hasFlatSessionStart) {
          contractOk = false;
          checks.push({ severity: "FAIL", subject: e.id, message: "hooks.json 的 SessionStart 不符合 Antigravity 扁平 type:\"command\" 契約" });
        }
        for (const g of groups) {
          if (g && g.PreToolUse !== undefined && !isGroupedMatcherList(g.PreToolUse)) {
            contractOk = false;
            checks.push({ severity: "FAIL", subject: e.id, message: "hooks.json 的 PreToolUse 不符合 Antigravity 分組 matcher+hooks 契約" });
          }
          if (g && g.Stop !== undefined && !isFlatCommandList(g.Stop)) {
            contractOk = false;
            checks.push({ severity: "FAIL", subject: e.id, message: "hooks.json 的 Stop 不符合 Antigravity 扁平 type:\"command\" 契約" });
          }
        }
        if (contractOk) {
          checks.push({ severity: "PASS", subject: e.id, message: "根目錄 hooks.json 符合 Antigravity 契約" });
        }
      } catch (err) {
        checks.push({ severity: "FAIL", subject: e.id, message: `hooks.json 解析失敗：${err.message}` });
      }
      const shim = join(e.targetPath, "shims", "antigravity-hook.mjs");
      if (!existsSync(shim)) {
        checks.push({ severity: "FAIL", subject: e.id, message: "缺少 shims/antigravity-hook.mjs" });
      }
    }
    return checks;
  },
};
