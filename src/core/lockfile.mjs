// src/core/lockfile.mjs — 獨立鎖檔讀寫（預設 ~/.agents/.siltloop-lock.json，與 npx skills 隔離）。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { atomicWriteFile } from "./fs-ops.mjs";

export const LOCK_SCHEMA_VERSION = 1;

export function defaultLockPath({ scope = "user", homeDir = homedir(), projectRoot = process.cwd() } = {}) {
  return scope === "project"
    ? join(projectRoot, ".agents", ".siltloop-lock.json")
    : join(homeDir, ".agents", ".siltloop-lock.json");
}

// 舊版 zcode-plugin harness 的鎖檔名，依 scope 各一個（遷移偵測與提示都從這張表取）。
const LEGACY_LOCK_NAMES = { user: ".zcode-harness-lock.json", project: ".harness-lock.json" };

/** 舊版 zcode-plugin harness 鎖檔路徑。 */
export function legacyLockPath({ scope = "user", homeDir = homedir(), projectRoot = process.cwd() } = {}) {
  return scope === "project"
    ? join(projectRoot, ".agents", LEGACY_LOCK_NAMES.project)
    : join(homeDir, ".agents", LEGACY_LOCK_NAMES.user);
}

/** 舊版鎖檔仍在時的遷移提示（install／diff 共用）。 */
export const LEGACY_LOCK_HINT =
  "偵測到舊版 harness 鎖檔：這些組件由舊 harness 管理、未登記於 siltloop 鎖檔；請先以舊腳本 uninstall 並刪除殘留的舊鎖檔，再執行 siltloop install";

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
