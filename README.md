# siltloop

Cross-IDE agent memory, skill sedimentation, and guardrail installer.

Zero runtime dependencies (pure Node.js >= 22 ESM). Migrated from `zcode-plugin` into a harness-agnostic open-source CLI.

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
```

## License

[MIT](LICENSE)
