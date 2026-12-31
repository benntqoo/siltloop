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

## Components

Only `memory-loop` and `cross-review` are installable today — that is what the sole adapter so far (Antigravity) offers; `siltloop list` shows the current set. The remaining components below are scheduled for M2.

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
