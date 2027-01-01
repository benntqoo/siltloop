# siltloop

Cross-IDE agent memory, skill sedimentation, and guardrail installer.

Zero runtime dependencies (pure Node.js >= 22 ESM). Migrated from `zcode-plugin@d587a18` into a harness-agnostic open-source CLI.

## Prerequisites

- **Node.js >= 22**
- Target host IDE/CLI installed and initialized on the machine (e.g., for Antigravity user-scope installs, `~/.gemini/config/` should exist; check `siltloop list` for `installed=true` before installing).

## Quick Start

```bash
# Link locally for global CLI usage from any working directory
npm link

# Inspect detected harnesses and available components
siltloop list

# Install to Antigravity (dry-run first)
siltloop install --harness antigravity --dry-run
siltloop install --harness antigravity

# Diagnose lockfile, source/install drift, links, and host contracts
siltloop doctor --harness antigravity
```

## Migrating from Legacy `zcode-plugin` Harness

If you previously installed components using `zcode-plugin`'s `scripts/harness.mjs` (which wrote `~/.agents/.zcode-harness-lock.json` or `<repo>/.agents/.harness-lock.json`), `siltloop doctor` and `siltloop diff` report the legacy lockfile, and a conflicting `siltloop install` tells you to clean it up first. To migrate cleanly without duplicate skill links:

1. Uninstall the old entries with the legacy harness: `node <zcode-plugin>/scripts/harness.mjs uninstall --harness antigravity`. This removes the components and the old skill link but leaves an **empty** legacy lockfile behind — delete it: `rm ~/.agents/.zcode-harness-lock.json` (project scope: `<repo>/.agents/.harness-lock.json`). If the legacy harness is not at hand, read that lockfile instead and remove by hand every target it registers — `~/.gemini/config/plugins/memory-loop` as well as the renamed skill link under `~/.gemini/config/skills/` — then delete the lockfile.
2. Run `siltloop install --harness antigravity`.
3. Verify with `siltloop doctor --harness antigravity` — it should no longer report a legacy lockfile.

## Supported Harnesses

- **`antigravity`** (full bundle): 3 plugins (`memory-loop`, `project-guardrails`, `skill-forge`), 2 skills (`cross-review`, `doc-protocol`), and 4 subagents (`implementer`, `researcher`, `spec-reviewer`, `standards-reviewer`).
- **`zcode`** (skills + subagents + doctor reconciliation): syncs 2 skills (`cross-review`, `doc-protocol`) to shared `.agents/skills/` / `~/.agents/skills/` and 4 subagents (`implementer`, `researcher`, `spec-reviewer`, `standards-reviewer`) to `.zcode/agents/` / `~/.zcode/agents/` (preserving local `model` / `thoughtLevel` overrides); `doctor` validates `skills.metadataBudget` and reconciles GUI marketplace plugins read-only without touching plugin cache.
- **`minimax`** (full bundle): 3 Local Plugin V1 packages (`memory-loop`, `project-guardrails`, `skill-forge` with `.minimax-plugin/plugin.json`, `hooks/hooks.json`, `commandWindows`, and `minimax-hook.mjs` shim), 2 skills (`cross-review`, `doc-protocol`) to shared `.agents/skills/` / `~/.agents/skills/`, and 4 subagent plugins (`implementer`, `researcher`, `spec-reviewer`, `standards-reviewer` with native lowercase tools).
- **`pi`** (ExtensionAPI bridge + skills + degraded subagent skills): 3 Pi ExtensionAPI bridge plugins (`memory-loop`, `project-guardrails`, `skill-forge` covering `session_start`/`before_agent_start`, `tool_call`, `tool_result`, and `agent_before_settle`), 2 shared skills (`cross-review`, `doc-protocol`, junction verified), and 4 subagents degraded to single-level skills (`siltloop-subagent-*`) under `.agents/skills/` / `~/.agents/skills/`. Project-level resources are guarded by Pi Project Trust (`requiresProjectTrust: true`).
- **`deepseek`** (Cordis plugin + skills + degraded subagent skills): 3 DeepSeek Harness (`dsh`) Cordis plugins (`memory-loop`, `project-guardrails`, `skill-forge` using `tools/pre-execute` / `tools/post-execute` waterfall; does not write ineffective `.dsh/hooks.json`), 2 shared skills (`cross-review`, `doc-protocol`, junction verified, strict depth 1), and 4 subagents degraded to single-level skills (`siltloop-subagent-*`) under `.agents/skills/` / `~/.agents/skills/`.
- **`codex`**, **`opencode`**, **`gemini-cli`** (skills layer): share `<projectRoot>/.agents/skills/` (project scope, primary) and `~/.agents/skills/` (user scope, auxiliary) with default directory junction (`--mode copy` fallback supported). Reference-counted in `.agents/.siltloop-lock.json` so multiple harnesses share one skill target without conflicts.
- **`workbuddy`** (skills layer): installs to native `.workbuddy/skills/` / `~/.workbuddy/skills/` with default `mode: "copy"`.

## Components

- **Plugins** (`plugins/`):
  - `memory-loop`: Durable project memory with inbox candidates, distillation, search, and viewer.
  - `skill-forge`: Skill sedimentation rules, Stop-hook nudge, and metadata budget linter.
  - `project-guardrails`: Session entrypoints, document budget guards, and PreToolUse safety guards.
- **Skills** (`skills/`):
  - `doc-protocol`: Single-source-of-truth document routing and budget protocol.
  - `cross-review`: Independent evidence-based cross-review workflow.
- **Subagents** (`subagents/`): `implementer`, `researcher`, `spec-reviewer`, `standards-reviewer`.

## Development & Testing

```bash
npm test
npm run check:links
npm run check:tarball
```

## License

[MIT](LICENSE) — see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for third-party MIT attributions.
