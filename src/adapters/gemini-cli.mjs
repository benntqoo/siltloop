// src/adapters/gemini-cli.mjs — Gemini CLI Adapter（M2 技能層，共享 .agents/skills）。
// 消費版 Gemini Desktop App 依 D-SK2 明確排除，僅支援專案導向的 Gemini CLI。
import { createSkillsAdapter } from "./skills-adapter.mjs";

export const geminiCliAdapter = createSkillsAdapter({
  id: "gemini-cli",
  displayName: "Gemini CLI",
  tier: "tier2",
  defaultConfigRel: [".gemini"],
  envKeys: ["GEMINI_CLI_HOME"],
  jsonConfigFile: "settings.json",
  // ~/.gemini 與 Antigravity 共用，不可單憑目錄存在判定已裝 Gemini CLI；需存在 settings.json 或 PATH 上有 gemini
  installMarkerFiles: ["settings.json"],
  installCliNames: ["gemini"],
  capabilities: {
    plugins: true,
    hookEvents: ["SessionStart", "BeforeTool", "AfterTool"],
    hookHandlerType: "command",
    hookProtocol: "gemini_json",
    hookConfigLocation: "settings_json",
    hookTrustGate: false,
    subagentFormat: "markdown",
    skills: true,
    rulesUser: true,
    rulesProject: true,
    subagents: true,
    commands: true,
    mcp: true,
    skillPrecedence: "workspace_first",
    // docs/spec/adapter-skills-spec.md §2.2
    projectSkillsDir: ".agents/skills",
    userSkillsDir: "~/.agents/skills",
    defaultSkillScope: "project",
    nativeVsAgentsPrecedence: "agents_first",
    defaultSkillMode: "junction",
    supportsJunction: "unverified",
    maxSkillDepth: 1,
    requiresProjectTrust: false,
  },
});
