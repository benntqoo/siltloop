// src/core/lockfile.mjs — 獨立鎖檔讀寫（預設 ~/.agents/.siltloop-lock.json，與 npx skills 隔離）。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { atomicWriteFile } from "./fs-ops.mjs";

export const LOCK_SCHEMA_VERSION = 1;

export function defaultLockPath({ scope = "user", homeDir = homedir(), projectRoot = process.cwd() } = {}) {
  return scope === "project"
    ? join(projectRoot, ".agents", ".siltloop-lock.json")
    : join(homeDir, ".agents", ".siltloop-lock.json");
}

// 舊版 zcode-plugin harness 的鎖檔名，依 scope 各一個（遷移偵測從這張表取）。
const LEGACY_LOCK_NAMES = { user: ".zcode-harness-lock.json", project: ".harness-lock.json" };

/** 舊版鎖檔仍在、組件還由舊 harness 管理時的遷移提示（doctor／install／diff 共用同一句）。 */
export const LEGACY_LOCK_HINT =
  "偵測到舊版 harness 鎖檔：這些組件由舊 harness 管理、未登記於 siltloop 鎖檔；請先以舊腳本 uninstall（或依 README 手動清除它登記的目標）並刪除殘留的舊鎖檔，再執行 siltloop install";

/** 新舊鎖檔並存：遷移已完成，舊鎖檔只剩殘留。 */
export const LEGACY_RESIDUAL_HINT = "偵測到殘留的舊版 harness 鎖檔，確認遷移完成後可移除";

/**
 * 與 lockPath 同目錄、實際存在於磁碟的舊版鎖檔。
 * 兩種 scope 的舊名都掃：--lock 可以指到任何目錄，只按 scope 取一個名字會漏報。lockPath 本身沿用舊名時不算殘留。
 */
export function findLegacyLockfiles(lockPath) {
  const dir = dirname(lockPath);
  return Object.values(LEGACY_LOCK_NAMES)
    .map((name) => join(dir, name))
    .filter((p) => p !== lockPath && existsSync(p));
}

export function emptyLock(sourceRepo = "") {
  return {
    schemaVersion: LOCK_SCHEMA_VERSION,
    sourceRepo,
    updatedAt: new Date().toISOString(),
    entries: [],
  };
}

/** 讀取鎖檔；不存在回傳 { exists: false, data: emptyLock() }，格式錯誤回傳 { exists: true, error }。 */
export function readLockfile(lockPath, sourceRepo = "") {
  if (!existsSync(lockPath)) {
    return { exists: false, data: emptyLock(sourceRepo), error: null };
  }
  try {
    const raw = readFileSync(lockPath, "utf-8");
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || data.schemaVersion !== LOCK_SCHEMA_VERSION || !Array.isArray(data.entries)) {
      return { exists: true, data: null, error: `鎖檔格式不符或 schemaVersion 不受支援：${lockPath}` };
    }
    return { exists: true, data, error: null };
  } catch (err) {
    return { exists: true, data: null, error: `鎖檔 JSON 解析失敗：${String(err?.message ?? err)}` };
  }
}

export function writeLockfile(lockPath, lockData) {
  const out = {
    schemaVersion: LOCK_SCHEMA_VERSION,
    sourceRepo: lockData.sourceRepo ?? "",
    updatedAt: new Date().toISOString(),
    entries: [...(lockData.entries ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id))),
  };
  atomicWriteFile(lockPath, `${JSON.stringify(out, null, 2)}\n`);
  return out;
}

export function entryId({ harness, scope, kind, name }) {
  return `${harness}:${scope}:${kind}:${name}`;
}

export function upsertEntry(lockData, entry) {
  const entries = (lockData.entries ?? []).filter((e) => e.id !== entry.id);
  entries.push(entry);
  return { ...lockData, entries };
}

export function removeEntry(lockData, id) {
  return { ...lockData, entries: (lockData.entries ?? []).filter((e) => e.id !== id) };
}

/** 規範化目標路徑以比對共享目標（Windows 不分大小寫）。 */
export function normalizeTargetPath(targetPath) {
  if (!targetPath) return "";
  const abs = resolve(targetPath);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

export function sameTargetPath(a, b) {
  if (!a || !b) return false;
  return normalizeTargetPath(a) === normalizeTargetPath(b);
}

/** 列出鎖檔中所有指向同一 targetPath 的條目（供專案級 .agents/skills/ 共享參考計數使用）。 */
export function findEntriesByTargetPath(lockData, targetPath) {
  const norm = normalizeTargetPath(targetPath);
  if (!norm) return [];
  return (lockData?.entries ?? []).filter((e) => normalizeTargetPath(e.targetPath) === norm);
}

/** 計算同一 targetPath 的引用次數（可排除指定 entry id）。 */
export function countTargetRefs(lockData, targetPath, { excludeId = null } = {}) {
  return findEntriesByTargetPath(lockData, targetPath).filter((e) => !excludeId || e.id !== excludeId).length;
}
