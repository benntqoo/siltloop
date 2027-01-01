#!/usr/bin/env node
// src/cli.mjs — siltloop 跨 harness 命令安裝器 CLI 入口（含 R6 參數嚴格校驗、cwd 無關真源定位）。
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ADAPTERS, getAdapters, knownComponentNames } from "./adapters/index.mjs";
import { runDoctor } from "./core/doctor.mjs";
import { detectRunningHost } from "./core/host-detect.mjs";
import { LEGACY_LOCK_HINT, defaultLockPath, findLegacyLockfiles } from "./core/lockfile.mjs";
import { ConflictError, computeDiff, executeActions, executeUninstall } from "./core/planner.mjs";

const REPO_ROOT = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const VALID_CMDS = new Set(["list", "install", "update", "uninstall", "diff", "doctor"]);
const VALUE_FLAGS = new Set([
  "--harness",
  "--scope",
  "--mode",
  "--only",
  "--exclude",
  "--root",
  "--home",
  "--config-root",
  "--app-dir",
  "--lock",
]);

export function parseCliArgs(argv) {
  const cmd = argv[0];
  const opts = {
    cmd,
    harness: "antigravity",
    scope: "user",
    mode: "auto",
    only: null,
    exclude: null,
    root: process.cwd(),
    home: homedir(),
    homeExplicit: false,
    configRoot: null,
    appDir: null,
    lock: null,
    dryRun: false,
    fixDryRun: false,
    force: false,
    json: false,
  };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") {
      opts.dryRun = true;
      continue;
    }
    if (a === "--fix-dry-run") {
      opts.fixDryRun = true;
      continue;
    }
    if (a === "--force") {
      opts.force = true;
      continue;
    }
    if (a === "--json") {
      opts.json = true;
      continue;
    }
    if (VALUE_FLAGS.has(a)) {
      const val = argv[i + 1];
      if (val === undefined || val === "" || val.startsWith("--")) {
        return { error: `參數 ${a} 缺少有效值` };
      }
      i += 1;
      if (a === "--harness") opts.harness = val;
      else if (a === "--scope") opts.scope = val;
      else if (a === "--mode") opts.mode = val;
      else if (a === "--only") opts.only = val.split(",").map((s) => s.trim()).filter(Boolean);
      else if (a === "--exclude") opts.exclude = val.split(",").map((s) => s.trim()).filter(Boolean);
      else if (a === "--root") opts.root = resolve(val);
      else if (a === "--home") {
        opts.home = resolve(val);
        opts.homeExplicit = true;
      } else if (a === "--config-root") opts.configRoot = resolve(val);
      else if (a === "--app-dir") opts.appDir = resolve(val);
      else if (a === "--lock") opts.lock = resolve(val);
      continue;
    }
    return { error: `未知參數：${a}` };
  }
  if (!VALID_CMDS.has(cmd)) {
    return { error: `未知或缺少子命令「${cmd ?? ""}」—— 支援：${[...VALID_CMDS].join(" | ")}` };
  }
  if (opts.scope !== "user" && opts.scope !== "project") {
    return { error: `未知 --scope「${opts.scope}」—— 只認 user | project` };
  }
  if (!["auto", "copy", "junction"].includes(opts.mode)) {
    return { error: `未知 --mode「${opts.mode}」—— 只認 auto | copy | junction` };
  }
  return opts;
}

function validateComponentNames(adapters, names, flagName) {
  if (!names || names.length === 0) return null;
  const known = knownComponentNames(adapters);
  const unknown = names.filter((n) => !known.has(n));
  if (unknown.length > 0) {
    return `參數 ${flagName} 含未知組件「${unknown.join(", ")}」—— 可選：${[...known].join(", ")}`;
  }
  return null;
}

export function runCli(argv, { repoRoot = REPO_ROOT } = {}) {
  const opts = parseCliArgs(argv);
  if (opts.error) return { exitCode: 2, payload: { error: opts.error } };

  const lockPath = opts.lock ?? defaultLockPath({ scope: opts.scope, homeDir: opts.home, projectRoot: opts.root });
  const envOpts = {
    homeDir: opts.home,
    homeExplicit: opts.homeExplicit,
    configRoot: opts.configRoot,
    appDir: opts.appDir,
    projectRoot: opts.root,
  };

  if (opts.cmd === "list") {
    const detected = [...ADAPTERS.values()].map((a) => {
      const hs = detectRunningHost(a.id);
      return {
        ...a.detect(envOpts),
        tier: a.tier,
        capabilities: a.capabilities,
        hostRunning: {
          running: hs.running,
          status: hs.status,
          processes: hs.matchedProcesses,
        },
        components: a.plan({ repoRoot, scope: opts.scope, mode: opts.mode, ...envOpts }).map((x) => ({
          kind: x.kind,
          name: x.name,
          version: x.version,
          mode: x.mode,
          degraded: x.degraded,
        })),
      };
    });
    return { exitCode: 0, payload: { cmd: "list", repoRoot, lockPath, harnesses: detected } };
  }

  const adapters = getAdapters(opts.harness);
  if (adapters.error) return { exitCode: 2, payload: { error: adapters.error } };

  // R6：校驗 --only 與 --exclude 中的組件名，未知組件回 exit 2
  const errOnly = validateComponentNames(adapters, opts.only, "--only");
  if (errOnly) return { exitCode: 2, payload: { error: errOnly } };
  const errExclude = validateComponentNames(adapters, opts.exclude, "--exclude");
  if (errExclude) return { exitCode: 2, payload: { error: errExclude } };

  if (opts.cmd === "doctor") {
    const report = runDoctor({
      adapters: ADAPTERS,
      lockPath,
      repoRoot,
      harness: opts.harness,
      envOpts,
      fixDryRun: opts.fixDryRun,
    });
    return { exitCode: report.ok ? 0 : 1, payload: { cmd: "doctor", lockPath, ...report } };
  }

  if (opts.cmd === "uninstall") {
    try {
      const out = executeUninstall({
        lockPath,
        harness: opts.harness,
        scope: opts.scope,
        only: opts.only,
        dryRun: opts.dryRun,
      });
      return { exitCode: 0, payload: { cmd: "uninstall", ...out } };
    } catch (err) {
      return {
        exitCode: 1,
        payload: {
          error: String(err?.message ?? err),
          ...(err?.code ? { code: err.code } : {}),
          ...(err?.hostRunning ? { hostRunning: err.hostRunning } : {}),
        },
      };
    }
  }

  const actions = [];
  for (const a of adapters) {
    actions.push(
      ...a.plan({
        repoRoot,
        scope: opts.scope,
        mode: opts.mode,
        only: opts.only,
        exclude: opts.exclude,
        ...envOpts,
      }),
    );
  }

  if (opts.cmd === "diff") {
    try {
      const diffs = computeDiff(actions, { lockPath });
      // 舊鎖檔還在時，not-installed 的意思是「由舊 harness 管理」，不是「沒裝」—— 把這件事說出來。
      const legacyLockfiles = findLegacyLockfiles(lockPath);
      return {
        exitCode: 0,
        payload: { cmd: "diff", lockPath, diffs, ...(legacyLockfiles.length ? { legacyLockfiles, hint: LEGACY_LOCK_HINT } : {}) },
      };
    } catch (err) {
      return {
        exitCode: 1,
        payload: {
          error: String(err?.message ?? err),
          ...(err?.code ? { code: err.code } : {}),
          ...(err?.hostRunning ? { hostRunning: err.hostRunning } : {}),
        },
      };
    }
  }

  try {
    const out = executeActions(actions, {
      lockPath,
      sourceRepo: repoRoot,
      dryRun: opts.dryRun,
      force: opts.force,
      updateOnly: opts.cmd === "update",
    });
    return { exitCode: 0, payload: { cmd: opts.cmd, ...out } };
  } catch (err) {
    if (err instanceof ConflictError) return { exitCode: 3, payload: { error: err.message, code: err.code } };
    return {
      exitCode: 1,
      payload: {
        error: String(err?.message ?? err),
        ...(err?.code ? { code: err.code } : {}),
        ...(err?.hostRunning ? { hostRunning: err.hostRunning } : {}),
        ...(typeof err?.rolledBack === "boolean" ? { rolledBack: err.rolledBack } : {}),
      },
    };
  }
}

function printHuman(res) {
  const p = res.payload;
  if (p.error) {
    console.error(`❌ ${p.error}`);
    return;
  }
  if (p.cmd === "list") {
    for (const h of p.harnesses) {
      const from = h.resolvedFrom ? ` from=${h.resolvedFrom}` : "";
      const hostInfo = h.hostRunning
        ? h.hostRunning.running
          ? ` host=running(${h.hostRunning.processes.join(",")})`
          : ` host=${h.hostRunning.status}`
        : "";
      const linkInfo = h.isLink ? ` [link → ${h.resolvedConfigRoot ?? "broken"}]` : "";
      console.log(`[${h.id}] installed=${h.installed} root=${h.configRoot}${linkInfo}${from}${hostInfo}`);
      for (const c of h.components) {
        console.log(`  - ${c.kind}:${c.name}@${c.version} (${c.mode})${c.degraded.length ? ` [DEGRADED: ${c.degraded.join("; ")}]` : ""}`);
      }
    }
    return;
  }
  if (p.cmd === "doctor") {
    for (const c of p.checks) {
      const icon = c.severity === "PASS" ? "✅" : c.severity === "WARN" ? "⚠️" : c.severity === "INFO" ? "ℹ️" : "❌";
      console.log(`  ${icon} [${c.code}] ${c.subject} — ${c.message}`);
    }
    if (Array.isArray(p.fixSuggestions) && p.fixSuggestions.length > 0) {
      console.log("\n建議修復指令（--fix-dry-run）：");
      for (const s of p.fixSuggestions) console.log(`  $ ${s}`);
    }
    console.log(`\n== doctor: ${p.ok ? "PASS" : `FAIL（${p.hardFails} 硬失敗 / ${p.warnings} 警告）`} ==`);
    return;
  }
  if (p.cmd === "diff") {
    for (const d of p.diffs) console.log(`  ${d.state.padEnd(26)} ${d.id} → ${d.targetPath}`);
    if (p.hint) console.log(`\n⚠️ ${p.hint}\n   ${p.legacyLockfiles.join("\n   ")}`);
    return;
  }
  console.log(`[${p.cmd}]${p.dryRun ? " (DRY-RUN)" : ""} lock=${p.lockPath}`);
  if (p.hostRunning?.running) {
    console.log(
      `  ℹ️ 宿主運行中（${p.hostRunning.processes.join(", ")}）—— 如遇鎖定將啟用 per-file-atomic 逐檔原子熱更新；鉤子變更將於重開會話後生效`,
    );
  }
  for (const r of p.results ?? []) {
    const tags = [
      ...(r.swapStrategy === "per-file-atomic"
        ? [`per-file-atomic${r.degradeReason ? `: ${r.degradeReason}` : ""}`]
        : r.swapStrategy === "directory-atomic"
          ? ["directory-atomic"]
          : []),
      ...(r.sharedRefCount > 1 ? [`SHARED refs=${r.sharedRefCount}`] : []),
      ...(r.retainedByRefs > 0 ? [`RETAINED refs=${r.retainedByRefs}`] : []),
    ];
    const tagStr = tags.length ? ` [${tags.join(" | ")}]` : "";
    console.log(`  - ${r.status.padEnd(15)} ${r.id} (${r.mode ?? "-"}) → ${r.targetPath ?? ""}${tagStr}`);
    if (r.degraded?.length) console.log(`      DEGRADED: ${r.degraded.join("；")}`);
  }
}

function isDirectEntry(argv1, metaUrl) {
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return resolve(argv1) === resolve(fileURLToPath(metaUrl));
  }
}

export function main(argv = process.argv.slice(2)) {
  const res = runCli(argv);
  if (argv.includes("--json")) console.log(JSON.stringify(res.payload, null, 2));
  else printHuman(res);
  process.exit(res.exitCode);
}

if (isDirectEntry(process.argv[1], import.meta.url)) {
  main();
}
