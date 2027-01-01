// src/adapters/subagent-skill.mjs — 將 siltloop 靜態子代理（subagents/*.md）降級為單層扁平 Skill（Pi / DeepSeek Harness 共用）。
// 產出完全決定性且與宿主無關的內容，確保同一專案同時安裝 pi 與 deepseek 時共享 .agents/skills/siltloop-subagent-<name>/ 零衝突。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hashFileMap } from "../core/hash.mjs";
import { resolveSkillTargetDir } from "../core/planner.mjs";

export const SUBAGENT_NAMES = ["implementer", "researcher", "spec-reviewer", "standards-reviewer"];

function splitFrontmatter(md) {
  const norm = String(md).replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(norm);
  if (!m) return { fm: "", body: norm };
  return { fm: m[1], body: m[2] };
}

function extractScalar(fm, key) {
  const m = new RegExp(`^${key}:\\s*(.+)$`, "m").exec(fm);
  if (!m) return "";
  return m[1].trim().replace(/^["']|["']$/g, "");
}

function extractToolsList(fm) {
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
    if (/^tools:\s*$/.test(line)) inTools = true;
  }
  return tools;
}

/** 決定性渲染降級子代理技能檔（單層 `<skillsRoot>/siltloop-subagent-<name>/SKILL.md`）。 */
export function buildDegradedSubagentSkill(repoRoot, subName) {
  const srcPath = join(repoRoot, "subagents", `${subName}.md`);
  const raw = readFileSync(srcPath, "utf-8");
  const { fm, body } = splitFrontmatter(raw);
  const rawDesc = extractScalar(fm, "description") || `siltloop ${subName} subagent role workflow`;
  const tools = extractToolsList(fm);
  const skillName = `siltloop-subagent-${subName}`;
  const description = `[Subagent role: ${subName}] ${rawDesc}`;

  const lines = [
    "---",
    `name: ${skillName}`,
    `description: ${JSON.stringify(description)}`,
    "---",
    "",
    `> 本技能由 \`siltloop\` 子代理 \`subagents/${subName}.md\` 降級產出（宿主無內建專案級靜態 Markdown 子代理目錄，改以單層技能提供角色規範；可由主代理直接依規範執行，或在委派內建子代理／擴充子代理時載入作為指示）。`,
  ];
  if (tools.length > 0) {
    lines.push(`> 建議權限範圍（原始標準工具）：${tools.map((t) => `\`${t}\``).join("、")}。`);
  }
  lines.push("", body.trim(), "");

  const skillMd = lines.join("\n");
  const files = { "SKILL.md": skillMd };
  return {
    name: subName,
    skillName,
    version: "1.0.0",
    files,
    sourceSha256: hashFileMap({ [`${subName}.md`]: raw }),
    renderedSha256: hashFileMap(files),
  };
}

/** 產出降級子代理技能的標準 planner 動作（固定 mode="copy"，確保 SKILL.md 為實體檔案且深度 = 1）。 */
export function planDegradedSubagentSkillAction({
  adapter,
  repoRoot,
  subName,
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

  const built = buildDegradedSubagentSkill(repoRoot, subName);
  return {
    harness: adapter.id,
    scope,
    kind: "skill",
    name: built.name,
    version: built.version,
    mode: "copy",
    targetPath: join(skillsRoot, built.skillName),
    sourceSha256: built.sourceSha256,
    renderedSha256: built.renderedSha256,
    files: built.files,
    degraded: [...degraded],
  };
}
