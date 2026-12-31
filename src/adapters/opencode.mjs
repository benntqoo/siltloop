// src/adapters/opencode.mjs — OpenCode Adapter（M2 技能層優先，共享 .agents/skills）。
import { createSkillsAdapter } from "./skills-adapter.mjs";

export const opencodeAdapter = createSkillsAdapter({
  id: "opencode",
  displayName: "OpenCode",
  tier: "tier1",
  defaultConfigRel: [".config", "opencode"],
  envKeys: ["OPENCODE_CONFIG_DIR"],
  capabilities: {
    plugins: true,
    hookEvents: ["tool.execute.before", "tool.execute.after"],
    hookHandlerType: "js_callback",
    hookProtocol: "in_process_js",
    hookConfigLocation: "js_plugin",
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
    supportsJunction: true,
    maxSkillDepth: 1,
    requiresProjectTrust: false,
  },
});
