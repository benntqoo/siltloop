// src/adapters/workbuddy.mjs — WorkBuddy Adapter（M2 技能層特例：原生 .workbuddy/skills + 預設 copy，依 D-SK3）。
import { createSkillsAdapter } from "./skills-adapter.mjs";

export const workbuddyAdapter = createSkillsAdapter({
  id: "workbuddy",
  displayName: "WorkBuddy",
  tier: "tier2",
  defaultConfigRel: [".workbuddy"],
  envKeys: ["WORKBUDDY_HOME"],
  jsonConfigFile: "settings.json",
  capabilities: {
    plugins: true,
    hookEvents: ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"],
    hookHandlerType: "command",
    hookProtocol: "claude_snake_json",
    hookConfigLocation: "settings_json",
    hookTrustGate: true,
    subagentFormat: "markdown",
    skills: true,
    rulesUser: true,
    rulesProject: true,
    subagents: true,
    commands: false,
    mcp: true,
    skillPrecedence: "workspace_first",
    // docs/spec/adapter-skills-spec.md §2.2 & D-SK3
    projectSkillsDir: ".workbuddy/skills",
    userSkillsDir: "~/.workbuddy/skills",
    defaultSkillScope: "project",
    nativeVsAgentsPrecedence: "native_only",
    defaultSkillMode: "copy",
    supportsJunction: "unverified",
    maxSkillDepth: 1,
    requiresProjectTrust: false,
  },
});
