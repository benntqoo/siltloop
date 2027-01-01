// src/adapters/minimax.mjs — MiniMax Code Adapter（M4：全組件 3 插件＋2 技能＋4 子代理、capabilities 全欄、Local Plugin V1 契約）。
// 依據 docs/spec/adapter-skills-spec.md §2 & §3.2、docs/research/subagent-hook-support.md §1/§2/§4，
// 並對齊 MiniMax Code Desktop Local Plugin V1 契約（.minimax-plugin/plugin.json、hooks/hooks.json、agents/<name>.md）。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { inspectConfigRoot } from "../core/fs-ops.mjs";
import { hashDirectory, hashFileMap, walkRelativeFiles } from "../core/hash.mjs";
import { planSkillAction, resolveSkillTargetDir } from "../core/planner.mjs";
import { ZCODE_TO_MINIMAX_TOOLS } from "../shims/minimax-hook.mjs";
import { STANDARD_SKILLS } from "./skills-adapter.mjs";

const SUBAGENT_NAMES = ["implementer", "researcher", "spec-reviewer", "standards-reviewer"];
const ZCODE_ML_LOCATOR_RE =
  /ML=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)\/hooks\/lib\/project\.mjs/g;
const ZCODE_SF_LOCATOR_RE =
  /SF=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)/g;

// 合法的最小 1x1 透明 PNG（67 bytes，符合 MiniMax Local Plugin V1 必填 icon.png 與魔術位元組校驗）
const MINIMAL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const VALID_MINIMAX_CATEGORIES = new Set([
  "Office",
  "Studio",
  "Design & Sites",
  "Code",
  "Business",
  "Sales",
  "Productivity",
  "Tools",
  "Science & Healthcare",
  "Education",
  "Other",
]);

const VALID_MINIMAX_EVENTS = new Set([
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

const PLUGIN_NAME_RE = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
const AGENT_STEM_RE = /^[a-z][a-z0-9_-]*$/;

function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return { exists: false, data: null, error: null };
  try {
    const data = JSON.parse(readFileSync(filePath, "utf-8"));
    return { exists: true, data, error: null };
  } catch (err) {
    return { exists: true, data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

function isValidImageFile(filePath) {
  if (!existsSync(filePath)) return false;
  try {
    const buf = readFileSync(filePath);
    if (buf.length < 8) return false;
    if (buf.subarray(0, 8).equals(PNG_MAGIC)) return true;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true; // JPEG
    if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function jsSingleQuote(str) {
  return `'${String(str).replace(/\\/g, "/").replace(/'/g, "\\'")}'`;
}

function isSafeRelPath(rel) {
  if (typeof rel !== "string" || !rel.trim()) return false;
  if (rel.startsWith("/") || rel.startsWith("\\") || /^[A-Za-z]:/.test(rel)) return false;
  const parts = rel.split(/[\\/]/);
  return !parts.some((seg) => seg === "" || seg === "." || seg === "..");
}

function extractFrontmatterTools(fm) {
  const tools = [];
  const lines = fm.split("\n");
  let inTools = false;
  for (const line of lines) {
    if (inTools) {
      const mItem = /^\s+-\s+(.+)$/.exec(line);
      if (mItem) {
        tools.push(mItem[1].trim().replace(/^["']|["']$/g, ""));
        continue;
      }
      if (/^\s*$/.test(line)) continue;
      inTools = false;
    }
    const mInline = /^tools:\s*\[([^\]]*)\]\s*$/.exec(line);
    if (mInline) {
      for (const rawItem of mInline[1].split(",")) {
        const item = rawItem.trim().replace(/^["']|["']$/g, "");
        if (item) tools.push(item);
      }
      continue;
    }
    if (/^tools:\s*$/.test(line)) {
      inTools = true;
    }
  }
  return tools;
}

function mlLocatorForScope(scope, { baseRoot = null, customRoot = false } = {}) {
  if (scope === "project") {
    return 'ML=$(node -e "const fs=require(\'fs\'),p=require(\'path\');let d=process.cwd();for(;;){const c=p.join(d,\'.minimax\',\'plugins\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\');if(fs.existsSync(c)){process.stdout.write(c);break}const u=p.dirname(d);if(u===d){process.stdout.write(p.resolve(\'.minimax\',\'plugins\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\'));break}d=u}")';
  }
  const extra = customRoot && baseRoot ? `${jsSingleQuote(baseRoot)},` : "";
  return `ML=$(node -e "const fs=require('fs'),os=require('os'),p=require('path');const rs=[${extra}process.env.MINIMAX_DATA_DIR,process.env.MAVIS_DATA_DIR,p.join(os.homedir(),'.minimax')].filter(Boolean);const f=rs.map(r=>p.join(r,'plugins','memory-loop','hooks','lib','project.mjs')).find(c=>fs.existsSync(c));process.stdout.write(f||p.join(rs[0],'plugins','memory-loop','hooks','lib','project.mjs'))")`;
}

function sfLocatorForScope(scope, { baseRoot = null, customRoot = false } = {}) {
  if (scope === "project") {
    return 'SF=$(node -e "const fs=require(\'fs\'),p=require(\'path\');let d=process.cwd();for(;;){const c=p.join(d,\'.minimax\',\'plugins\',\'skill-forge\');if(fs.existsSync(c)){process.stdout.write(c);break}const u=p.dirname(d);if(u===d){process.stdout.write(p.resolve(\'.minimax\',\'plugins\',\'skill-forge\'));break}d=u}")';
  }
  const extra = customRoot && baseRoot ? `${jsSingleQuote(baseRoot)},` : "";
  return `SF=$(node -e "const fs=require('fs'),os=require('os'),p=require('path');const rs=[${extra}process.env.MINIMAX_DATA_DIR,process.env.MAVIS_DATA_DIR,p.join(os.homedir(),'.minimax')].filter(Boolean);const f=rs.map(r=>p.join(r,'plugins','skill-forge')).find(c=>fs.existsSync(c));process.stdout.write(f||p.join(rs[0],'plugins','skill-forge'))")`;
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
    `> 本技能由 \`siltloop\` 的 \`/${name}\` 命令自動降級適配至 MiniMax Code（Local Plugin V1 無靜態命令檔介面，改以插件技能提供；scope=${scope}）。`,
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
  files["shims/minimax-hook.mjs"] = readFileSync(
    join(repoRoot, "src", "shims", "minimax-hook.mjs"),
    "utf-8",
  );
}

function makeMinimaxHookCommand(hookName, timeout = 5) {
  return {
    type: "command",
    command: `node "\${PLUGIN_ROOT}/shims/minimax-hook.mjs" ${hookName}`,
    commandWindows: `node "\${PLUGIN_ROOT}\\shims\\minimax-hook.mjs" ${hookName}`,
    timeout,
  };
}

function makeMinimaxManifestJson({
  name,
  displayName,
  version,
  description,
  author,
  exampleQueries,
  skills = [],
  agents = undefined,
  hooks = undefined,
}) {
  const authorStr =
    typeof author === "string"
      ? author
      : author && typeof author.name === "string"
        ? author.name
        : "siltloop contributors";
  const doc = {
    schemaVersion: 1,
    name,
    displayName,
    version,
    description,
    author: authorStr,
    icon: "icon.png",
    category: "Code",
    exampleQueries,
    apps: [],
    mcpServers: [],
    skills,
  };
  if (Array.isArray(agents) && agents.length > 0) doc.agents = agents;
  if (Array.isArray(hooks) && hooks.length > 0) doc.hooks = hooks;
  return `${JSON.stringify(doc, null, 2)}\n`;
}

function buildMemoryLoopFiles(repoRoot, scope, locatorOpts = {}) {
  const srcRoot = join(repoRoot, "plugins", "memory-loop");
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const files = {};

  files[".minimax-plugin/plugin.json"] = makeMinimaxManifestJson({
    name: "memory-loop",
    displayName: "Memory Loop",
    version: manifest.version,
    description: manifest.description,
    author: manifest.author,
    exampleQueries: [
      "Record a durable project fact into .agents/memory/inbox/ using memory-add.",
      "Distill pending memory candidates into MEMORY.md using memory-loop.",
    ],
    skills: ["skills/memory-add/SKILL.md", "skills/memory-loop/SKILL.md"],
    hooks: ["hooks/hooks.json"],
  });
  files["icon.png"] = MINIMAL_PNG;
  files["hooks/hooks.json"] = `${JSON.stringify(
    {
      hooks: {
        SessionStart: [
          {
            matcher: "startup|resume|clear|compact",
            hooks: [makeMinimaxHookCommand("recall-memory", 5)],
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
      "Write a durable project fact candidate into .agents/memory/inbox/ at task close-out (MiniMax Code skill adapted from /memory-add).",
    commandMd: addCmd,
    scope,
    locatorOpts,
  });
  files["skills/memory-loop/SKILL.md"] = renderDegradedCommandSkill({
    name: "memory-loop",
    description:
      "Distill .agents/memory/inbox/ candidates into MEMORY.md with --dry-run confirmation, or run status/audit/search/archive/view (MiniMax Code skill adapted from /memory-loop).",
    commandMd: loopCmd,
    scope,
    locatorOpts,
  });

  return { version: manifest.version, files, sourceDir: srcRoot };
}

function buildProjectGuardrailsFiles(repoRoot, scope) {
  const srcRoot = join(repoRoot, "plugins", "project-guardrails");
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const files = {};

  files[".minimax-plugin/plugin.json"] = makeMinimaxManifestJson({
    name: "project-guardrails",
    displayName: "Project Guardrails",
    version: manifest.version,
    description: manifest.description,
    author: manifest.author,
    exampleQueries: [
      "Initialize or check .agents/guardrails.json rules using guardrails.",
    ],
    skills: ["skills/guardrails/SKILL.md"],
    hooks: ["hooks/hooks.json"],
  });
  files["icon.png"] = MINIMAL_PNG;
  files["hooks/hooks.json"] = `${JSON.stringify(
    {
      hooks: {
        SessionStart: [
          {
            matcher: "startup|resume|clear|compact",
            hooks: [
              makeMinimaxHookCommand("session-rules", 5),
              makeMinimaxHookCommand("session-entrypoints", 5),
            ],
          },
        ],
        PreToolUse: [
          {
            hooks: [makeMinimaxHookCommand("pretooluse-guard", 5)],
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
      "Manage per-project guardrails.json (init, check, or append context/tool rules) in .agents/guardrails.json (MiniMax Code skill adapted from /guardrails).",
    commandMd: guardCmd,
    scope,
    extraTransform: (text) =>
      [
        "> **MiniMax Code 工具名說明**：本插件的 `minimax-hook.mjs` shim 會自動將 MiniMax 小寫原生工具名（`bash` / `write` / `edit` / `read` / `grep` / `glob` / `web_fetch`）正規化為標準規則工具名（`Bash` / `Write` / `Edit` / `Read` / `Grep` / `Glob` / `WebFetch`），並保留原名一併比對；因此 `.agents/guardrails.json` 的 `rules[].tool` 寫標準名或小寫原名皆可生效。",
        "",
        text,
      ].join("\n"),
  });

  return { version: manifest.version, files, sourceDir: srcRoot };
}

function buildSkillForgeFiles(repoRoot, scope, locatorOpts = {}) {
  const srcRoot = join(repoRoot, "plugins", "skill-forge");
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const files = {};

  files[".minimax-plugin/plugin.json"] = makeMinimaxManifestJson({
    name: "skill-forge",
    displayName: "Skill Forge",
    version: manifest.version,
    description: manifest.description,
    author: manifest.author,
    exampleQueries: [
      "Distill a reusable project skill into .agents/skills/ using skill-forge.",
      "Audit skill library metadata budget and overlap using skill-audit.",
    ],
    skills: ["skills/skill-forge/SKILL.md", "skills/skill-audit/SKILL.md"],
    hooks: ["hooks/hooks.json"],
  });
  files["icon.png"] = MINIMAL_PNG;
  files["hooks/hooks.json"] = `${JSON.stringify(
    {
      hooks: {
        SessionStart: [
          {
            matcher: "compact|clear",
            hooks: [makeMinimaxHookCommand("session-skill-rules", 5)],
          },
        ],
        PostToolUse: [
          {
            hooks: [makeMinimaxHookCommand("posttooluse-signal", 5)],
          },
        ],
        Stop: [
          {
            hooks: [makeMinimaxHookCommand("stop-skill-nudge", 8)],
          },
        ],
      },
    },
    null,
    2,
  )}\n`;

  copyHooksAndShim(files, srcRoot, repoRoot);

  // 僅於 MiniMax 渲染態覆寫 skill-forge 鉤子落點（D-SK1：.agents/skills），不動 ZCode 共用來源檔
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
  if (files["hooks/stop-skill-nudge.mjs"]) {
    files["hooks/stop-skill-nudge.mjs"] = Buffer.from(
      files["hooks/stop-skill-nudge.mjs"]
        .toString("utf-8")
        .replace(
          /\/SKILL\\\.md\|\\\.zcode\[\\\\\/\]\(\?:skills\|commands\)\|/g,
          "/SKILL\\.md|\\.(?:agents|minimax|zcode)[\\\\/](?:skills|commands)|",
        )
        .replace(
          /const commandsDirForMsg = join\(target\.root,\s*"\.zcode",\s*"commands"\)\.replace\(\/\\\\\/g,\s*"\/"\);/,
          'const commandsDirForMsg = join(target.root, ".agents", "skills").replace(/\\\\/g, "/");',
        )
        .replace(/~\/\.zcode\/skills\//g, "~/.agents/skills/")
        .replace(
          /若这条东西只会在用户明确下令时才跑（多步、有副作用），改写成命令 `"\s*\+\s*\n\s*commandsDirForMsg\s*\+\s*"\/<kebab-name>\.md` —— 命令只能人调，不占 skill 清单预算。/,
          '若这条东西只会在用户明确下令时才跑（多步、有副作用），仍写入 `" + commandsDirForMsg + "/<kebab-name>/SKILL.md` 并在 frontmatter 注明仅手动触发。',
        ),
      "utf-8",
    );
  }

  const scriptsDir = join(srcRoot, "scripts");
  if (existsSync(scriptsDir)) {
    for (const rel of walkRelativeFiles(scriptsDir)) {
      files[`scripts/${rel}`] = readFileSync(join(scriptsDir, ...rel.split("/")));
    }
  }

  const adaptSkillForgeDoc = (text) =>
    text
      .replace(/~\/\.zcode\/skills\/?/g, (m) => (m.endsWith("/") ? "~/.agents/skills/" : "~/.agents/skills"))
      .replace(/\.zcode\/skills\/?/g, (m) => (m.endsWith("/") ? ".agents/skills/" : ".agents/skills"))
      .replace(
        /\.zcode\/commands\/<name>\.md/g,
        ".agents/skills/<name>/SKILL.md（MiniMax Local Plugin V1 无静态命令档，改写为手动触发 skill）",
      )
      .replace(/\.zcode\/commands\/?/g, ".agents/skills/")
      .replace(/~\/\.zcode\/cli\/config\.json/g, "~/.minimax/config.yaml（ZCode 专用预算配置项在 MiniMax Code 不适用）");

  const forgeCmd = readFileSync(join(srcRoot, "commands", "skill-forge.md"), "utf-8");
  const auditCmd = readFileSync(join(srcRoot, "commands", "skill-audit.md"), "utf-8");

  files["skills/skill-forge/SKILL.md"] = renderDegradedCommandSkill({
    name: "skill-forge",
    description:
      "Distill a reusable project skill into <projectRoot>/.agents/skills/<name>/SKILL.md (or ~/.agents/skills/ for cross-project skills) after multi-step work (MiniMax Code skill adapted from /skill-forge).",
    commandMd: forgeCmd,
    scope,
    locatorOpts,
    extraTransform: (text) =>
      [
        "> **落點對齊（D-SK1）**：沉澱技能以專案級 `<projectRoot>/.agents/skills/<skill-name>/SKILL.md` 為主落點、全局 `~/.agents/skills/<skill-name>/SKILL.md` 為輔（單層扁平，`SKILL.md` 必為實體檔案）。",
        "",
        adaptSkillForgeDoc(text),
      ].join("\n"),
  });

  files["skills/skill-audit/SKILL.md"] = renderDegradedCommandSkill({
    name: "skill-audit",
    description:
      "Audit skill library metadata budget, spec compliance, overlap, and description quality (MiniMax Code skill adapted from /skill-audit).",
    commandMd: auditCmd,
    scope,
    locatorOpts,
    extraTransform: adaptSkillForgeDoc,
  });

  return { version: manifest.version, files, sourceDir: srcRoot };
}

function parseSubagentSource(raw) {
  const { fm, body } = stripFrontmatter(raw);
  const lines = fm.split("\n");
  let name = "";
  let description = "";
  const tools = [];
  const droppedFields = [];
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
      continue;
    }
    const mOther = /^([A-Za-z0-9_-]+):\s*/.exec(line);
    if (mOther) {
      droppedFields.push(mOther[1]);
    }
  }
  return { name, description, tools, droppedFields, body };
}

function titleCaseName(kebab) {
  return kebab
    .split("-")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

export function translateSubagentToolsForMinimax(rawTools = []) {
  const mappedTools = [];
  const seenTools = new Set();
  const degraded = [];
  for (const t of rawTools) {
    if (Object.prototype.hasOwnProperty.call(ZCODE_TO_MINIMAX_TOOLS, t)) {
      const mapped = ZCODE_TO_MINIMAX_TOOLS[t];
      if (!mapped || mapped.length === 0) {
        degraded.push(`tools:${t} dropped (no MiniMax native tools[] equivalent)`);
        continue;
      }
      for (const m of mapped) {
        if (!seenTools.has(m)) {
          seenTools.add(m);
          mappedTools.push(m);
        }
      }
    } else if (t) {
      const lower = t.toLowerCase();
      if (lower === "task" || lower === "agent") {
        degraded.push(`tools:${t} dropped (forbidden in MiniMax subagent tools[])`);
        continue;
      }
      if (!seenTools.has(lower)) {
        seenTools.add(lower);
        mappedTools.push(lower);
      }
    }
  }
  return { mappedTools, degraded };
}

function buildSubagentPluginFiles(repoRoot, subagentName) {
  const srcPath = join(repoRoot, "subagents", `${subagentName}.md`);
  const raw = readFileSync(srcPath, "utf-8");
  const parsed = parseSubagentSource(raw);
  const name = parsed.name || subagentName;

  const { mappedTools, degraded } = translateSubagentToolsForMinimax(parsed.tools);
  for (const f of parsed.droppedFields) {
    degraded.push(`frontmatter:${f} dropped`);
  }

  const displayName = titleCaseName(name);
  const fmLines = [
    "---",
    `name: ${name}`,
    `description: ${JSON.stringify(parsed.description)}`,
  ];
  if (mappedTools.length > 0) {
    fmLines.push("tools:");
    for (const t of mappedTools) fmLines.push(`  - ${t}`);
  }
  fmLines.push("x-mavis:");
  fmLines.push(`  displayName: ${displayName}`);
  fmLines.push("---");

  const agentMd = `${fmLines.join("\n")}\n\n${parsed.body.trim()}\n`;
  const pluginName = `siltloop-agent-${name}`;
  const pluginJson = makeMinimaxManifestJson({
    name: pluginName,
    displayName: `Siltloop ${displayName}`,
    version: "1.0.0",
    description: parsed.description || `siltloop subagent: ${name}`,
    author: "siltloop contributors",
    exampleQueries: [`Delegate a task to ${pluginName}:${name}.`],
    skills: [],
    agents: [`agents/${name}.md`],
  });

  const files = {
    ".minimax-plugin/plugin.json": pluginJson,
    "icon.png": MINIMAL_PNG,
    [`agents/${name}.md`]: agentMd,
  };
  return {
    name,
    pluginName,
    version: "1.0.0",
    files,
    degraded,
    sourceSha256: hashFileMap({ [`${subagentName}.md`]: raw }),
    renderedSha256: hashFileMap(files),
  };
}

function validateMinimaxManifest(manifestPath, subject) {
  const checks = [];
  const loaded = readJsonSafe(manifestPath);
  if (!loaded.exists) {
    checks.push({ severity: "FAIL", subject, message: "缺少 .minimax-plugin/plugin.json" });
    return { checks, manifest: null };
  }
  if (loaded.error || !loaded.data || typeof loaded.data !== "object" || Array.isArray(loaded.data)) {
    checks.push({
      severity: "FAIL",
      subject,
      message: `.minimax-plugin/plugin.json 解析失敗或非物件${loaded.error ? `：${loaded.error}` : ""}`,
    });
    return { checks, manifest: null };
  }
  const m = loaded.data;
  const problems = [];
  if (m.schemaVersion !== 1) problems.push("schemaVersion 必須為 1");
  if (typeof m.name !== "string" || !PLUGIN_NAME_RE.test(m.name)) problems.push("name 不符合 MiniMax 命名規則");
  if (m.displayName !== undefined && (typeof m.displayName !== "string" || !m.displayName.trim())) {
    problems.push("displayName 必須為非空字串");
  }
  if (typeof m.version !== "string" || !/^\d+\.\d+\.\d+/.test(m.version)) problems.push("version 非 SemVer");
  if (typeof m.description !== "string" || !m.description.trim()) problems.push("缺少 description");
  if (typeof m.author !== "string" || !m.author.trim()) problems.push("author 必須為非空字串");
  if (typeof m.icon !== "string" || !m.icon.trim()) problems.push("缺少 icon");
  if (typeof m.category !== "string" || !VALID_MINIMAX_CATEGORIES.has(m.category)) problems.push("category 非允許值");
  if (!Array.isArray(m.exampleQueries) || m.exampleQueries.length === 0 || m.exampleQueries.some((q) => typeof q !== "string" || !q.trim())) {
    problems.push("exampleQueries 必須為非空字串陣列");
  }
  if (!Array.isArray(m.apps)) problems.push("缺少 apps 陣列");
  if (!Array.isArray(m.mcpServers)) problems.push("缺少 mcpServers 陣列");
  if (!Array.isArray(m.skills)) problems.push("缺少 skills 陣列");

  if (problems.length > 0) {
    checks.push({
      severity: "FAIL",
      subject,
      message: `.minimax-plugin/plugin.json 不符 Local Plugin V1 契約：${problems.join("；")}`,
    });
    return { checks, manifest: null };
  }
  return { checks, manifest: m };
}

function validateMinimaxHooksJson(hooksPath, subject, pluginRoot = null) {
  const checks = [];
  const loaded = readJsonSafe(hooksPath);
  if (!loaded.exists) {
    checks.push({ severity: "FAIL", subject, message: "缺少 hooks/hooks.json" });
    return checks;
  }
  if (loaded.error || !loaded.data || typeof loaded.data !== "object" || Array.isArray(loaded.data)) {
    checks.push({
      severity: "FAIL",
      subject,
      message: `hooks/hooks.json 解析失敗或非物件${loaded.error ? `：${loaded.error}` : ""}`,
    });
    return checks;
  }
  const hooksObj = loaded.data.hooks;
  if (!hooksObj || typeof hooksObj !== "object" || Array.isArray(hooksObj)) {
    checks.push({ severity: "FAIL", subject, message: "hooks/hooks.json 缺少 hooks 物件" });
    return checks;
  }

  let handlerCount = 0;
  for (const [ev, groups] of Object.entries(hooksObj)) {
    if (!VALID_MINIMAX_EVENTS.has(ev)) {
      checks.push({ severity: "FAIL", subject, message: `hooks/hooks.json 含不支援事件：${ev}` });
      return checks;
    }
    if (!Array.isArray(groups)) {
      checks.push({ severity: "FAIL", subject, message: `hooks/hooks.json 事件 ${ev} 必須為陣列` });
      return checks;
    }
    for (const grp of groups) {
      if (!grp || typeof grp !== "object" || !Array.isArray(grp.hooks) || grp.hooks.length === 0) {
        checks.push({ severity: "FAIL", subject, message: `hooks/hooks.json 事件 ${ev} 含無效分組` });
        return checks;
      }
      for (const h of grp.hooks) {
        handlerCount += 1;
        if (!h || h.type !== "command" || typeof h.command !== "string" || !h.command.trim()) {
          checks.push({ severity: "FAIL", subject, message: `hooks/hooks.json 事件 ${ev} 必須為 type:"command" 且含非空 command` });
          return checks;
        }
        if (typeof h.commandWindows !== "string" || !h.commandWindows.trim()) {
          checks.push({ severity: "FAIL", subject, message: `hooks/hooks.json 事件 ${ev} 缺少 Windows 可移植 commandWindows` });
          return checks;
        }
        if (h.timeout !== undefined && (!Number.isInteger(h.timeout) || h.timeout < 1 || h.timeout > 10)) {
          checks.push({ severity: "FAIL", subject, message: `hooks/hooks.json 事件 ${ev} timeout 必須為 1–10 秒整數` });
          return checks;
        }
        if (pluginRoot) {
          const mShim = /minimax-hook\.mjs["']?\s+([A-Za-z0-9_-]+)/.exec(h.command);
          if (mShim) {
            const hookScript = join(pluginRoot, "hooks", `${mShim[1]}.mjs`);
            if (!existsSync(hookScript)) {
              checks.push({
                severity: "FAIL",
                subject,
                message: `hooks/hooks.json 事件 ${ev} 引用不存在的鉤子腳本：hooks/${mShim[1]}.mjs`,
              });
              return checks;
            }
          }
        }
      }
    }
  }
  if (handlerCount === 0) {
    checks.push({ severity: "FAIL", subject, message: "hooks/hooks.json 未宣告任何可執行處理器" });
    return checks;
  }
  checks.push({ severity: "PASS", subject, message: `MiniMax Local Plugin V1 hooks/hooks.json 契約合法（${handlerCount} 條 command 處理器）` });
  return checks;
}

export const minimaxAdapter = {
  id: "minimax",
  displayName: "MiniMax Code",
  tier: "tier1",
  knownComponents: [
    "memory-loop",
    "project-guardrails",
    "skill-forge",
    ...STANDARD_SKILLS.map((s) => s.name),
    ...SUBAGENT_NAMES,
  ],
  capabilities: {
    plugins: true,
    hookEvents: [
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
    ],
    hookHandlerType: "command",
    hookProtocol: "claude_snake_json",
    // docs/research/subagent-hook-support.md §4.3
    hookConfigLocation: "hooks_json",
    hookTrustGate: false,
    subagentFormat: "markdown",
    skills: true,
    rulesUser: true,
    rulesProject: true,
    subagents: true,
    commands: false,
    mcp: true,
    skillPrecedence: "workspace_first",
    // docs/spec/adapter-skills-spec.md §2.1 & §2.2
    projectSkillsDir: ".agents/skills",
    nativeProjectSkillsDir: ".minimax/skills",
    userSkillsDir: "~/.agents/skills",
    defaultSkillScope: "project",
    nativeVsAgentsPrecedence: "native_first",
    defaultSkillMode: "junction",
    supportsJunction: "unverified",
    maxSkillDepth: 1,
    requiresProjectTrust: false,
  },

  detect({ homeDir = homedir(), homeExplicit = false, configRoot = null, env = process.env, projectRoot = null } = {}) {
    const probeTrace = [];
    let selectedRoot = null;
    let resolvedFrom = null;

    // 優先序：1. --config-root > 2. 顯式 --home > 3. 環境變數（MINIMAX_DATA_DIR / MAVIS_DATA_DIR，存在才採用）> 4. 預設家目錄 > 5. default_home_missing
    if (configRoot) {
      const p = resolve(configRoot);
      const exists = existsSync(p);
      probeTrace.push({ source: "cli_flag", path: p, exists, selected: true });
      selectedRoot = p;
      resolvedFrom = "cli_flag";
    }

    const defaultConfig = join(homeDir, ".minimax");
    const defaultExists = existsSync(defaultConfig);

    if (!selectedRoot && homeExplicit) {
      probeTrace.push({ source: "cli_home", path: defaultConfig, exists: defaultExists, selected: true });
      selectedRoot = defaultConfig;
      resolvedFrom = "cli_home";
    }

    for (const key of ["MINIMAX_DATA_DIR", "MAVIS_DATA_DIR"]) {
      const val = env?.[key];
      if (typeof val !== "string" || !val.trim()) continue;
      const p = resolve(val.trim());
      const exists = existsSync(p);
      const selected = !selectedRoot && exists;
      probeTrace.push({
        source: "env",
        key,
        path: p,
        exists,
        selected,
        ...(!exists ? { note: "env path does not exist, trying next candidate" } : {}),
      });
      if (selected) {
        selectedRoot = p;
        resolvedFrom = "env";
        break;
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
      probeTrace.push({
        source: "user_skills",
        path: userSkillsPath,
        exists: existsSync(userSkillsPath),
        selected: false,
      });
    }
    if (projectSkillsPath) {
      probeTrace.push({
        source: "project_skills",
        path: projectSkillsPath,
        exists: existsSync(projectSkillsPath),
        selected: false,
      });
    }

    // MiniMax 子代理採 Local Plugin V1 Agent-only 封裝（plugins/siltloop-agent-<name>/），不設獨立 agentsDir
    const pluginsDir = join(selectedRoot, "plugins");
    probeTrace.push({
      source: "user_plugins",
      path: pluginsDir,
      exists: existsSync(pluginsDir),
      selected: false,
    });

    const rootInfo = inspectConfigRoot(selectedRoot);
    const installed = rootInfo.exists;
    return {
      id: "minimax",
      installed,
      installState: rootInfo.installState,
      configRoot: selectedRoot,
      resolvedConfigRoot: rootInfo.resolvedConfigRoot,
      isLink: rootInfo.isLink,
      resolvedFrom,
      pluginsDir,
      skillsDir: userSkillsPath,
      nativeSkillsDir: join(selectedRoot, "skills"),
      configYaml: join(selectedRoot, "config.yaml"),
      hooksJson: join(selectedRoot, "hooks.json"),
      ...(projectSkillsPath ? { projectSkillsDir: projectSkillsPath } : {}),
      ...(projectRoot
        ? {
            projectPluginsDir: join(projectRoot, ".minimax", "plugins"),
            projectHooksJson: join(projectRoot, ".minimax", "hooks.json"),
          }
        : {}),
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
    const baseRoot = scope === "project" ? join(projectRoot, ".minimax") : detected.configRoot;
    const locatorOpts = {
      baseRoot,
      customRoot: scope === "user" && (detected.resolvedFrom === "cli_flag" || detected.resolvedFrom === "cli_home"),
    };
    const onlySet = only && only.length ? new Set(only) : null;
    const excludeSet = exclude && exclude.length ? new Set(exclude) : null;
    const keep = (name) => (!onlySet || onlySet.has(name)) && (!excludeSet || !excludeSet.has(name));

    const actions = [];

    // 1. 3 Plugins（memory-loop / project-guardrails / skill-forge）
    if (keep("memory-loop")) {
      const built = buildMemoryLoopFiles(repoRoot, scope, locatorOpts);
      actions.push({
        harness: "minimax",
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
        harness: "minimax",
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
      const built = buildSkillForgeFiles(repoRoot, scope, locatorOpts);
      actions.push({
        harness: "minimax",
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

    // 2. 2 Standalone Skills（共享 .agents/skills 與 ~/.agents/skills，遵守 D-SK1 / D-SK4 / D-SK5）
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

    // 3. 4 Subagents（MiniMax Local Plugin V1 Agent-only packages：plugins/siltloop-agent-<name>/）
    for (const subName of SUBAGENT_NAMES) {
      if (!keep(subName)) continue;
      const built = buildSubagentPluginFiles(repoRoot, subName);
      actions.push({
        harness: "minimax",
        scope,
        kind: "subagent",
        name: built.name,
        version: built.version,
        mode: "copy",
        targetPath: join(baseRoot, "plugins", built.pluginName),
        sourceSha256: built.sourceSha256,
        renderedSha256: built.renderedSha256,
        files: built.files,
        degraded: built.degraded,
      });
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

    // 1. 宿主層唯讀核查：用戶級與專案級 hooks.json（若存在則驗證 JSON 合法性）
    const userHooksLoaded = readJsonSafe(det.hooksJson);
    if (userHooksLoaded.exists) {
      if (userHooksLoaded.error || !userHooksLoaded.data || typeof userHooksLoaded.data !== "object" || Array.isArray(userHooksLoaded.data)) {
        checks.push({
          severity: "FAIL",
          subject: det.hooksJson,
          message: `MiniMax 用戶級 hooks.json 解析失敗或非物件${userHooksLoaded.error ? `：${userHooksLoaded.error}` : ""}`,
        });
      } else if (userHooksLoaded.data.enabled !== true) {
        checks.push({
          severity: "WARN",
          subject: det.hooksJson,
          message: 'MiniMax 用戶級 hooks.json 缺少 "enabled": true，用戶級鉤子將不會觸發',
        });
      } else {
        checks.push({
          severity: "PASS",
          subject: det.hooksJson,
          message: "MiniMax 用戶級 hooks.json 合法且已啟用",
        });
      }
    }

    if (det.projectHooksJson) {
      const projHooksLoaded = readJsonSafe(det.projectHooksJson);
      if (projHooksLoaded.exists) {
        if (projHooksLoaded.error || !projHooksLoaded.data || typeof projHooksLoaded.data !== "object" || Array.isArray(projHooksLoaded.data)) {
          checks.push({
            severity: "FAIL",
            subject: det.projectHooksJson,
            message: `MiniMax 專案級 hooks.json 解析失敗或非物件${projHooksLoaded.error ? `：${projHooksLoaded.error}` : ""}`,
          });
        } else {
          checks.push({
            severity: "PASS",
            subject: det.projectHooksJson,
            message: "MiniMax 專案級 hooks.json JSON 合法（需於 Settings → Hooks → Project 開啟）",
          });
        }
      }
    }

    // 2. 已安裝條目契約檢查
    for (const e of entries) {
      if (e.kind === "skill") {
        if (existsSync(join(e.targetPath, "SKILL.md"))) {
          checks.push({
            severity: "PASS",
            subject: e.id,
            message: `MiniMax Code 技能契約合規（${e.mode}）`,
          });
        } else {
          checks.push({
            severity: "FAIL",
            subject: e.id,
            message: "缺少 SKILL.md",
          });
        }
        continue;
      }

      if (e.kind === "subagent") {
        const manifestPath = join(e.targetPath, ".minimax-plugin", "plugin.json");
        const { checks: mChecks, manifest } = validateMinimaxManifest(manifestPath, e.id);
        checks.push(...mChecks);
        if (!manifest) continue;

        if (!isSafeRelPath(manifest.icon)) {
          checks.push({ severity: "FAIL", subject: e.id, message: `manifest.icon 路徑不合法：${manifest.icon}` });
          continue;
        }
        const iconPath = join(e.targetPath, ...manifest.icon.split("/"));
        if (!isValidImageFile(iconPath)) {
          checks.push({ severity: "FAIL", subject: e.id, message: `缺少有效圖示檔：${manifest.icon}` });
          continue;
        }
        const expectedRel = `agents/${e.name}.md`;
        if (!Array.isArray(manifest.agents) || !manifest.agents.includes(expectedRel)) {
          checks.push({ severity: "FAIL", subject: e.id, message: `manifest.agents 未宣告 ${expectedRel}` });
          continue;
        }
        const badAgentRels = manifest.agents.filter(
          (rel) => !isSafeRelPath(rel) || !existsSync(join(e.targetPath, ...rel.split("/"))),
        );
        if (badAgentRels.length > 0) {
          checks.push({
            severity: "FAIL",
            subject: e.id,
            message: `manifest.agents 指向無效或不存在檔案：${badAgentRels.join(", ")}`,
          });
          continue;
        }
        const scopedName = `${manifest.name}:${e.name}`;
        if (scopedName.length > 64) {
          checks.push({ severity: "FAIL", subject: e.id, message: `委派名稱 ${scopedName} 超過 64 字元上限` });
          continue;
        }
        const am = join(e.targetPath, "agents", `${e.name}.md`);
        const md = readFileSync(am, "utf-8");
        const { fm } = stripFrontmatter(md);
        const nameOk = AGENT_STEM_RE.test(e.name) && new RegExp(`^name:\\s*["']?${e.name}["']?\\s*$`, "m").test(fm);
        const descOk = /^description:\s*\S+/m.test(fm);
        const declaredTools = extractFrontmatterTools(fm);
        const badTools = declaredTools.filter(
          (t) => /[A-Z]/.test(t) || t === "task" || t === "agent" || !/^[a-z][a-z0-9_-]*$/.test(t),
        );
        if (!nameOk || !descOk) {
          checks.push({ severity: "FAIL", subject: e.id, message: `${expectedRel} 前言缺少合法 name 或 description` });
        } else if (badTools.length > 0) {
          checks.push({
            severity: "FAIL",
            subject: e.id,
            message: `${expectedRel} tools 含非 MiniMax 原生小寫工具名或禁用的 task/agent：${badTools.join(", ")}`,
          });
        } else {
          checks.push({
            severity: "PASS",
            subject: e.id,
            message: `MiniMax subagent 插件契約合法（${scopedName}）`,
          });
        }
        continue;
      }

      if (e.kind === "plugin") {
        const manifestPath = join(e.targetPath, ".minimax-plugin", "plugin.json");
        const { checks: mChecks, manifest } = validateMinimaxManifest(manifestPath, e.id);
        checks.push(...mChecks);
        if (!manifest) continue;

        if (!isSafeRelPath(manifest.icon)) {
          checks.push({ severity: "FAIL", subject: e.id, message: `manifest.icon 路徑不合法：${manifest.icon}` });
          continue;
        }
        const iconPath = join(e.targetPath, ...manifest.icon.split("/"));
        if (!isValidImageFile(iconPath)) {
          checks.push({ severity: "FAIL", subject: e.id, message: `缺少有效圖示檔：${manifest.icon}` });
          continue;
        }

        const shimPath = join(e.targetPath, "shims", "minimax-hook.mjs");
        if (!existsSync(shimPath)) {
          checks.push({ severity: "FAIL", subject: e.id, message: "缺少 shims/minimax-hook.mjs" });
          continue;
        }

        const badSkills = (manifest.skills ?? []).filter(
          (rel) => !isSafeRelPath(rel) || !existsSync(join(e.targetPath, ...rel.split("/"))),
        );
        if (badSkills.length > 0) {
          checks.push({ severity: "FAIL", subject: e.id, message: `manifest.skills 指向無效或不存在檔案：${badSkills.join(", ")}` });
          continue;
        }

        if (!Array.isArray(manifest.hooks) || manifest.hooks.length === 0) {
          checks.push({ severity: "FAIL", subject: e.id, message: "manifest.hooks 未宣告任何鉤子設定檔" });
          continue;
        }
        const badHookRels = manifest.hooks.filter((rel) => !isSafeRelPath(rel));
        if (badHookRels.length > 0) {
          checks.push({ severity: "FAIL", subject: e.id, message: `manifest.hooks 路徑不合法：${badHookRels.join(", ")}` });
          continue;
        }
        for (const rel of manifest.hooks) {
          checks.push(...validateMinimaxHooksJson(join(e.targetPath, ...rel.split("/")), e.id, e.targetPath));
        }
      }
    }

    return checks;
  },
};
