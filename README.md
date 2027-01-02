<p align="center">
  <img src="docs/assets/banner.jpg" alt="siltloop — Cross-IDE Agent Memory, Skill Sedimentation & Guardrails" width="100%" />
</p>

<p align="center">
  <strong>English</strong> | <a href="README.zh-TW.md">繁體中文</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg" alt="Node.js >= 22" />
  <img src="https://img.shields.io/badge/dependencies-0-orange.svg" alt="Zero Runtime Dependencies" />
</p>

# siltloop

**Cross-IDE agent memory, skill sedimentation, and guardrail installer.**

*Silt* settles into fertile layers; a *loop* verifies, scores, and prunes them over time. `siltloop` turns hard-won coding-agent session experience into **portable, Git-backed project memory**, **verified reusable skills**, **deterministic tool guardrails**, and **role-scoped subagents** — distributed cleanly across multiple AI IDEs and CLIs with **zero runtime dependencies** (pure Node.js ≥ 22 ESM).

---

## Table of Contents

- [What Problem It Solves](#what-problem-it-solves)
- [How It Works](#how-it-works)
- [Capabilities & Closed Loops](#capabilities--closed-loops)
- [Installation & Usage](#installation--usage)
- [Supported Harnesses](#supported-harnesses)
- [Migrating from Legacy `zcode-plugin`](#migrating-from-legacy-zcode-plugin)
- [Development & Verification](#development--verification)
- [License](#license)

---

## What Problem It Solves

AI coding agents lose hard-won context between sessions — and naive fixes create worse problems:

| Pain Point | What Usually Goes Wrong | How `siltloop` Solves It |
|---|---|---|
| **Session amnesia** | Agents re-hit the same environment quirks, hidden pitfalls, and repo conventions every session. | Portable, plain-text, Git-backed project memory (`.agents/memory/MEMORY.md`) injected deterministically at `SessionStart`. |
| **Noisy auto-capture** | Auto-scraping agent replies floods memory with truncated status logs (~1% signal-to-noise in practice). | External signals (`test_red_to_green`, `review_finding`, `user_correction`) only emit **drafts**; human-confirmed **Delta** distillation (`ADD` / `EDIT` / `SUPERSEDE` / `ARCHIVE`) keeps SNR high. |
| **Unverified & zombie knowledge** | Outdated rules and broken file paths stay in context forever, silently misleading future sessions. | **Verify Gate** (`file_exists` / `commit` / `command`) checks evidence before admission; an isolated **Utility Ledger** (`upvotes - 2 * downvotes`) ranks, demotes, and flags retirement candidates. |
| **Prompt-only rules can't enforce behavior** | `AGENTS.md` is passive text; workspace hooks often require per-repo trust gates and fail to show live TODO ledgers. | User-level `project-guardrails` reads declarative repo config (`.agents/guardrails.json`) for `PreToolUse` `deny`/`ask` rules and zero-config `SessionStart` ledger & doc-budget visibility. |
| **Skill bloat & metadata budget collapse** | Unbounded skills exhaust host metadata budgets, causing skill auto-triggering to degrade. | `skill-forge` enforces a 5-gate admission check (`--lint`, `--cost` budget guard, runnable verification contract, single-level depth, deduplication). |
| **Multi-IDE fragmentation** | Teams switch between Antigravity, ZCode, MiniMax, Pi, DeepSeek, Codex, OpenCode, Gemini CLI, and WorkBuddy. | One harness-agnostic CLI (`siltloop`) installs, diffs, updates, and diagnoses (`doctor`) all supported harnesses with reference-counted shared `.agents/skills/`. |

---

## How It Works

```mermaid
flowchart LR
  subgraph S1["1. Session Start"]
    A1["memory-loop<br/>Ranked MEMORY.md injection"]
    A2["project-guardrails<br/>Context + Ledger + Doc Budget"]
    A3["skill-forge<br/>Sedimentation rules"]
  end

  subgraph S2["2. During Execution"]
    B1["PreToolUse Guard<br/>Per-field regex deny / ask"]
    B2["PostToolUse Signal Capture<br/>test_red_to_green · review_finding"]
    B3["Subagents & Cross-Review<br/>Dual-axis parallel verification"]
  end

  subgraph S3["3. Session End (Stop)"]
    C1["Stop Settlement<br/>Draft-only nudge (≤ 1/session)"]
    C2["/memory-add & /skill-forge<br/>inbox/*.json + skill drafts"]
  end

  subgraph S4["4. Verify, Distill & Evolve"]
    D1["Verify Gate & Conflict Check<br/>file_exists · commit · command"]
    D2["Structured Delta (--dry-run)<br/>ADD · EDIT · SUPERSEDE · ARCHIVE"]
    D3["Utility Ledger & SNR Metrics<br/>HIT / UPVOTE / DOWNVOTE · Retirement"]
  end

  S1 --> S2 --> S3 --> S4 --> S1
```

1. **Session Start**: Installed hooks inject ranked `MEMORY.md` (weighted by `[pin]`, `git status` path affinity, type, recency, and Utility Ledger score), zero-config live ledger & document budget health, and skill sedimentation rules.
2. **During Execution**: `PreToolUse` enforces declarative `deny`/`ask` safety rules (fail-open on config errors). `PostToolUse` passively observes objective signals (e.g., a test command failing then passing after edits, or review findings) into an isolated session buffer.
3. **Stop Settlement**: At session end, `skill-forge` settles captured signals into a single-per-session draft nudge (never silently mutating `MEMORY.md` or creating `SKILL.md`). Durable facts go to `inbox/<hash>.json` via `/memory-add` with optional `--signal` and `--verify`.
4. **Verify, Distill & Evolve**: Before promotion, the **Verify Gate** re-checks evidence and flags conflicts. `/memory-loop --dry-run` previews structured **Delta** operations (`ADD` / `EDIT` / `SUPERSEDE` / `ARCHIVE`) so untouched entries stay byte-for-byte intact. Utility scores (`upvotes - 2 * downvotes`) and `audit --metrics` continuously surface low-utility, broken-path, or 90-day-unused items for retirement.
5. **Cross-IDE Sync**: `siltloop` distributes plugins, skills, and subagents across harnesses, tracks installed state in a single lockfile, and detects source/install drift with `siltloop doctor`.

---

## Capabilities & Closed Loops

Each component in `siltloop` is designed as an end-to-end **closed loop** — not a one-way dump of prompts or scripts.

### 1. `memory-loop` — Portable Git-Backed Project Memory

Stores durable project facts that do not belong in `AGENTS.md` or docs (environment quirks, root-caused pitfalls, external API behavior, user preferences) in `<repo>/.agents/memory/`. Full details in [plugins/memory-loop/README.md](plugins/memory-loop/README.md).

- **Closed Loop**:
  `Capture` (`/memory-add` writes one-fact-per-file `inbox/<hash>.json` with `signal` & `verify`, zero merge conflicts)
  → `Verify & Conflict Check` (re-validates `file_exists` / `commit` / `command`; blocks unconfirmed `UNVERIFIED` or conflicting entries)
  → `Structured Delta Distill` (`/memory-loop --dry-run` previews `ADD` / `EDIT` / `SUPERSEDE` / `ARCHIVE`; atomic backup-tmp-rename write into `MEMORY.md`, overflow topics in `topics/`, soft-deletes in `archive/YYYY-MM.md`)
  → `Ranked Recall` (`SessionStart` injects within character budget using `[pin]` > git path affinity > type > recency + Utility Ledger delta)
  → `Feedback & Retirement` (`HIT` / `UPVOTE` / `DOWNVOTE` tracked in `.utility.json`; `audit --metrics` reports SNR, verification rate, repeat-pitfall rate, 30-day hit rate, compression ratio, and retirement candidates; `/memory-loop view` generates an offline single-file HTML viewer).

### 2. `skill-forge` — Skill Sedimentation v2 & Budget Guard

Turns multi-step troubleshooting and repeatable workflows into version-controlled project skills under `.agents/skills/<name>/SKILL.md` while protecting host metadata budgets. Full spec in [docs/spec/skill-forge-v2-spec.md](docs/spec/skill-forge-v2-spec.md) and [plugins/skill-forge/README.md](plugins/skill-forge/README.md).

- **Closed Loop**:
  `External Signal Capture` (`PostToolUse` observes `test_red_to_green`, `review_finding`, `user_correction` in an isolated session buffer; fail-open)
  → `Stop Settlement` (at most 1 draft nudge per session, re-entry guarded, home-directory safe — never writes silently)
  → `5-Gate Skill Admission` (single-level `.agents/skills/<name>/SKILL.md` + not gitignored, runnable verification contract or explicit `manual-verify`, `skill-budget.mjs --lint` zero `[DROP]`, `--cost` budget guard, deduplication & shadowing check)
  → `Use-and-Repair` (iron rules: re-check skills used in-session and fix stale commands/paths on the spot)
  → `Audit & Prune` (`/skill-audit --metrics` combines inventory cost, lint compliance, 30-day hit rate, and negative-utility demotion hints).

### 3. `project-guardrails` — Zero-Config Entrypoints & Tool Safety Rules

Brings repository-owned conventions, live ledger indexes, document budget alerts, and `PreToolUse` safety guards to any project without per-repo hook trust friction. Full details in [plugins/project-guardrails/README.md](plugins/project-guardrails/README.md).

- **Closed Loop**:
  `Declarative Policy` (`.agents/guardrails.json` + `doc-budget.json`, or zero-config convention when `.agents/HANDOFF.md` exists)
  → `SessionStart Visibility` (injects `context[]`, read-only `🔴/🟡/⏳` ledger index with line pointers, and live doc-budget warnings before overflow happens)
  → `PreToolUse Interception` (per-field regex matching for `deny` / `ask`; fail-open on malformed rules)
  → `Self-Check & Local Telemetry` (`/guardrails check` validates JSON & regexes; local-only JSONL telemetry records `pass` / `context` / `deny` / `ask` / `fail_open` with zero network upload).

### 4. `doc-protocol` — Single-Source-of-Truth Document Routing & Budget Protocol

Prevents documentation bloat, stale duplicate counts, and buried TODO lists across sessions. Full protocol in [skills/doc-protocol/SKILL.md](skills/doc-protocol/SKILL.md).

- **Closed Loop**:
  `Hot / Warm / Cold Tiering` (one authoritative carrier per fact; pointers instead of copied numbers)
  → `Unfinished-Only Live Ledger` (pinned at top of handoff; completed items projected to cold archive and removed from live table — zero `~~` dead rows)
  → `SessionStart Budget Sightline` (surfaced via `project-guardrails` using the same `doc-budget.json` source of truth)
  → `Session-End Mechanical Gate` (`check-doc-budget.py --root .` exits non-zero on budget, dead-row, or addenda violations).

### 5. `cross-review` & `subagents/` — Evidence-Based Review & Role-Scoped Subagents

Provides an independent review protocol ([skills/cross-review/SKILL.md](skills/cross-review/SKILL.md)) paired with four least-privilege subagent definitions ([subagents/README.md](subagents/README.md)): `spec-reviewer`, `standards-reviewer`, `researcher`, and `implementer`.

- **Closed Loop**:
  `Parallel Dual-Axis Inspection` (`spec-reviewer` checks requirements & scope; `standards-reviewer` checks repo rules & code smells, both read-only)
  → `Evidence-Based Verdict` (`cross-review` reruns tests, measures artifacts directly, audits trigger chains & shared state, and issues a `blocking` / `should-fix` / `suggestion` verdict)
  → `Targeted Execution` (`implementer` works in an isolated worktree; `researcher` gathers cited primary sources)
  → `Signal Feedback` (review findings and fixes feed back into `skill-forge` / `memory-loop` as `review_finding` signals so the same issue does not recur).

### 6. `siltloop` CLI — Cross-Harness Installer, Diff & Doctor

Manages installation, upgrades, drift detection, and clean removal across heterogeneous IDE/CLI hosts with a single reference-counted lockfile (`.agents/.siltloop-lock.json`).

- **Closed Loop**:
  `Detect & Plan` (`siltloop list` probes installed hosts, running processes, and capabilities; `--dry-run` previews every action)
  → `Install & Update` (`siltloop install` / `update` renders host-specific shims/bridges, preserves local subagent overrides, and reference-counts shared `.agents/skills/`)
  → `Drift & Contract Diagnosis` (`siltloop diff` / `doctor` verifies hashes, symlinks/junctions, legacy lockfiles, and host contracts)
  → `Clean Rollback` (`siltloop uninstall` cleanly removes only unreferenced targets).

---

## Installation & Usage

### Prerequisites

- **Node.js ≥ 22** (zero runtime dependencies)
- Target IDE / CLI installed and initialized on the machine (check `installed: true` via `siltloop list`)

### Install the CLI

```bash
git clone https://github.com/benntqoo/siltloop.git
cd siltloop
npm link
```

Or run directly without linking:

```bash
node bin/siltloop.mjs list
```

### Common Commands

```bash
# 1. Inspect detected harnesses, tiers, capabilities, and available components
siltloop list

# 2. Preview installation (dry-run) before writing anything
siltloop install --harness antigravity --dry-run

# 3. Install full bundle to a harness (default: --scope user)
siltloop install --harness antigravity

# 4. Install to project scope (e.g., shared .agents/skills/ for Codex / OpenCode / Gemini CLI)
siltloop install --harness codex,opencode --scope project

# 5. Install specific components only, or force copy mode instead of junction
siltloop install --harness antigravity --only memory-loop,cross-review
siltloop install --harness codex --scope project --mode copy

# 6. Check source/install drift, update, diagnose, or cleanly uninstall
siltloop diff --harness antigravity
siltloop update --harness antigravity
siltloop doctor --harness antigravity
siltloop uninstall --harness antigravity
```

<details>
<summary>CLI Flags Reference</summary>

| Flag | Values / Default | Description |
|---|---|---|
| `--harness <ids>` | Default: `antigravity` (supports comma-separated list or `all`) | Target harness adapter(s) |
| `--scope <scope>` | `user` (default) \| `project` | Install at user home level or current project root |
| `--mode <mode>` | `auto` (default) \| `copy` \| `junction` | Skill link strategy (`auto` uses harness default) |
| `--only <names>` | Comma-separated component names | Restrict to specific plugins, skills, or subagents |
| `--exclude <names>` | Comma-separated component names | Exclude specific components |
| `--root <path>` | Default: current working directory | Override project root |
| `--dry-run` | Boolean | Preview planned actions without writing files |
| `--force` | Boolean | Override conflict checks where supported |
| `--json` | Boolean | Machine-readable JSON output |

</details>

---

## Supported Harnesses

Run `siltloop list --json` for the live capability matrix detected on your machine. Detailed skill adapter conventions live in [docs/spec/adapter-skills-spec.md](docs/spec/adapter-skills-spec.md).

| Harness | Tier | Plugins & Hooks | Skills | Subagents | Default Skill Mode & Paths | Notes |
|---|---|---|---|---|---|---|
| **`antigravity`** | Tier 1 | Full (`memory-loop`, `project-guardrails`, `skill-forge` via `protojson_camel` shim) | `cross-review`, `doc-protocol` | 4 native Markdown (`implementer`, `researcher`, `spec-reviewer`, `standards-reviewer`) | `junction` · `.agents/skills` / `~/.gemini/config/skills` | Slash commands degraded to skills; `SessionStart` fires on startup. |
| **`minimax`** | Tier 1 | Full (Local Plugin V1 packages with `hooks.json` + `minimax-hook.mjs` shim) | `cross-review`, `doc-protocol` | 4 native subagent plugins (lowercase tools) | `junction` · `.agents/skills` / `~/.agents/skills` | Full hook lifecycle including `SessionStart`, `PreToolUse`, `PostToolUse`, `Stop`. |
| **`zcode`** | Tier 1 | Full (`memory-loop`, `project-guardrails`, `skill-forge` installed to `~/.zcode/plugins/` or `.zcode/plugins/` and registered via `plugins.dirs`, zero GUI marketplace dependency) | `cross-review`, `doc-protocol` | 4 native Markdown in `.zcode/agents/` / `~/.zcode/agents/` | `junction` · `.agents/skills` / `~/.agents/skills` | Preserves local `model` / `thoughtLevel` overrides; validates `skills.metadataBudget` and takeover state in `doctor` without mutating plugin cache. |
| **`pi`** | Tier 2 | Full via ExtensionAPI bridge (`session_start` / `tool_call` / `tool_result` / `agent_before_settle`) | `cross-review`, `doc-protocol` + command skills | 4 degraded to single-level skills (`siltloop-subagent-*`) | `junction` · `.agents/skills` / `~/.agents/skills` | Project-level resources guarded by Pi Project Trust (`requiresProjectTrust: true`). |
| **`deepseek`** | Tier 2 | Cordis plugins (`tools/pre-execute` / `tools/post-execute` waterfall; no `.dsh/hooks.json`) | `cross-review`, `doc-protocol` + command skills | 4 degraded to single-level skills (`siltloop-subagent-*`) | `junction` · `.agents/skills` / `~/.agents/skills` | Requires `dsh` profile attachment; no `Stop` waterfall event (invoke `skill-forge` manually). |
| **`codex`** | Tier 1 | — (skills layer) | `cross-review`, `doc-protocol` | — | `junction` · `.agents/skills` / `~/.agents/skills` | Reference-counted shared `.agents/skills/` across harnesses. |
| **`opencode`** | Tier 1 | — (skills layer) | `cross-review`, `doc-protocol` | — | `junction` · `.agents/skills` / `~/.agents/skills` | Reference-counted shared `.agents/skills/` across harnesses. |
| **`gemini-cli`** | Tier 2 | — (skills layer) | `cross-review`, `doc-protocol` | — | `junction` · `.agents/skills` / `~/.agents/skills` | Reference-counted shared `.agents/skills/` across harnesses. |
| **`workbuddy`** | Tier 2 | — (skills layer) | `cross-review`, `doc-protocol` | — | `copy` · `.workbuddy/skills` / `~/.workbuddy/skills` | Uses native `.workbuddy/skills/` with `copy` mode by default. |

---

## Migrating from Legacy `zcode-plugin`

If you previously installed components using `zcode-plugin`'s `scripts/harness.mjs` (which wrote `~/.agents/.zcode-harness-lock.json` or `<repo>/.agents/.harness-lock.json`), `siltloop doctor` and `siltloop diff` detect the legacy lockfile, and a conflicting `siltloop install` asks you to clean it up first:

1. Uninstall old entries with the legacy harness:
   ```bash
   node <zcode-plugin>/scripts/harness.mjs uninstall --harness antigravity
   ```
   Then remove the empty legacy lockfile (`~/.agents/.zcode-harness-lock.json` or `<repo>/.agents/.harness-lock.json`). If the legacy harness is unavailable, inspect that lockfile, manually remove every registered target (including `~/.gemini/config/plugins/memory-loop` and renamed skill links under `~/.gemini/config/skills/`), and delete the lockfile.
2. Install with `siltloop`:
   ```bash
   siltloop install --harness antigravity
   ```
3. Verify:
   ```bash
   siltloop doctor --harness antigravity
   ```

---

## Development & Verification

```bash
# Run the full Node.js test suite (includes fail-open, de-identification, and sedimentation v2 tests)
npm test

# Verify all relative Markdown links across the repository
npm run check:links

# Verify npm tarball matches tracked files in package.json#files
npm run check:tarball
```

---

## License

[MIT](LICENSE) — see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for third-party MIT attributions.
