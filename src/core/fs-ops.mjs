// src/core/fs-ops.mjs — 原子寫入、寫前備份與大小校驗、安全 junction/symlink、含包含性校驗的 owned-only 清理。
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { codePointSort } from "./hash.mjs";

/** 原子寫檔：先寫 .tmp.<pid> 再 rename，避免半截檔；rename 失敗時清理 .tmp。 */
export function atomicWriteFile(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, content, typeof content === "string" ? "utf-8" : undefined);
  try {
    renameSync(tmp, filePath);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {}
    throw err;
  }
}

/** 格式化備份時間戳（YYYYMMDD-HHMMSS，UTC）。 */
export function formatBackupStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}-` +
    `${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}`
  );
}

/** 建立時間戳備份並驗證備份存在且大小與來源一致（非空來源必大於 0）；原檔不存在時回傳 null。 */
export function backupFile(filePath, stamp = null) {
  if (!existsSync(filePath)) return null;
  const srcSize = statSync(filePath).size;
  const ts = stamp ?? formatBackupStamp();
  const backupPath = `${filePath}.bak-${ts}`;
  copyFileSync(filePath, backupPath);
  if (!existsSync(backupPath)) {
    throw new Error(`備份驗證失敗：備份檔未產生（${backupPath}）`);
  }
  const bakSize = statSync(backupPath).size;
  if (bakSize !== srcSize || (srcSize > 0 && bakSize === 0)) {
    throw new Error(`備份驗證失敗：大小不符（來源 ${srcSize} B，備份 ${bakSize} B）`);
  }
  return backupPath;
}

/** 建立目錄連結：Windows 用 Junction（免管理員權限），POSIX 用 dir symlink。 */
export function createDirLink(targetDir, linkPath) {
  mkdirSync(dirname(linkPath), { recursive: true });
  const type = process.platform === "win32" ? "junction" : "dir";
  symlinkSync(resolve(targetDir), linkPath, type);
}

/** 安全判定路徑是否為符號連結／Junction（不跟隨目標）。 */
export function isLink(p) {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** 安全移除單一連結本體（絕不遞迴進入連結目標）。 */
export function removeLinkOnly(linkPath) {
  if (!isLink(linkPath)) return false;
  try {
    unlinkSync(linkPath);
    return true;
  } catch {
    rmdirSync(linkPath);
    return true;
  }
}

/** 解析連結指向的真實絕對路徑；若斷鏈回傳 null。 */
export function resolveLinkTarget(linkPath) {
  if (!isLink(linkPath)) return null;
  try {
    return realpathSync(linkPath);
  } catch {
    return null;
  }
}

/** 讀取連結原始宣告目標（即便斷鏈也可讀）。 */
export function rawLinkTarget(linkPath) {
  if (!isLink(linkPath)) return null;
  try {
    return readlinkSync(linkPath);
  } catch {
    return null;
  }
}

/** 檢視設定根目錄的實體狀態：是否為連結、解析後真實路徑與安裝態（installed / not_installed / broken_link）。 */
export function inspectConfigRoot(rootPath) {
  const link = isLink(rootPath);
  if (link) {
    const real = resolveLinkTarget(rootPath);
    if (real) {
      return {
        isLink: true,
        resolvedConfigRoot: real,
        exists: true,
        installState: "installed",
      };
    }
    return {
      isLink: true,
      resolvedConfigRoot: null,
      exists: false,
      installState: "broken_link",
    };
  }
  if (existsSync(rootPath)) {
    let real = resolve(rootPath);
    try {
      real = realpathSync(rootPath);
    } catch {}
    return {
      isLink: false,
      resolvedConfigRoot: real,
      exists: true,
      installState: "installed",
    };
  }
  return {
    isLink: false,
    resolvedConfigRoot: null,
    exists: false,
    installState: "not_installed",
  };
}

/**
 * R3 包含性校驗：驗證相對路徑 rel 解析後嚴格落在 baseDir 之內（含分隔符邊界，杜絕 .. 穿越與同前綴兄弟目錄）。
 * 不合法時回傳 null。
 */
export function resolveInsideBase(baseDir, rel) {
  if (typeof rel !== "string" || !rel.trim()) return null;
  const norm = rel.replace(/\\/g, "/");
  if (norm.startsWith("/") || /^[a-zA-Z]:/.test(norm)) return null;
  const parts = norm.split("/");
  if (parts.some((seg) => seg === "" || seg === "." || seg === "..")) return null;
  const base = resolve(baseDir);
  const abs = resolve(base, ...parts);
  const prefix = base.endsWith(sep) ? base : base + sep;
  if (!abs.startsWith(prefix)) return null;
  return abs;
}

/**
 * 嚴格 owned-only 清理：
 *   1. 拒絕 baseDir 本身為符號連結／junction（避免透過連結誤刪連結目標）；
 *   2. 預先對全部 ownedFiles 做包含性校驗（任一越界即拋錯、一檔不刪）；
 *   3. 只刪除 ownedFiles 列表內檔案，並由深到淺移除 baseDir 境內的已清空目錄。
 */
export function removeOwnedFiles(baseDir, ownedFiles) {
  if (isLink(baseDir)) {
    throw new Error(`拒絕清理：目標根目錄本身是符號連結／junction（${baseDir}）`);
  }
  const base = resolve(baseDir);
  const prefix = base.endsWith(sep) ? base : base + sep;

  // 先全量校驗再動手，確保越界條目零副作用
  const targets = [];
  for (const rel of ownedFiles) {
    const abs = resolveInsideBase(base, rel);
    if (!abs) {
      throw new Error(`拒絕清理：ownedFiles 條目越界或非法（${rel} ∉ ${base}）`);
    }
    targets.push(abs);
  }

  let removed = 0;
  const dirs = new Set();
  for (const abs of targets) {
    if (existsSync(abs) || isLink(abs)) {
      if (isLink(abs)) removeLinkOnly(abs);
      else rmSync(abs, { force: true });
      removed += 1;
    }
    let d = dirname(abs);
    while (d === base || d.startsWith(prefix)) {
      dirs.add(d);
      if (d === base) break;
      const parent = dirname(d);
      if (parent === d) break;
      d = parent;
    }
  }
  const sortedDirs = [...dirs].sort((a, b) => b.length - a.length);
  for (const d of sortedDirs) {
    try {
      if (existsSync(d) && !isLink(d) && readdirSync(d).length === 0) rmdirSync(d);
    } catch {
      // 非空或無權限則保留
    }
  }
  return removed;
}

function pruneEmptyParents(base, absPaths) {
  const prefix = base.endsWith(sep) ? base : base + sep;
  const dirs = new Set();
  for (const abs of absPaths) {
    let d = dirname(abs);
    while (d !== base && d.startsWith(prefix)) {
      dirs.add(d);
      const parent = dirname(d);
      if (parent === d) break;
      d = parent;
    }
  }
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
    try {
      if (existsSync(d) && !isLink(d) && readdirSync(d).length === 0) rmdirSync(d);
    } catch {}
  }
}

/**
 * 逐檔原子熱更新（供整目錄 rename 遇 EPERM/EBUSY 鎖定時退路使用）：
 *   1. 全量校驗 nextOwned 與 prevOwnedFiles 均落在 targetDir 內；
 *   2. 內容未變動的檔案跳過寫入，降低鎖檔衝突；
 *   3. 變更／新增檔案逐檔寫入 .tmp 後 rename 覆蓋，並記錄原位元組日誌；
 *   4. 任一單檔寫入／rename／刪陳舊檔失敗時，反向回滾所有已更動檔案並清理殘留 .tmp，保持原狀。
 */
export function hotUpdateDirectoryFiles({ targetDir, files, prevOwnedFiles = [], ops = {} }) {
  if (isLink(targetDir)) {
    throw new Error(`拒絕熱更新：目標根目錄本身是符號連結／junction（${targetDir}）`);
  }
  const base = resolve(targetDir);
  const nextKeys = Object.keys(files ?? {}).sort(codePointSort);
  const nextSet = new Set(nextKeys);

  const nextTargets = [];
  for (const rel of nextKeys) {
    const abs = resolveInsideBase(base, rel);
    if (!abs) throw new Error(`拒絕熱更新：目標檔案路徑越界或非法（${rel} ∉ ${base}）`);
    nextTargets.push({ rel, abs });
  }
  const staleTargets = [];
  for (const rel of prevOwnedFiles ?? []) {
    const abs = resolveInsideBase(base, rel);
    if (!abs) throw new Error(`拒絕熱更新：prevOwnedFiles 路徑越界或非法（${rel} ∉ ${base}）`);
    if (!nextSet.has(rel)) staleTargets.push({ rel, abs });
  }

  const doWriteFile = ops.writeFileSync ?? writeFileSync;
  const doRename = ops.renameSync ?? renameSync;
  const doUnlink = ops.unlinkSync ?? unlinkSync;
  const doRollbackWrite = ops.rollbackWriteFileSync ?? writeFileSync;
  const doRollbackRename = ops.rollbackRenameSync ?? renameSync;

  const journal = [];
  const updatedFiles = [];
  const skippedFiles = [];
  const removedStale = [];
  let activeTmp = null;

  try {
    mkdirSync(base, { recursive: true });
    for (let i = 0; i < nextTargets.length; i++) {
      const { rel, abs } = nextTargets[i];
      const raw = files[rel];
      const nextBuf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), "utf-8");

      let existed = false;
      let prevBuf = null;
      let wasLink = false;
      let prevLinkTarget = null;
      if (isLink(abs)) {
        existed = true;
        wasLink = true;
        prevLinkTarget = rawLinkTarget(abs);
      } else if (existsSync(abs)) {
        existed = true;
        prevBuf = readFileSync(abs);
        if (prevBuf.equals(nextBuf)) {
          skippedFiles.push(rel);
          continue;
        }
      }

      mkdirSync(dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp.${process.pid}.${Date.now()}.${i}`;
      activeTmp = tmp;
      doWriteFile(tmp, nextBuf);
      doRename(tmp, abs);
      activeTmp = null;
      journal.push({ rel, abs, existed, prevBuf, wasLink, prevLinkTarget });
      updatedFiles.push(rel);
    }

    for (const { rel, abs } of staleTargets) {
      if (isLink(abs)) {
        const prevLinkTarget = rawLinkTarget(abs);
        removeLinkOnly(abs);
        journal.push({ rel, abs, existed: true, prevBuf: null, wasLink: true, prevLinkTarget });
        removedStale.push(rel);
      } else if (existsSync(abs)) {
        const prevBuf = readFileSync(abs);
        doUnlink(abs);
        journal.push({ rel, abs, existed: true, prevBuf, wasLink: false, prevLinkTarget: null });
        removedStale.push(rel);
      }
    }

    if (staleTargets.length > 0) {
      pruneEmptyParents(
        base,
        staleTargets.map((s) => s.abs),
      );
    }

    return { hotUpdated: true, updatedFiles, skippedFiles, removedStale };
  } catch (err) {
    if (activeTmp) {
      try {
        if (existsSync(activeTmp)) rmSync(activeTmp, { force: true });
      } catch {}
    }
    const createdAbs = [];
    const rollbackFailures = [];
    for (let i = journal.length - 1; i >= 0; i--) {
      const item = journal[i];
      try {
        if (item.existed) {
          mkdirSync(dirname(item.abs), { recursive: true });
          if (item.wasLink && item.prevLinkTarget) {
            if (isLink(item.abs)) removeLinkOnly(item.abs);
            else if (existsSync(item.abs)) rmSync(item.abs, { force: true });
            symlinkSync(item.prevLinkTarget, item.abs);
          } else {
            const rbTmp = `${item.abs}.rb.${process.pid}.${Date.now()}.${i}`;
            try {
              doRollbackWrite(rbTmp, item.prevBuf);
              doRollbackRename(rbTmp, item.abs);
            } catch {
              try {
                if (existsSync(rbTmp)) rmSync(rbTmp, { force: true });
              } catch {}
              doRollbackWrite(item.abs, item.prevBuf);
            }
          }
        } else {
          if (existsSync(item.abs)) rmSync(item.abs, { force: true });
          createdAbs.push(item.abs);
        }
      } catch (rbErr) {
        rollbackFailures.push({ rel: item.rel, path: item.abs, error: String(rbErr?.message ?? rbErr) });
      }
    }
    if (createdAbs.length > 0) pruneEmptyParents(base, createdAbs);
    err.rolledBack = rollbackFailures.length === 0;
    err.rollbackFailures = rollbackFailures;
    throw err;
  }
}
