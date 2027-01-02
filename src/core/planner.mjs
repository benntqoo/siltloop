// src/core/planner.mjs — 交易式預檢（R2）＋暫存原子切換（R4）＋EPERM/EBUSY 逐檔熱更新＋共享參考計數＋能力驅動技能落點＋裝態漂移修復（R5）＋owned-only 卸載。
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { portableAgent } from "./agent-def.mjs";
import { mergeJsonConfigSafe } from "./config-merge.mjs";
import {
  atomicWriteFile,
  createDirLink,
  formatBackupStamp,
  hotUpdateDirectoryFiles,
  isLink,
  removeLinkOnly,
  removeOwnedFiles,
  resolveInsideBase,
  resolveLinkTarget,
} from "./fs-ops.mjs";
import { codePointSort, hashDirectory, hashFileMap, walkRelativeFiles } from "./hash.mjs";
import { detectRunningHost, isLockError, summarizeHostRunning } from "./host-detect.mjs";
import {
  LEGACY_LOCK_HINT,
  countTargetRefs,
  entryId,
  findEntriesByTargetPath,
  findLegacyLockfiles,
  normalizeTargetPath,
  readLockfile,
  removeEntry,
  upsertEntry,
  writeLockfile,
} from "./lockfile.mjs";

export class ConflictError extends Error {
  constructor(message) {
    super(message);
    this.code = "CONFLICT";
    this.exitCode = 3;
  }
}

const samePath = (a, b) =>
  process.platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

function getByDotPath(obj, dotPath) {
  const parts = String(dotPath).split(".").filter(Boolean);
  let cur = obj;
  for (const k of parts) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = cur[k];
  }
  return cur;
}

function setByDotPath(obj, dotPath, value) {
  const parts = String(dotPath).split(".").filter(Boolean);
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!cur[k] || typeof cur[k] !== "object" || Array.isArray(cur[k])) cur[k] = {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
}

function arrayValueEquals(a, b, matchPath = true) {
  if (typeof a === "string" && typeof b === "string" && matchPath) return samePath(a, b);
  return a === b;
}

function sameConfigPatch(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === "json-array-add") {
    const matchPath = a.matchPath !== false && b.matchPath !== false;
    return (
      samePath(a.filePath, b.filePath) &&
      a.keyPath === b.keyPath &&
      arrayValueEquals(a.value, b.value, matchPath)
    );
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

function configPatchesEqual(prevPatches, nextPatches) {
  const a = Array.isArray(prevPatches) ? prevPatches : [];
  const b = Array.isArray(nextPatches) ? nextPatches : [];
  if (a.length !== b.length) return false;
  return (
    a.every((pa) => b.some((pb) => sameConfigPatch(pa, pb))) &&
    b.every((pb) => a.some((pa) => sameConfigPatch(pa, pb)))
  );
}

function inspectConfigPatch(patch) {
  if (!patch || patch.type !== "json-array-add") return { status: "applied" };
  if (!existsSync(patch.filePath)) return { status: "not_applied" };
  let data;
  try {
    data = JSON.parse(readFileSync(patch.filePath, "utf-8"));
  } catch (err) {
    return {
      status: "error",
      error: new Error(
        `無法解析設定檔 JSON（${patch.filePath}）：${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      ),
    };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {
      status: "error",
      error: new Error(`設定檔頂層必須是 JSON 物件（${patch.filePath}）`),
    };
  }
  const arr = getByDotPath(data, patch.keyPath);
  if (!Array.isArray(arr)) return { status: "not_applied" };
  const applied = arr.some((item) => arrayValueEquals(item, patch.value, patch.matchPath !== false));
  return { status: applied ? "applied" : "not_applied" };
}

function isConfigPatchApplied(patch) {
  return inspectConfigPatch(patch).status === "applied";
}

function applyConfigPatches(patches, { dryRun = false } = {}) {
  const applied = [];
  for (const patch of patches ?? []) {
    if (patch.type !== "json-array-add") {
      throw new Error(`不支援的 configPatch 類型：${patch.type}`);
    }
    if (!dryRun && isConfigPatchApplied(patch)) {
      applied.push(patch);
      continue;
    }
    mergeJsonConfigSafe({
      filePath: patch.filePath,
      allowedPaths: [patch.keyPath],
      dryRun,
      apply: (cfg) => {
        const cur = getByDotPath(cfg, patch.keyPath);
        const list = Array.isArray(cur) ? [...cur] : [];
        if (!list.some((item) => arrayValueEquals(item, patch.value, patch.matchPath !== false))) {
          list.push(patch.value);
        }
        setByDotPath(cfg, patch.keyPath, list);
        return cfg;
      },
      validate: (next) => {
        const arr = getByDotPath(next, patch.keyPath);
        if (!Array.isArray(arr) || !arr.some((item) => arrayValueEquals(item, patch.value, patch.matchPath !== false))) {
          throw new Error(`configPatch 驗證失敗：${patch.keyPath} 缺少 ${patch.value}`);
        }
      },
    });
    applied.push(patch);
  }
  return applied;
}

function revertConfigPatches(patches, remainingEntries) {
  for (const patch of patches ?? []) {
    if (patch.type !== "json-array-add") continue;
    const stillReferenced = (remainingEntries ?? []).some((other) =>
      (other.configPatches ?? []).some((p) => sameConfigPatch(p, patch)),
    );
    if (stillReferenced) continue;
    if (!existsSync(patch.filePath)) continue;
    const inspected = inspectConfigPatch(patch);
    if (inspected.status === "error") throw inspected.error;
    if (inspected.status !== "applied") continue;
    mergeJsonConfigSafe({
      filePath: patch.filePath,
      allowedPaths: [patch.keyPath],
      apply: (cfg) => {
        const cur = getByDotPath(cfg, patch.keyPath);
        if (!Array.isArray(cur)) return cfg;
        const filtered = cur.filter((item) => !arrayValueEquals(item, patch.value, patch.matchPath !== false));
        setByDotPath(cfg, patch.keyPath, filtered);
        return cfg;
      },
      validate: (next) => {
        const arr = getByDotPath(next, patch.keyPath);
        if (!Array.isArray(arr)) {
          throw new Error(`configPatch 回退驗證失敗：${patch.keyPath} 不是陣列`);
        }
      },
    });
  }
}

function revertStaleConfigPatches(prev, nextPatches, lock, entryIdStr) {
  const prevPatches = Array.isArray(prev?.configPatches) ? prev.configPatches : [];
  if (prevPatches.length === 0) return;
  const next = Array.isArray(nextPatches) ? nextPatches : [];
  const stale = prevPatches.filter((oldP) => !next.some((newP) => sameConfigPatch(oldP, newP)));
  if (stale.length === 0) return;
  const remainingEntries = lock.entries.filter((other) => other.id !== entryIdStr);
  revertConfigPatches(stale, remainingEntries);
}

/** 依 adapter.capabilities 決定技能根目錄（projectSkillsDir / userSkillsDir），保留 configRoot 顯式覆寫。 */
export function resolveSkillTargetDir({
  capabilities,
  scope = "project",
  homeDir = homedir(),
  configRoot = null,
  projectRoot = process.cwd(),
}) {
  if (scope === "project") {
    const rel = capabilities?.projectSkillsDir;
    if (!rel) return null;
    return join(projectRoot, ...rel.split("/"));
  }
  const userDir = capabilities?.userSkillsDir;
  if (!userDir) return null;
  if (configRoot && userDir === "~/.gemini/config/skills") {
    return join(configRoot, "skills");
  }
  if (userDir.startsWith("~/")) {
    return join(homeDir, ...userDir.slice(2).split("/"));
  }
  return resolve(userDir);
}

/** 依 adapter.capabilities.defaultSkillMode 決定 --mode auto 的落盤模式；顯式 copy/junction 一律覆寫。 */
export function resolveSkillMode({ capabilities, mode = "auto" }) {
  if (mode === "copy" || mode === "junction") return mode;
  return capabilities?.defaultSkillMode ?? "junction";
}

/** 依 adapter.capabilities 產出單一技能的標準計畫動作。 */
export function planSkillAction({
  adapter,
  scope = null,
  mode = "auto",
  name,
  version,
  sourceDir,
  homeDir = homedir(),
  configRoot = null,
  projectRoot = process.cwd(),
  degraded = [],
}) {
  const effectiveScope = scope ?? adapter?.capabilities?.defaultSkillScope ?? "project";
  const skillsRoot = resolveSkillTargetDir({
    capabilities: adapter?.capabilities,
    scope: effectiveScope,
    homeDir,
    configRoot,
    projectRoot,
  });
  if (!skillsRoot) return null;

  const skillMode = resolveSkillMode({ capabilities: adapter?.capabilities, mode });
  const sourceSha256 = hashDirectory(sourceDir);
  const act = {
    harness: adapter.id,
    scope: effectiveScope,
    kind: "skill",
    name,
    version,
    mode: skillMode,
    targetPath: join(skillsRoot, name),
    sourceSha256,
    degraded,
  };
  if (skillMode === "junction") {
    act.linkTarget = sourceDir;
    act.renderedSha256 = sourceSha256;
  } else {
    const files = {};
    for (const rel of walkRelativeFiles(sourceDir)) {
      files[rel] = readFileSync(join(sourceDir, ...rel.split("/")));
    }
    act.files = files;
    act.renderedSha256 = hashFileMap(files);
  }
  return act;
}

/**
 * S1：共享技能相容性判定 —— 必須同 kind("skill")、同名、同模式（junction/copy），
 * 且 junction 指向同一來源、copy 擁有相同 sourceSha256 與 renderedSha256。
 */
function isPeerCompatibleWithAction(act, peer) {
  if (act.kind !== "skill" || peer.kind !== "skill" || peer.name !== act.name) return false;
  if (peer.mode !== act.mode) return false;
  if (act.mode === "junction") {
    return Boolean(peer.linkTarget && act.linkTarget && samePath(peer.linkTarget, act.linkTarget));
  }
  return peer.sourceSha256 === act.sourceSha256 && peer.renderedSha256 === act.renderedSha256;
}

function isSharedSkillCompatible(act, peers) {
  return peers.length > 0 && peers.every((p) => isPeerCompatibleWithAction(act, p));
}

function describePeerMismatch(act, peers) {
  const first = peers[0];
  const owners = peers.map((p) => `${p.harness}(${p.mode})`).join(", ");
  if (first.mode !== act.mode) {
    return `共享技能目標已被 ${owners} 佔用，模式不一致（既有 ${first.mode} vs 本次 ${act.mode}）；請統一 --mode 或先卸載既有引用：${act.targetPath}`;
  }
  return `共享技能目標已被 ${owners} 佔用，來源或內容不一致；請統一真源或先卸載既有引用：${act.targetPath}`;
}

function wrapLockFailure(err, hostRunning, phase = "熱更新") {
  const procStr = hostRunning?.processes?.length ? `（${hostRunning.processes.join(", ")}）` : "";
  const rbNote =
    err.rolledBack === true
      ? "已完整回滾，原安裝態未受損。"
      : err.rolledBack === false
        ? `警告：部分檔案回滾失敗（${(err.rollbackFailures ?? []).map((f) => f.rel).join(", ")}），請執行 siltloop doctor 檢查。`
        : "原安裝態未變。";
  const msg = hostRunning?.running
    ? `目標宿主運行中${procStr}且檔案被鎖定（${err.code}），無法完成${phase}；請先關閉宿主進程後再重試。${rbNote}`
    : `目標檔案被鎖定（${err.code}），無法完成${phase}；請確認沒有程式佔用該目錄後再重試。${rbNote}`;
  const wrapped = new Error(msg, { cause: err });
  wrapped.code = err.code;
  wrapped.rolledBack = err.rolledBack;
  wrapped.rollbackFailures = err.rollbackFailures;
  wrapped.hostRunning = hostRunning;
  return wrapped;
}

function isInstallDrifted(prev) {
  if (!prev) return false;
  if (Array.isArray(prev.configPatches) && prev.configPatches.some((p) => !isConfigPatchApplied(p))) {
    return true;
  }
  if (prev.mode === "junction") {
    if (!isLink(prev.targetPath)) return true;
    const resolved = resolveLinkTarget(prev.targetPath);
    return !resolved || !prev.linkTarget || !samePath(resolved, prev.linkTarget);
  }
  if (prev.targetType === "file") {
    if (!existsSync(prev.targetPath) || isLink(prev.targetPath)) return true;
    try {
      if (!lstatSync(prev.targetPath).isFile()) return true;
      const raw = readFileSync(prev.targetPath, "utf-8");
      const name = basename(prev.targetPath);
      if (prev.portableSha256) {
        return hashFileMap({ [name]: portableAgent(raw) }) !== prev.portableSha256;
      }
      return hashFileMap({ [name]: raw }) !== prev.renderedSha256;
    } catch {
      return true;
    }
  }
  if (!existsSync(prev.targetPath) || isLink(prev.targetPath)) return true;
  return hashDirectory(prev.targetPath, prev.ownedFiles) !== prev.renderedSha256;
}

/** R4：把全部檔案先寫入同目錄暫存夾並驗證全部 JSON 可解析，再回傳暫存夾路徑與渲染雜湊。 */
function stageCopyFiles(act) {
  const stageDir = `${act.targetPath}.tmp-${act.name}-${process.pid}-${Date.now()}`;
  const ownedFiles = Object.keys(act.files ?? {}).sort(codePointSort);
  try {
    mkdirSync(stageDir, { recursive: true });
    for (const rel of ownedFiles) {
      const abs = resolveInsideBase(stageDir, rel);
      if (!abs) throw new Error(`非法目標檔案路徑：${rel}`);
      mkdirSync(dirname(abs), { recursive: true });
      const data = act.files[rel];
      writeFileSync(abs, data, typeof data === "string" ? "utf-8" : undefined);
      if (rel.endsWith(".json")) {
        JSON.parse(readFileSync(abs, "utf-8"));
      }
    }
    const renderedSha256 = hashFileMap(act.files ?? {});
    return { stageDir, ownedFiles, renderedSha256 };
  } catch (err) {
    try {
      rmSync(stageDir, { recursive: true, force: true });
    } catch {}
    throw err;
  }
}

/** N1：不帶任何跳過表（包含 .git / node_modules / .mimosa / __pycache__）列出目錄內全部非目錄條目；不穿透符號連結。 */
function walkAllEntriesNoSkip(dir, base = dir) {
  if (!existsSync(dir) || isLink(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort(codePointSort)) {
    const abs = join(dir, name);
    const st = lstatSync(abs);
    if (st.isDirectory()) {
      out.push(...walkAllEntriesNoSkip(abs, base));
    } else {
      out.push(relative(base, abs).split(sep).join("/"));
    }
  }
  return out.sort(codePointSort);
}

/** 判斷目標目錄是否含有未登記於 prevOwned 的使用者檔案（不跳過任何子目錄）。 */
function hasUnownedFiles(targetPath, prevOwned) {
  if (!existsSync(targetPath) || isLink(targetPath)) return false;
  const ownedSet = new Set(prevOwned ?? []);
  const current = walkAllEntriesNoSkip(targetPath);
  return current.some((rel) => !ownedSet.has(rel));
}

/** 檢查 rel 是否與 nextSet 內的檔案路徑碰撞（同路徑、或以其為父路徑）。 */
function collidesWithPlannedFile(rel, nextSet) {
  if (nextSet.has(rel)) return true;
  for (const planned of nextSet) {
    if (rel.startsWith(`${planned}/`) || planned.startsWith(`${rel}/`)) return true;
  }
  return false;
}

/** 執行單一或多個計畫動作（install / update 共用）。 */
export function executeActions(
  actions,
  { lockPath, sourceRepo, dryRun = false, force = false, updateOnly = false, fsOps = {}, detectHost = detectRunningHost },
) {
  const loaded = readLockfile(lockPath, sourceRepo);
  if (loaded.error) throw new Error(loaded.error);
  let lock = loaded.data;

  // S2（§8.1-1）：寫盤前查詢目標宿主進程運行狀態
  const hostRunning = summarizeHostRunning(
    actions.map((a) => a.harness),
    { detectHost },
  );

  // R2：交易式唯讀預檢 —— 先掃完全部動作再動手寫任何檔案，確保 exit 3 零孤兒副作用
  const prepared = [];
  const batchTargets = new Map();
  for (const act of actions) {
    const id = entryId(act);
    const prev = lock.entries.find((e) => e.id === id) ?? null;

    if (updateOnly) {
      if (!prev) {
        prepared.push({ act, id, prev, isShared: false, skipStatus: "skipped", skipReason: "尚未安裝（update 只更新已裝項目）" });
        continue;
      }
      const drifted = isInstallDrifted(prev);
      const renderedMatch =
        prev.targetType === "file" && prev.portableSha256 && act.portableSha256
          ? prev.portableSha256 === act.portableSha256
          : prev.renderedSha256 === act.renderedSha256;
      const patchesMatch = configPatchesEqual(prev.configPatches, act.configPatches);
      if (
        !force &&
        prev.mode === act.mode &&
        prev.sourceSha256 === act.sourceSha256 &&
        renderedMatch &&
        patchesMatch &&
        !drifted
      ) {
        prepared.push({ act, id, prev, isShared: false, skipStatus: "unchanged", skipReason: "源、渲染與安裝態雜湊皆已對齊" });
        continue;
      }
    }

    const normTarget = normalizeTargetPath(act.targetPath);
    const lockPeers = findEntriesByTargetPath(lock, act.targetPath).filter((e) => e.id !== id);
    const batchPeer = batchTargets.get(normTarget) ?? null;
    const allPeers = [...lockPeers, ...(batchPeer ? [batchPeer] : [])];

    // S1：若有共享引用但模式或來源不一致，立即在預檢階段拒絕，絕不破壞既有安裝
    if (allPeers.length > 0 && !isSharedSkillCompatible(act, allPeers)) {
      throw new ConflictError(describePeerMismatch(act, allPeers));
    }

    const isShared = allPeers.length > 0 && isSharedSkillCompatible(act, allPeers);
    const targetExists = existsSync(act.targetPath) || isLink(act.targetPath);
    if (targetExists && !prev && !force && !isShared) {
      // 衝突又留有舊版鎖檔：多半是舊 harness 裝的 —— 提示先遷移，而不是讓人習慣性地 --force 硬蓋。
      const legacyHint = findLegacyLockfiles(lockPath).length ? `；${LEGACY_LOCK_HINT}` : "";
      throw new ConflictError(`目標位置已存在且未登記於鎖檔（請確認或加 --force${legacyHint}）：${act.targetPath}`);
    }
    if (isShared && !prev && !force && targetExists) {
      // 共享目標在磁碟上的實際形態也必須與本次模式一致
      if (act.mode === "junction" && !isLink(act.targetPath)) {
        throw new ConflictError(`共享目標磁碟形態為實體目錄而非連結，無法以 junction 共享：${act.targetPath}`);
      }
      if (act.mode === "copy" && isLink(act.targetPath)) {
        throw new ConflictError(`共享目標磁碟形態為連結而非實體目錄，無法以 copy 共享：${act.targetPath}`);
      }
    }
    if (act.mode === "junction" && !existsSync(act.linkTarget)) {
      throw new Error(`連結目標源目錄不存在：${act.linkTarget}`);
    }
    if (act.mode === "junction" && prev && prev.mode === "copy" && hasUnownedFiles(act.targetPath, prev.ownedFiles) && !force) {
      throw new ConflictError(`目標目錄含未登記檔案，無法從 copy 切換為 junction（請先移走或加 --force）：${act.targetPath}`);
    }
    if (Array.isArray(act.configPatches) && act.configPatches.length > 0) {
      applyConfigPatches(act.configPatches, { dryRun: true });
    }
    if (prev && Array.isArray(prev.configPatches) && prev.configPatches.length > 0) {
      const nextPatches = act.configPatches ?? [];
      const stale = prev.configPatches.filter((oldP) => !nextPatches.some((newP) => sameConfigPatch(oldP, newP)));
      const otherEntries = lock.entries.filter((other) => other.id !== id);
      for (const sp of stale) {
        const stillRef = otherEntries.some((other) => (other.configPatches ?? []).some((p) => sameConfigPatch(p, sp)));
        if (stillRef) continue;
        const inspected = inspectConfigPatch(sp);
        if (inspected.status === "error") throw inspected.error;
      }
    }
    batchTargets.set(normTarget, {
      harness: act.harness,
      kind: act.kind,
      name: act.name,
      mode: act.mode,
      linkTarget: act.linkTarget,
      sourceSha256: act.sourceSha256,
      renderedSha256: act.renderedSha256,
    });
    prepared.push({ act, id, prev, isShared, skipStatus: null });
  }

  const doDirRename = fsOps.renameDirSync ?? renameSync;
  const results = [];
  for (const item of prepared) {
    const { act, id, prev, isShared, skipStatus, skipReason } = item;
    if (skipStatus) {
      results.push({ id, status: skipStatus, reason: skipReason });
      continue;
    }

    if (dryRun) {
      results.push({
        id,
        status: prev ? "would-update" : "would-install",
        mode: act.mode,
        targetPath: act.targetPath,
        version: act.version,
        fileCount: act.targetType === "file" ? 1 : act.mode === "copy" ? Object.keys(act.files ?? {}).length : 0,
        linkTarget: act.mode === "junction" ? act.linkTarget : null,
        degraded: act.degraded ?? [],
        ...(isShared ? { shared: true } : {}),
      });
      continue;
    }

    if (act.mode === "junction") {
      const existingHealthyShared =
        isShared &&
        isLink(act.targetPath) &&
        (() => {
          const resolved = resolveLinkTarget(act.targetPath);
          return Boolean(resolved && samePath(resolved, act.linkTarget));
        })();

      if (!existingHealthyShared) {
        if (isLink(act.targetPath)) {
          removeLinkOnly(act.targetPath);
        } else if (existsSync(act.targetPath)) {
          if (prev && prev.mode === "copy") {
            removeOwnedFiles(act.targetPath, prev.ownedFiles ?? []);
          }
          if (existsSync(act.targetPath)) {
            if (force) rmSync(act.targetPath, { recursive: true, force: true });
            else throw new ConflictError(`目標位置仍有殘留檔案，無法建立連結：${act.targetPath}`);
          }
        }
        createDirLink(act.linkTarget, act.targetPath);
      }

      revertStaleConfigPatches(prev, [], lock, id);
      const entry = {
        id,
        harness: act.harness,
        scope: act.scope,
        kind: act.kind,
        name: act.name,
        version: act.version,
        mode: "junction",
        targetPath: act.targetPath,
        linkTarget: resolve(act.linkTarget),
        sourceSha256: act.sourceSha256,
        renderedSha256: act.sourceSha256,
        ownedFiles: [],
        ownedLinks: [act.targetPath],
        configPatches: [],
        degraded: act.degraded ?? [],
        installedAt: prev?.installedAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      lock = upsertEntry(lock, entry);
      const refCount = countTargetRefs(lock, act.targetPath);
      results.push({
        id,
        status: prev ? "updated" : "installed",
        mode: "junction",
        targetPath: act.targetPath,
        degraded: entry.degraded,
        ...(refCount > 1 ? { sharedRefCount: refCount } : {}),
      });
      continue;
    }

    if (act.targetType === "file") {
      try {
        if (isLink(act.targetPath)) {
          removeLinkOnly(act.targetPath);
        }
        atomicWriteFile(act.targetPath, act.content ?? "");
      } catch (err) {
        if (isLockError(err)) throw wrapLockFailure(err, hostRunning, "寫入");
        throw err;
      }
      revertStaleConfigPatches(prev, [], lock, id);
      const fileName = basename(act.targetPath);
      const entry = {
        id,
        harness: act.harness,
        scope: act.scope,
        kind: act.kind,
        name: act.name,
        version: act.version,
        mode: "copy",
        targetType: "file",
        targetPath: act.targetPath,
        sourceSha256: act.sourceSha256,
        renderedSha256: act.renderedSha256,
        ...(act.portableSha256 ? { portableSha256: act.portableSha256 } : {}),
        ownedFiles: [fileName],
        ownedLinks: [],
        configPatches: [],
        degraded: act.degraded ?? [],
        installedAt: prev?.installedAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      lock = upsertEntry(lock, entry);
      results.push({
        id,
        status: prev ? "updated" : "installed",
        mode: "copy",
        targetPath: act.targetPath,
        fileCount: 1,
        degraded: entry.degraded,
        swapStrategy: "file-atomic",
      });
      continue;
    }

    // R4 + N1 + M1/S4：copy 模式先暫存驗證，並把目標目錄內的未登記使用者檔（含 .git / node_modules）
    // 複製進暫存夾，再統一做整目錄原子切換；遇 EPERM/EBUSY 鎖定自動退回逐檔原子熱更新，
    // 並在寫鎖檔前重算磁碟雜湊確認與 renderedSha256 一致。
    const { stageDir, ownedFiles, renderedSha256 } = stageCopyFiles(act);
    const existingIdenticalShared =
      isShared &&
      existsSync(act.targetPath) &&
      !isLink(act.targetPath) &&
      hashDirectory(act.targetPath, ownedFiles) === renderedSha256;

    let hotUpdated = false;
    let swapStrategy = "directory-atomic";
    let degradeReason = null;

    if (existingIdenticalShared) {
      swapStrategy = "shared-reuse";
      try {
        if (existsSync(stageDir)) rmSync(stageDir, { recursive: true, force: true });
      } catch {}
    } else {
      const bakDir = `${act.targetPath}.bak-${formatBackupStamp()}-${process.pid}`;
      let movedOld = false;
      try {
        if (existsSync(act.targetPath) && !isLink(act.targetPath)) {
          const prevOwnedSet = new Set(prev?.mode === "copy" ? prev.ownedFiles ?? [] : []);
          const nextSet = new Set(ownedFiles);
          const unowned = walkAllEntriesNoSkip(act.targetPath).filter(
            (rel) => !prevOwnedSet.has(rel) && !collidesWithPlannedFile(rel, nextSet),
          );
          for (const rel of unowned) {
            const srcAbs = resolveInsideBase(act.targetPath, rel);
            const dstAbs = resolveInsideBase(stageDir, rel);
            if (!srcAbs || !dstAbs) continue;
            mkdirSync(dirname(dstAbs), { recursive: true });
            cpSync(srcAbs, dstAbs, { verbatimSymlinks: true });
          }
        }

        if (isLink(act.targetPath)) {
          removeLinkOnly(act.targetPath);
        } else if (existsSync(act.targetPath)) {
          doDirRename(act.targetPath, bakDir);
          movedOld = true;
        }
        mkdirSync(dirname(act.targetPath), { recursive: true });
        renameSync(stageDir, act.targetPath);
        if (movedOld) rmSync(bakDir, { recursive: true, force: true });
      } catch (err) {
        try {
          if (existsSync(stageDir)) rmSync(stageDir, { recursive: true, force: true });
          if (movedOld && !existsSync(act.targetPath) && existsSync(bakDir)) renameSync(bakDir, act.targetPath);
        } catch {}

        // M1 + G12：任一次目錄 rename（targetPath→bakDir 或 stageDir→targetPath）遇 EPERM/EBUSY 句柄占用時，
        // 於還原 bakDir 後統一退回逐檔原子熱更新（單檔失敗自動回滾）
        if (isLockError(err) && !isLink(act.targetPath)) {
          try {
            hotUpdateDirectoryFiles({
              targetDir: act.targetPath,
              files: act.files ?? {},
              prevOwnedFiles: prev?.mode === "copy" ? prev.ownedFiles ?? [] : [],
              ops: fsOps,
            });
          } catch (hotErr) {
            if (isLockError(hotErr)) throw wrapLockFailure(hotErr, hostRunning, "熱更新");
            throw hotErr;
          }
          // S4（§8.1-2 第 4 步）：重算磁碟 ownedFiles 雜湊確認與 renderedSha256 一致才寫鎖檔
          const verifiedSha = hashDirectory(act.targetPath, ownedFiles);
          if (verifiedSha !== renderedSha256) {
            throw new Error(`逐檔熱更新後雜湊校驗失敗（預期 ${renderedSha256}，實際 ${verifiedSha}）：${act.targetPath}`);
          }
          hotUpdated = true;
          swapStrategy = "per-file-atomic";
          degradeReason = `${err.code} on directory rename`;
        } else if (isLockError(err)) {
          throw wrapLockFailure(err, hostRunning, "寫入");
        } else {
          throw err;
        }
      }
    }

    const appliedPatches = applyConfigPatches(act.configPatches ?? [], { dryRun: false });
    revertStaleConfigPatches(prev, appliedPatches, lock, id);
    const entry = {
      id,
      harness: act.harness,
      scope: act.scope,
      kind: act.kind,
      name: act.name,
      version: act.version,
      mode: "copy",
      targetPath: act.targetPath,
      sourceSha256: act.sourceSha256,
      renderedSha256,
      ownedFiles,
      ownedLinks: [],
      configPatches: appliedPatches,
      degraded: act.degraded ?? [],
      installedAt: prev?.installedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    lock = upsertEntry(lock, entry);
    const refCount = countTargetRefs(lock, act.targetPath);
    results.push({
      id,
      status: prev ? "updated" : "installed",
      mode: "copy",
      targetPath: act.targetPath,
      fileCount: ownedFiles.length,
      degraded: entry.degraded,
      swapStrategy,
      ...(degradeReason ? { degradeReason } : {}),
      ...(hotUpdated ? { hotUpdated: true } : {}),
      ...(refCount > 1 ? { sharedRefCount: refCount } : {}),
    });
  }

  const mutated = results.some((r) => r.status === "installed" || r.status === "updated");
  if (!dryRun && mutated) {
    lock.sourceRepo = sourceRepo;
    writeLockfile(lockPath, lock);
  }
  return { lockPath, dryRun, hostRunning, results };
}

/** 嚴格 owned-only 卸載：僅刪除鎖檔中登記的檔案與連結，共享目標僅於參考計數歸零時才刪除磁碟目標。 */
export function executeUninstall({
  lockPath,
  harness = null,
  scope = null,
  only = null,
  dryRun = false,
  detectHost = detectRunningHost,
}) {
  const loaded = readLockfile(lockPath);
  if (loaded.error) throw new Error(loaded.error);
  let lock = loaded.data;

  const harnessSet =
    harness && harness !== "all"
      ? new Set(harness.split(",").map((s) => s.trim()).filter(Boolean))
      : null;
  const onlySet = only && only.length ? new Set(only) : null;
  const targets = lock.entries.filter((e) => {
    if (harnessSet && !harnessSet.has(e.harness)) return false;
    if (scope && e.scope !== scope) return false;
    if (onlySet && !onlySet.has(e.name)) return false;
    return true;
  });

  const hostRunning = summarizeHostRunning(
    targets.map((e) => e.harness),
    { detectHost },
  );

  const results = [];
  let simLock = dryRun ? { ...lock, entries: [...lock.entries] } : null;
  for (const e of targets) {
    if (dryRun) {
      const remainingRefs = countTargetRefs(simLock, e.targetPath, { excludeId: e.id });
      simLock = removeEntry(simLock, e.id);
      results.push({
        id: e.id,
        status: "would-uninstall",
        mode: e.mode,
        targetPath: e.targetPath,
        ownedFiles: e.ownedFiles?.length ?? 0,
        ownedLinks: e.ownedLinks?.length ?? 0,
        ...(remainingRefs > 0 ? { retainedByRefs: remainingRefs } : {}),
      });
      continue;
    }

    const remainingRefs = countTargetRefs(lock, e.targetPath, { excludeId: e.id });
    let removed = 0;
    if (remainingRefs === 0) {
      try {
        if (isLink(e.targetPath)) {
          if (removeLinkOnly(e.targetPath)) removed += 1;
        } else if (e.mode === "junction") {
          for (const l of e.ownedLinks ?? [e.targetPath]) {
            if (removeLinkOnly(l)) removed += 1;
          }
        } else if (e.targetType === "file") {
          if (existsSync(e.targetPath) && !isLink(e.targetPath)) {
            rmSync(e.targetPath, { force: true });
            removed = 1;
          }
        } else {
          removed = removeOwnedFiles(e.targetPath, e.ownedFiles ?? []);
        }
      } catch (err) {
        if (isLockError(err)) throw wrapLockFailure(err, hostRunning, "卸載");
        throw err;
      }
    }
    const remainingEntries = lock.entries.filter((other) => other.id !== e.id);
    if (Array.isArray(e.configPatches) && e.configPatches.length > 0) {
      try {
        revertConfigPatches(e.configPatches, remainingEntries);
      } catch (err) {
        if (isLockError(err)) throw wrapLockFailure(err, hostRunning, "卸載");
        throw err;
      }
    }
    lock = removeEntry(lock, e.id);
    results.push({
      id: e.id,
      status: "uninstalled",
      mode: e.mode,
      targetPath: e.targetPath,
      removed,
      ...(remainingRefs > 0 ? { retainedByRefs: remainingRefs } : {}),
    });
  }

  if (!dryRun && targets.length > 0) writeLockfile(lockPath, lock);
  return { lockPath, dryRun, hostRunning, results };
}

/** 唯讀比對鎖檔與當前倉內源／安裝態差異。 */
export function computeDiff(actions, { lockPath }) {
  const loaded = readLockfile(lockPath);
  if (loaded.error) throw new Error(loaded.error);
  const lock = loaded.data;
  const diffs = [];

  for (const act of actions) {
    const id = entryId(act);
    const prev = lock.entries.find((e) => e.id === id);
    if (!prev) {
      diffs.push({ id, state: "not-installed", targetPath: act.targetPath });
      continue;
    }
    const sourceChanged = prev.sourceSha256 !== act.sourceSha256;
    const installDrifted = isInstallDrifted(prev);
    const state =
      !sourceChanged && !installDrifted
        ? "in-sync"
        : sourceChanged && installDrifted
          ? "source-and-install-drifted"
          : sourceChanged
            ? "source-updated"
            : "install-drifted";
    diffs.push({ id, state, targetPath: prev.targetPath, sourceChanged, installDrifted });
  }
  return diffs;
}
