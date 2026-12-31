// src/core/planner.mjs — 交易式預檢（R2）＋暫存原子切換（R4）＋EPERM/EBUSY 逐檔熱更新＋共享參考計數＋能力驅動技能落點＋裝態漂移修復（R5）＋owned-only 卸載。
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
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
import { isLockError } from "./host-detect.mjs";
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

function isSharedSkillCompatible(act, peers) {
  return act.kind === "skill" && peers.length > 0 && peers.every((p) => p.kind === "skill" && p.name === act.name);
}

function isInstallDrifted(prev) {
  if (!prev) return false;
  if (prev.mode === "junction") {
    if (!isLink(prev.targetPath)) return true;
    const resolved = resolveLinkTarget(prev.targetPath);
    return !resolved || !prev.linkTarget || !samePath(resolved, prev.linkTarget);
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
  { lockPath, sourceRepo, dryRun = false, force = false, updateOnly = false, fsOps = {} },
) {
  const loaded = readLockfile(lockPath, sourceRepo);
  if (loaded.error) throw new Error(loaded.error);
  let lock = loaded.data;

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
      if (
        !force &&
        prev.mode === act.mode &&
        prev.sourceSha256 === act.sourceSha256 &&
        prev.renderedSha256 === act.renderedSha256 &&
        !drifted
      ) {
        prepared.push({ act, id, prev, isShared: false, skipStatus: "unchanged", skipReason: "源、渲染與安裝態雜湊皆已對齊" });
        continue;
      }
    }

    const normTarget = normalizeTargetPath(act.targetPath);
    const lockPeers = findEntriesByTargetPath(lock, act.targetPath).filter((e) => e.id !== id);
    const batchPeer = batchTargets.get(normTarget);
    const sharedWithLock = isSharedSkillCompatible(act, lockPeers);
    const sharedWithBatch = Boolean(
      batchPeer && act.kind === "skill" && batchPeer.kind === "skill" && batchPeer.name === act.name,
    );
    const isShared = sharedWithLock || sharedWithBatch;

    const targetExists = existsSync(act.targetPath) || isLink(act.targetPath);
    if (targetExists && !prev && !force && !isShared) {
      // 衝突又留有舊版鎖檔：多半是舊 harness 裝的 —— 提示先遷移，而不是讓人習慣性地 --force 硬蓋。
      const legacyHint = findLegacyLockfiles(lockPath).length ? `；${LEGACY_LOCK_HINT}` : "";
      throw new ConflictError(`目標位置已存在且未登記於鎖檔（請確認或加 --force${legacyHint}）：${act.targetPath}`);
    }
    if (act.mode === "junction" && !existsSync(act.linkTarget)) {
      throw new Error(`連結目標源目錄不存在：${act.linkTarget}`);
    }
    if (act.mode === "junction" && prev && prev.mode === "copy" && hasUnownedFiles(act.targetPath, prev.ownedFiles) && !force) {
      throw new ConflictError(`目標目錄含未登記檔案，無法從 copy 切換為 junction（請先移走或加 --force）：${act.targetPath}`);
    }
    batchTargets.set(normTarget, { kind: act.kind, name: act.name, id });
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
        fileCount: act.mode === "copy" ? Object.keys(act.files ?? {}).length : 0,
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

    // R4 + N1 + M1：copy 模式先暫存驗證；若共享目標已存在且雜湊完全一致可直接復用；
    // 否則優先整目錄原子切換，遇 EPERM/EBUSY 鎖定自動退回逐檔原子熱更新（含單檔失敗回滾）。
    const { stageDir, ownedFiles, renderedSha256 } = stageCopyFiles(act);
    const existingIdenticalShared =
      isShared &&
      existsSync(act.targetPath) &&
      !isLink(act.targetPath) &&
      hashDirectory(act.targetPath, ownedFiles) === renderedSha256;

    let hotUpdated = false;
    if (existingIdenticalShared) {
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

        // M1：整目錄 rename 遇 EPERM/EBUSY 句柄占用時，退回逐檔原子熱更新（單檔失敗自動回滾）
        if (!movedOld && isLockError(err) && existsSync(act.targetPath) && !isLink(act.targetPath)) {
          hotUpdateDirectoryFiles({
            targetDir: act.targetPath,
            files: act.files ?? {},
            prevOwnedFiles: prev?.mode === "copy" ? prev.ownedFiles ?? [] : [],
            ops: fsOps,
          });
          hotUpdated = true;
        } else {
          throw err;
        }
      }
    }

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
      mode: "copy",
      targetPath: act.targetPath,
      fileCount: ownedFiles.length,
      degraded: entry.degraded,
      ...(hotUpdated ? { hotUpdated: true } : {}),
      ...(refCount > 1 ? { sharedRefCount: refCount } : {}),
    });
  }

  const mutated = results.some((r) => r.status === "installed" || r.status === "updated");
  if (!dryRun && mutated) {
    lock.sourceRepo = sourceRepo;
    writeLockfile(lockPath, lock);
  }
  return { lockPath, dryRun, results };
}

/** 嚴格 owned-only 卸載：僅刪除鎖檔中登記的檔案與連結，共享目標僅於參考計數歸零時才刪除磁碟目標。 */
export function executeUninstall({ lockPath, harness = null, scope = null, only = null, dryRun = false }) {
  const loaded = readLockfile(lockPath);
  if (loaded.error) throw new Error(loaded.error);
  let lock = loaded.data;

  const onlySet = only && only.length ? new Set(only) : null;
  const targets = lock.entries.filter((e) => {
    if (harness && harness !== "all" && e.harness !== harness) return false;
    if (scope && e.scope !== scope) return false;
    if (onlySet && !onlySet.has(e.name)) return false;
    return true;
  });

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
      if (e.mode === "junction") {
        for (const l of e.ownedLinks ?? [e.targetPath]) {
          if (removeLinkOnly(l)) removed += 1;
        }
      } else {
        removed = removeOwnedFiles(e.targetPath, e.ownedFiles ?? []);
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
  return { lockPath, dryRun, results };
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
