// src/core/doctor.mjs — 跨 harness 診斷（D0 路徑與宿主進程先行、D1–D6、D7 技能結構／遮蔽／信任守衛）。唯讀。
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { portableAgent } from "./agent-def.mjs";
import { isLink, resolveInsideBase, resolveLinkTarget } from "./fs-ops.mjs";
import { hashDirectory, hashFileMap } from "./hash.mjs";
import { detectRunningHost } from "./host-detect.mjs";
import { LEGACY_LOCK_HINT, LEGACY_RESIDUAL_HINT, findLegacyLockfiles, readLockfile } from "./lockfile.mjs";
import { resolveSkillTargetDir } from "./planner.mjs";

const samePath = (a, b) =>
  process.platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

const SKIP_NESTED_DIRS = new Set([".git", "node_modules", ".mimosa", "__pycache__"]);

/** 掃描技能目錄子層是否存在巢狀 SKILL.md（深度 > 1），不跟隨符號連結。 */
function findNestedSkillMds(rootDir, currentDir = rootDir, depth = 0) {
  if (!existsSync(currentDir)) return [];
  const found = [];
  let entries;
  try {
    entries = readdirSync(currentDir);
  } catch {
    return [];
  }
  for (const name of entries) {
    if (SKIP_NESTED_DIRS.has(name)) continue;
    const abs = join(currentDir, name);
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      found.push(...findNestedSkillMds(rootDir, abs, depth + 1));
    } else if (depth >= 1 && name === "SKILL.md") {
      found.push(relative(rootDir, abs).split(sep).join("/"));
    }
  }
  return found;
}

function selectTargetAdapters(adapters, harness) {
  if (!harness || harness === "all") return [...adapters.values()];
  const ids = harness.split(",").map((s) => s.trim()).filter(Boolean);
  return ids.map((id) => adapters.get(id)).filter(Boolean);
}

export function runDoctor({
  adapters,
  lockPath,
  repoRoot,
  harness = null,
  envOpts = {},
  fixDryRun = false,
  detectHost = detectRunningHost,
}) {
  const checks = [];
  const fixSuggestions = [];
  const push = (code, severity, subject, message) => checks.push({ code, severity, subject, message });
  // 警告數一律由 checks 推導，三條返回路徑才不會各算各的。
  const warnCount = () => checks.filter((c) => c.severity === "WARN").length;

  // D0：先報路徑、探測來源與宿主進程狀態（即使尚未建立鎖檔或鎖檔損毀也要先回報）
  const targetAdapters = selectTargetAdapters(adapters, harness);
  const detections = {};
  const hostStatus = {};
  push("D0", "INFO", "siltloop", `repoRoot=${repoRoot}，lockPath=${lockPath}`);
  for (const adapter of targetAdapters) {
    if (typeof adapter.detect === "function") {
      const det = adapter.detect(envOpts);
      detections[adapter.id] = det;
      const rootDisplay = det.isLink
        ? `${det.configRoot} [link → ${det.resolvedConfigRoot ?? "broken"}]`
        : det.resolvedConfigRoot && !samePath(det.resolvedConfigRoot, det.configRoot)
          ? `${det.configRoot}（real=${det.resolvedConfigRoot}）`
          : det.configRoot;
      const statePart = det.installState ? `，state=${det.installState}` : "";
      const agentsPart = det.agentsDir ? `，agentsDir=${det.agentsDir}` : "";
      push(
        "D0",
        "INFO",
        adapter.id,
        `configRoot=${rootDisplay}（from=${det.resolvedFrom ?? "default"}，installed=${det.installed}${statePart}），skillsDir=${det.skillsDir ?? "-"}，pluginsDir=${det.pluginsDir ?? "-"}${agentsPart}`,
      );
    }
    const hs = detectHost(adapter.id);
    hostStatus[adapter.id] = hs;
    if (hs.running) {
      push(
        "D0",
        "INFO",
        `${adapter.id}:host`,
        `宿主進程運行中（${hs.matchedProcesses.join(", ")}）—— 更新遇鎖定時將啟用 per-file-atomic 逐檔原子熱更新`,
      );
    } else if (hs.checked) {
      push("D0", "INFO", `${adapter.id}:host`, `未偵測到宿主運行中（${hs.method}）`);
    } else {
      push("D0", "INFO", `${adapter.id}:host`, `宿主進程狀態未知（unknown：${hs.error ?? hs.method}）`);
    }
  }
  const pathsSummary = { repoRoot, lockPath, harnesses: detections };

  // 同目錄留有舊版鎖檔時提示遷移，避免舊→新交接靜默空轉
  const legacyFiles = findLegacyLockfiles(lockPath);

  // D1：鎖檔完整性
  const loaded = readLockfile(lockPath, repoRoot);
  if (!loaded.exists) {
    push("D1", "WARN", lockPath, "尚未建立鎖檔（尚未執行過 install）");
    for (const lp of legacyFiles) push("D1", "WARN", lp, LEGACY_LOCK_HINT);
    // S1：宿主層唯讀契約核查（如 ZCode metadataBudget 與市場對帳）不依賴鎖檔條目，對已安裝的目標 harness 一律執行
    for (const adapter of targetAdapters) {
      if (typeof adapter.checkContract !== "function") continue;
      if (!detections[adapter.id]?.installed) continue;
      for (const c of adapter.checkContract({ repoRoot, ...envOpts }, [])) {
        push("D5", c.severity, c.subject, c.message);
      }
    }
    const hardFails = checks.filter((c) => c.severity === "FAIL").length;
    return {
      ok: hardFails === 0,
      hardFails,
      warnings: warnCount(),
      paths: pathsSummary,
      hostStatus,
      checks,
      ...(fixDryRun
        ? {
            fixSuggestions: [
              ...(legacyFiles.length ? ["# 先完成上面舊版鎖檔的遷移提示，再執行："] : []),
              `siltloop install --harness ${harness ?? "antigravity"}`,
            ],
          }
        : {}),
    };
  }
  for (const lp of legacyFiles) {
    push("D1", "WARN", lp, LEGACY_RESIDUAL_HINT);
  }
  if (loaded.error) {
    push("D1", "FAIL", lockPath, loaded.error);
    return {
      ok: false,
      hardFails: 1,
      warnings: warnCount(),
      paths: pathsSummary,
      hostStatus,
      checks,
      ...(fixDryRun ? { fixSuggestions } : {}),
    };
  }
  push("D1", "PASS", lockPath, `鎖檔合法（schema v${loaded.data.schemaVersion}，${loaded.data.entries.length} 條登記）`);

  const harnessSet =
    harness && harness !== "all"
      ? new Set(harness.split(",").map((s) => s.trim()).filter(Boolean))
      : null;
  const entries = loaded.data.entries.filter((e) => !harnessSet || harnessSet.has(e.harness));

  // R7：依每筆條目的 (harness, scope) 產生當前源計畫，確保 project scope 也能檢查 D2
  const actionsById = new Map();
  const seenPairs = new Set(entries.map((e) => `${e.harness}::${e.scope ?? "user"}`));
  const seenHarnesses = new Set(entries.map((e) => e.harness));
  for (const pair of seenPairs) {
    const [h, sc] = pair.split("::");
    const adapter = adapters.get(h);
    if (!adapter) {
      push("D1", "FAIL", h, `鎖檔內有未知 harness：${h}`);
      continue;
    }
    const plan = adapter.plan({ repoRoot, scope: sc, ...envOpts });
    for (const act of plan) {
      actionsById.set(`${act.harness}:${act.scope}:${act.kind}:${act.name}`, act);
    }
  }

  for (const e of entries) {
    // R3：檢查鎖檔內 ownedFiles 是否有越界路徑
    if (e.mode === "copy" && Array.isArray(e.ownedFiles)) {
      const baseForOwned = e.targetType === "file" ? dirname(e.targetPath) : e.targetPath;
      const bad = e.ownedFiles.filter((rel) => !resolveInsideBase(baseForOwned, rel));
      if (bad.length > 0) {
        push("D1", "FAIL", e.id, `鎖檔含越界 ownedFiles 路徑：${bad.join(", ")}`);
      }
    }

    // D2：源漂移
    const current = actionsById.get(e.id);
    if (current && current.sourceSha256 !== e.sourceSha256) {
      push("D2", "WARN", e.id, `倉內真源已更新（建議執行 siltloop update --harness ${e.harness}）`);
      fixSuggestions.push(`siltloop update --harness ${e.harness} --only ${e.name}`);
    } else if (current) {
      push("D2", "PASS", e.id, "倉內真源雜湊一致");
    }

    // D3 & D4：裝態篡改與連結健康
    if (e.mode === "junction") {
      if (!isLink(e.targetPath)) {
        push("D4", "FAIL", e.id, `預期為目錄連結但缺失或非連結：${e.targetPath}（可執行 update 修復）`);
        fixSuggestions.push(`siltloop update --harness ${e.harness} --only ${e.name}`);
      } else {
        const resolved = resolveLinkTarget(e.targetPath);
        if (!resolved) {
          push("D4", "FAIL", e.id, `懸空連結（目標不存在）：${e.targetPath}`);
        } else if (e.linkTarget && !samePath(resolved, e.linkTarget)) {
          push("D4", "FAIL", e.id, `連結目標漂移：預期 ${e.linkTarget}，實際 ${resolved}（可執行 update 修復）`);
          fixSuggestions.push(`siltloop update --harness ${e.harness} --only ${e.name}`);
        } else {
          push("D4", "PASS", e.id, `目錄連結健康 → ${resolved}`);
        }
      }
    } else if (e.targetType === "file") {
      if (!existsSync(e.targetPath) || isLink(e.targetPath)) {
        push("D3", "FAIL", e.id, `安裝目標檔案不存在或為連結：${e.targetPath}（可執行 update 修復）`);
        fixSuggestions.push(`siltloop update --harness ${e.harness} --only ${e.name}`);
      } else {
        const raw = readFileSync(e.targetPath, "utf-8");
        const name = basename(e.targetPath);
        const actual = e.portableSha256
          ? hashFileMap({ [name]: portableAgent(raw) })
          : hashFileMap({ [name]: raw });
        const expected = e.portableSha256 ?? e.renderedSha256;
        if (actual !== expected) {
          push(
            "D3",
            "FAIL",
            e.id,
            `安裝態已漂移或被改動：${e.targetPath}（可執行 siltloop update --harness ${e.harness} 修復）`,
          );
          fixSuggestions.push(`siltloop update --harness ${e.harness} --only ${e.name}`);
        } else {
          push(
            "D3",
            "PASS",
            e.id,
            e.portableSha256 ? "安裝態可移植雜湊一致（忽略本機 model/thoughtLevel）" : "安裝態檔案雜湊一致",
          );
        }
      }
    } else {
      if (!existsSync(e.targetPath)) {
        push("D3", "FAIL", e.id, `安裝目標目錄不存在：${e.targetPath}（可執行 update 修復）`);
        fixSuggestions.push(`siltloop update --harness ${e.harness} --only ${e.name}`);
      } else {
        const actual = hashDirectory(e.targetPath, e.ownedFiles);
        if (actual !== e.renderedSha256) {
          push(
            "D3",
            "FAIL",
            e.id,
            `安裝態已漂移或被改動（ownedFiles 雜湊不符）：${e.targetPath}（可執行 siltloop update --harness ${e.harness} 修復）`,
          );
          fixSuggestions.push(`siltloop update --harness ${e.harness} --only ${e.name}`);
        } else {
          push("D3", "PASS", e.id, `安裝態逐檔雜湊一致（${e.ownedFiles.length} 檔）`);
        }
      }
    }

    // D6：降級清單可視化
    if (Array.isArray(e.degraded) && e.degraded.length > 0) {
      push("D6", "INFO", e.id, `顯式降級：${e.degraded.join("；")}`);
    }

    // D7：技能結構守衛（深度 <= maxSkillDepth、SKILL.md 為實體檔案、native_first 遮蔽警告、requiresProjectTrust 提醒）
    if (e.kind === "skill") {
      const adapter = adapters.get(e.harness);
      const caps = adapter?.capabilities ?? {};
      const maxDepth = caps.maxSkillDepth ?? 1;
      const entryScope = e.scope ?? "user";

      if (existsSync(e.targetPath)) {
        let structureOk = true;

        // 1. 深度檢查：相對於技能根目錄的層數 + 目錄內不可藏巢狀 SKILL.md
        const expectedSkillsRoot = resolveSkillTargetDir({
          capabilities: caps,
          scope: entryScope,
          homeDir: envOpts.homeDir,
          configRoot: envOpts.configRoot,
          projectRoot: envOpts.projectRoot,
        });
        if (expectedSkillsRoot) {
          const normRoot = resolve(expectedSkillsRoot);
          const normTarget = resolve(e.targetPath);
          const prefix = normRoot.endsWith(sep) ? normRoot : normRoot + sep;
          if (normTarget.toLowerCase().startsWith(prefix.toLowerCase())) {
            const relParts = relative(normRoot, normTarget).split(sep).filter(Boolean);
            if (relParts.length > maxDepth) {
              structureOk = false;
              push("D7", "FAIL", e.id, `技能路徑深度（${relParts.length}）超過 maxSkillDepth=${maxDepth}：${e.targetPath}`);
            }
          }
        }
        const nestedSkillMds = findNestedSkillMds(e.targetPath);
        if (nestedSkillMds.length > 0) {
          structureOk = false;
          push("D7", "FAIL", e.id, `技能目錄含深層巢狀 SKILL.md（超過 maxSkillDepth=${maxDepth}）：${nestedSkillMds.join(", ")}`);
        }

        // 2. SKILL.md 實體檔案檢查（允許技能目錄本身為 junction，嚴禁單檔 SKILL.md 為 symlink）
        const skillMdPath = join(e.targetPath, "SKILL.md");
        if (isLink(skillMdPath)) {
          structureOk = false;
          push("D7", "FAIL", e.id, `SKILL.md 為單檔符號連結，依規格 D-SK5 必須為實體檔案：${skillMdPath}`);
        } else if (!existsSync(skillMdPath)) {
          structureOk = false;
          push("D7", "FAIL", e.id, `技能目錄缺少 SKILL.md：${skillMdPath}`);
        } else if (!lstatSync(skillMdPath).isFile()) {
          structureOk = false;
          push("D7", "FAIL", e.id, `SKILL.md 非實體檔案：${skillMdPath}`);
        }

        if (structureOk) {
          push("D7", "PASS", e.id, `技能結構合規（深度 <= ${maxDepth}，SKILL.md 為實體檔案）`);
        }
      }

      // 3. native_first 遮蔽警告
      if (entryScope === "project" && caps.nativeVsAgentsPrecedence === "native_first") {
        const projectRoot = envOpts.projectRoot ?? process.cwd();
        const nativeRel = caps.nativeProjectSkillsDir ?? `.${e.harness}/skills`;
        const nativeSkillPath = join(projectRoot, ...nativeRel.split("/"), e.name);
        if (!samePath(nativeSkillPath, e.targetPath) && (existsSync(nativeSkillPath) || isLink(nativeSkillPath))) {
          push(
            "D7",
            "WARN",
            e.id,
            `原生目錄存在同名技能（${nativeSkillPath}），依 native_first 優先級將遮蔽共享技能：${e.targetPath}`,
          );
        }
      }

      // 4. requiresProjectTrust 提醒
      if (entryScope === "project" && caps.requiresProjectTrust === true) {
        push("D7", "WARN", e.id, `宿主 ${e.harness} 需要先信任此專案才會載入專案級技能（requiresProjectTrust=true）`);
      }
    }
  }

  // D5：宿主契約檢查（S1：含已安裝目標 harness 的宿主層核查，不限鎖檔已有條目者）
  const contractHarnesses = new Set([
    ...seenHarnesses,
    ...targetAdapters.filter((a) => detections[a.id]?.installed).map((a) => a.id),
  ]);
  for (const h of contractHarnesses) {
    const adapter = adapters.get(h);
    if (!adapter || typeof adapter.checkContract !== "function") continue;
    const hEntries = entries.filter((e) => e.harness === h);
    for (const c of adapter.checkContract({ repoRoot, ...envOpts }, hEntries)) {
      push("D5", c.severity, c.subject, c.message);
    }
  }

  const hardFails = checks.filter((c) => c.severity === "FAIL").length;
  const warnings = warnCount();
  return {
    ok: hardFails === 0,
    hardFails,
    warnings,
    paths: pathsSummary,
    hostStatus,
    checks,
    ...(fixDryRun ? { fixSuggestions: [...new Set(fixSuggestions)] } : {}),
  };
}
