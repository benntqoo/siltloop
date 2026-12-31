// src/adapters/antigravity.mjs — Antigravity Adapter。
// R7：按 scope（user / project）動態渲染降級技能的 project.mjs 定位式，不再寫死用戶級路徑。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { hashDirectory, hashFileMap, walkRelativeFiles } from "../core/hash.mjs";
import { planSkillAction } from "../core/planner.mjs";

const ZCODE_LOCATOR_RE =
  /ML=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)\/hooks\/lib\/project\.mjs/g;

function locatorForScope(scope) {
  if (scope === "project") {
    return 'ML=$(node -e "process.stdout.write(require(\'path\').resolve(\'.agents\',\'plugins\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\'))")';
  }
  return 'ML=$(node -e "process.stdout.write(require(\'path\').join(require(\'os\').homedir(),\'.gemini\',\'config\',\'plugins\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\'))")';
}

function stripFrontmatter(md) {
  const norm = md.replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(norm);
  if (!m) return { fm: "", body: norm };
  return { fm: m[1], body: m[2] };
}

function renderDegradedCommandSkill({ name, description, commandMd, scope }) {
  const { body } = stripFrontmatter(commandMd);
  const adapted = body
    .replace(ZCODE_LOCATOR_RE, locatorForScope(scope))
    .replace(/\$ARGUMENTS/g, "<使用者提供的參數或內容>");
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

function buildMemoryLoopFiles(repoRoot, scope) {
  const srcRoot = join(repoRoot, "plugins", "memory-loop");
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const files = {};

  files["plugin.json"] = `${JSON.stringify(
    {
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      author: manifest.author,
    },
    null,
    2,
  )}\n`;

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

  const hooksDir = join(srcRoot, "hooks");
  for (const rel of walkRelativeFiles(hooksDir)) {
    if (rel === "hooks.json") continue;
    files[`hooks/${rel}`] = readFileSync(join(hooksDir, ...rel.split("/")));
  }

  files["shims/antigravity-hook.mjs"] = readFileSync(
    join(repoRoot, "src", "shims", "antigravity-hook.mjs"),
    "utf-8",
  );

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

export const antigravityAdapter = {
  id: "antigravity",
  displayName: "Google Antigravity",
  tier: "tier1",
  knownComponents: ["memory-loop", "cross-review"],
  capabilities: {
    plugins: true,
    hookEvents: ["SessionStart", "PreToolUse", "PostToolUse", "PreInvocation", "PostInvocation", "Stop"],
    hookHandlerType: "command",
    hookProtocol: "protojson_camel",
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
      const sourceSha256 = hashDirectory(built.sourceDir);
      const renderedSha256 = hashFileMap(built.files);
      actions.push({
        harness: "antigravity",
        scope,
        kind: "plugin",
        name: "memory-loop",
        version: built.version,
        mode: "copy",
        targetPath: join(baseRoot, "plugins", "memory-loop"),
        sourceSha256,
        renderedSha256,
        files: built.files,
        degraded: ["commands:/memory-add -> skill:memory-add", "commands:/memory-loop -> skill:memory-loop"],
      });
    }

    if (keep("cross-review")) {
      const act = planSkillAction({
        adapter: this,
        scope,
        mode,
        name: "cross-review",
        version: "1.2.0",
        sourceDir: join(repoRoot, "skills", "cross-review"),
        homeDir,
        configRoot: effectiveConfigRoot,
        projectRoot,
        degraded: [],
      });
      if (act) actions.push(act);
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

    for (const e of entries) {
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
        const hasFlatSessionStart = groups.some(
          (g) => g && Array.isArray(g.SessionStart) && g.SessionStart.every((item) => item && item.type === "command" && typeof item.command === "string"),
        );
        if (!hasFlatSessionStart) {
          checks.push({ severity: "FAIL", subject: e.id, message: "hooks.json 的 SessionStart 不符合 Antigravity 扁平 type:\"command\" 契約" });
        } else {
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
