// src/adapters/degraded-command-skill.mjs — 將 siltloop 插件命令（commands/*.md）降級為單層扁平 Skill（Pi / DeepSeek Harness 共用）。
// 產出完全決定性且與宿主無關的內容，確保同一專案或同家目錄同時安裝 pi 與 deepseek 時共享 .agents/skills/<cmd>/ 零衝突，
// 並確保兩者實機皆可透過標準技能目錄（.agents/skills 或 ~/.agents/skills，嚴格單層 depth=1）直接發現 5 條命令技能。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hashFileMap } from "../core/hash.mjs";
import { resolveSkillTargetDir } from "../core/planner.mjs";

export const ZCODE_ML_LOCATOR_RE =
  /ML=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)\/hooks\/lib\/project\.mjs/g;
export const ZCODE_SF_LOCATOR_RE =
  /SF=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)/g;

/** 各插件對應的降級命令技能清單。 */
export const DEGRADED_COMMAND_SKILLS = {
  "memory-loop": ["memory-add", "memory-loop"],
  "project-guardrails": ["guardrails"],
  "skill-forge": ["skill-forge", "skill-audit"],
};

export const ALL_DEGRADED_COMMAND_SKILL_NAMES = Object.values(DEGRADED_COMMAND_SKILLS).flat();

const COMMAND_SPECS = {
  "memory-add": {
    plugin: "memory-loop",
    file: "memory-add.md",
    description:
      "Write a durable project fact candidate into .agents/memory/inbox/ at task close-out (shared skill adapted from /memory-add).",
    requireMl: true,
    requireSf: false,
    requireArgs: true,
    adaptSkillForge: false,
  },
  "memory-loop": {
    plugin: "memory-loop",
    file: "memory-loop.md",
    description:
      "Distill .agents/memory/inbox/ candidates into MEMORY.md with --dry-run confirmation, or run status/audit/search/archive/view (shared skill adapted from /memory-loop).",
    requireMl: true,
    requireSf: false,
    requireArgs: true,
    adaptSkillForge: false,
  },
  guardrails: {
    plugin: "project-guardrails",
    file: "guardrails.md",
    description:
      "Manage per-project guardrails.json (init, check, or append context/tool rules) in .agents/guardrails.json (shared skill adapted from /guardrails).",
    requireMl: false,
    requireSf: false,
    requireArgs: true,
    adaptSkillForge: false,
    preamble:
      "> **工具名與守衛說明**：Pi（`pi-extension-bridge.mjs`）與 DeepSeek Harness（`deepseek-cordis-bridge.mjs`）皆會將小寫內建工具名（`bash`/`powershell`/`run_command`/`read`/`write`/`edit`/`grep`/`find`/`ls`/`subagent`）正規化為標準規則工具名（`Bash`/`Read`/`Write`/`Edit`/`Grep`/`Glob`/`Agent`），並保留 `raw_tool_name` 一併比對。",
  },
  "skill-forge": {
    plugin: "skill-forge",
    file: "skill-forge.md",
    description:
      "Distill a reusable project skill into <projectRoot>/.agents/skills/<name>/SKILL.md (strict depth 1) after multi-step work (shared skill adapted from /skill-forge).",
    requireMl: false,
    requireSf: false,
    requireArgs: true,
    adaptSkillForge: true,
    requireZcodeCfg: false,
    preamble:
      "> **落點對齊（D-SK1 + 單層約束）**：沉澱技能落於 `<projectRoot>/.agents/skills/<skill-name>/SKILL.md`（嚴格單層 `depth: 1`，Pi 專案級資源受 Project Trust 保護需 `/trust` 或 `--approve`；DeepSeek Harness 僅掃描 `.git` 根單層）。",
  },
  "skill-audit": {
    plugin: "skill-forge",
    file: "skill-audit.md",
    description:
      "Audit skill library metadata budget, spec compliance, overlap, and description quality (shared skill adapted from /skill-audit).",
    requireMl: false,
    requireSf: true,
    requireArgs: false,
    adaptSkillForge: true,
    requireZcodeCfg: true,
  },
};

/**
 * 執行必填字串替換；若正則未命中或內容毫無變化則立即拋錯（S5：防止上游改版導致替換靜默失效）。
 */
export function replaceOrThrow(source, pattern, replacement, label) {
  const input = String(source);
  const re =
    pattern instanceof RegExp
      ? new RegExp(pattern.source, pattern.flags)
      : pattern;
  if (re instanceof RegExp) {
    if (!re.test(input)) {
      throw new Error(`[siltloop] replaceOrThrow failed: pattern did not match (${label})`);
    }
    re.lastIndex = 0;
  } else if (!input.includes(String(re))) {
    throw new Error(`[siltloop] replaceOrThrow failed: target string not found (${label})`);
  }
  const output = input.replace(re, replacement);
  if (output === input) {
    throw new Error(`[siltloop] replaceOrThrow failed: output unchanged (${label})`);
  }
  return output;
}

function stripFrontmatter(md) {
  const norm = String(md).replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(norm);
  if (!m) return { fm: "", body: norm };
  return { fm: m[1], body: m[2] };
}

/** 跨宿主（Pi + DeepSeek Harness）共用定位腳本：先依 scope 探測已安裝插件，確保雙宿主共享同一份 SKILL.md 零衝突。 */
function sharedMlLocatorForScope(scope) {
  if (scope === "project") {
    return 'ML=$(node -e "const fs=require(\'fs\'),os=require(\'os\'),p=require(\'path\');let d=process.cwd(),f=null;for(;;){for(const rel of [[\'.pi\',\'extensions\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\'],[\'.dsh\',\'plugins\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\']]){const c=p.join(d,...rel);if(fs.existsSync(c)){f=c;break}}if(f)break;const u=p.dirname(d);if(u===d)break;d=u}if(!f){const rs=[[process.env.PI_CODING_AGENT_DIR,\'extensions\'],[p.join(os.homedir(),\'.pi\',\'agent\'),\'extensions\'],[process.env.DSH_HOME,\'plugins\'],[p.join(os.homedir(),\'.dsh\'),\'plugins\']].filter(([r])=>Boolean(r));f=rs.map(([r,sub])=>p.join(r,sub,\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\')).find(c=>fs.existsSync(c))||p.resolve(\'.pi\',\'extensions\',\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\')}process.stdout.write(f)")';
  }
  return 'ML=$(node -e "const fs=require(\'fs\'),os=require(\'os\'),p=require(\'path\');const rs=[[process.env.PI_CODING_AGENT_DIR,\'extensions\'],[p.join(os.homedir(),\'.pi\',\'agent\'),\'extensions\'],[process.env.DSH_HOME,\'plugins\'],[p.join(os.homedir(),\'.dsh\'),\'plugins\']].filter(([r])=>Boolean(r));const f=rs.map(([r,sub])=>p.join(r,sub,\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\')).find(c=>fs.existsSync(c));process.stdout.write(f||p.join(rs[0][0],rs[0][1],\'memory-loop\',\'hooks\',\'lib\',\'project.mjs\'))")';
}

function sharedSfLocatorForScope(scope) {
  if (scope === "project") {
    return 'SF=$(node -e "const fs=require(\'fs\'),os=require(\'os\'),p=require(\'path\');let d=process.cwd(),f=null;for(;;){for(const rel of [[\'.pi\',\'extensions\',\'skill-forge\'],[\'.dsh\',\'plugins\',\'skill-forge\']]){const c=p.join(d,...rel);if(fs.existsSync(c)){f=c;break}}if(f)break;const u=p.dirname(d);if(u===d)break;d=u}if(!f){const rs=[[process.env.PI_CODING_AGENT_DIR,\'extensions\'],[p.join(os.homedir(),\'.pi\',\'agent\'),\'extensions\'],[process.env.DSH_HOME,\'plugins\'],[p.join(os.homedir(),\'.dsh\'),\'plugins\']].filter(([r])=>Boolean(r));f=rs.map(([r,sub])=>p.join(r,sub,\'skill-forge\')).find(c=>fs.existsSync(c))||p.resolve(\'.pi\',\'extensions\',\'skill-forge\')}process.stdout.write(f)")';
  }
  return 'SF=$(node -e "const fs=require(\'fs\'),os=require(\'os\'),p=require(\'path\');const rs=[[process.env.PI_CODING_AGENT_DIR,\'extensions\'],[p.join(os.homedir(),\'.pi\',\'agent\'),\'extensions\'],[process.env.DSH_HOME,\'plugins\'],[p.join(os.homedir(),\'.dsh\'),\'plugins\']].filter(([r])=>Boolean(r));const f=rs.map(([r,sub])=>p.join(r,sub,\'skill-forge\')).find(c=>fs.existsSync(c));process.stdout.write(f||p.join(rs[0][0],rs[0][1],\'skill-forge\'))")';
}

/** 決定性渲染單條降級命令技能（單層 `<skillsRoot>/<cmdName>/SKILL.md`）。 */
export function buildDegradedCommandSkill(repoRoot, cmdName, scope = "project") {
  const spec = COMMAND_SPECS[cmdName];
  if (!spec) {
    throw new Error(`[siltloop] Unknown degraded command skill: ${cmdName}`);
  }
  const pluginRoot = join(repoRoot, "plugins", spec.plugin);
  const manifest = JSON.parse(readFileSync(join(pluginRoot, ".zcode-plugin", "plugin.json"), "utf-8"));
  const raw = readFileSync(join(pluginRoot, "commands", spec.file), "utf-8");
  const { body } = stripFrontmatter(raw);

  let adapted = body;
  if (spec.requireMl) {
    adapted = replaceOrThrow(adapted, ZCODE_ML_LOCATOR_RE, sharedMlLocatorForScope(scope), `${cmdName}:ML_LOCATOR`);
  }
  if (spec.requireSf) {
    adapted = replaceOrThrow(adapted, ZCODE_SF_LOCATOR_RE, sharedSfLocatorForScope(scope), `${cmdName}:SF_LOCATOR`);
  }
  if (spec.requireArgs) {
    adapted = replaceOrThrow(adapted, /\$ARGUMENTS/g, "<使用者提供的參數或內容>", `${cmdName}:ARGUMENTS`);
  }
  if (spec.adaptSkillForge) {
    adapted = replaceOrThrow(
      adapted,
      /~\/\.zcode\/skills\/?/g,
      (m) => (m.endsWith("/") ? "~/.agents/skills/" : "~/.agents/skills"),
      `${cmdName}:USER_ZCODE_SKILLS`,
    );
    adapted = replaceOrThrow(
      adapted,
      /\.zcode\/skills\/?/g,
      (m) => (m.endsWith("/") ? ".agents/skills/" : ".agents/skills"),
      `${cmdName}:PROJ_ZCODE_SKILLS`,
    );
    adapted = replaceOrThrow(adapted, /\.zcode\/commands\/?/g, ".agents/skills/", `${cmdName}:ZCODE_COMMANDS`);
    if (spec.requireZcodeCfg) {
      adapted = replaceOrThrow(
        adapted,
        /~\/\.zcode\/cli\/config\.json/g,
        "宿主原生設定檔（ZCode 專用預算配置項於 Pi / DeepSeek Harness 不適用）",
        `${cmdName}:ZCODE_CLI_CONFIG`,
      );
    }
  }

  const sections = [
    "---",
    `name: ${cmdName}`,
    `description: ${JSON.stringify(spec.description)}`,
    "---",
    "",
    `> 本技能由 \`siltloop\` 的 \`/${cmdName}\` 命令降級產出（\`scope=${scope}\`，落點於共享技能目錄以供宿主直接探索）。`,
  ];
  if (spec.preamble) {
    sections.push("", spec.preamble);
  }
  sections.push("", adapted.trim(), "");

  const skillMd = sections.join("\n");
  const files = { "SKILL.md": skillMd };
  return {
    name: cmdName,
    pluginName: spec.plugin,
    version: manifest.version,
    files,
    sourceSha256: hashFileMap({ [`${spec.plugin}/commands/${spec.file}`]: raw }),
    renderedSha256: hashFileMap(files),
  };
}

/** 產出降級命令技能的標準 planner 動作（固定 mode="copy"，確保 SKILL.md 為實體檔案且深度 = 1）。 */
export function planDegradedCommandSkillAction({
  adapter,
  repoRoot,
  cmdName,
  scope = "project",
  homeDir,
  configRoot = null,
  projectRoot = process.cwd(),
  degraded = [],
}) {
  const skillsRoot = resolveSkillTargetDir({
    capabilities: adapter?.capabilities,
    scope,
    homeDir,
    configRoot,
    projectRoot,
  });
  if (!skillsRoot) return null;

  const built = buildDegradedCommandSkill(repoRoot, cmdName, scope);
  return {
    harness: adapter.id,
    scope,
    kind: "skill",
    name: built.name,
    version: built.version,
    mode: "copy",
    targetPath: join(skillsRoot, built.name),
    sourceSha256: built.sourceSha256,
    renderedSha256: built.renderedSha256,
    files: built.files,
    degraded: [...degraded],
  };
}
