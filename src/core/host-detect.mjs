// src/core/host-detect.mjs — 宿主進程運行偵測與檔案鎖定錯誤判斷（EPERM/EBUSY）。
import { spawnSync } from "node:child_process";

/** 各 harness 對應的宿主進程名稱比對模式（不分大小寫）。 */
export const HOST_PROCESS_SIGNATURES = {
  antigravity: [/\bantigravity(?:\.exe)?\b/i],
  codex: [/\bcodex(?:\.exe)?\b/i],
  opencode: [/\bopencode(?:\.exe)?\b/i],
  "gemini-cli": [], // Gemini CLI 跑在 node 進程下；Gemini.exe 是 D-SK2 排除的消費版桌面 App，避免假陽性回 unknown
  workbuddy: [/\bworkbuddy(?:\.exe)?\b/i],
  zcode: [/\bzcode(?:\.exe)?\b/i],
  minimax: [/\bminimax(?:\s+code)?(?:\.exe)?\b/i, /\bmcode(?:\.exe)?\b/i],
  pi: [/\bpi(?:\.exe)?\b/i],
  deepseek: [/\bdeepseek\s+harness(?:\.exe)?\b/i, /\bdsh(?:\.exe)?\b/i],
};

/** 判斷錯誤是否屬於 Windows／POSIX 檔案占用鎖定錯誤（EPERM / EBUSY）。 */
export function isLockError(err) {
  const code = err?.code;
  return code === "EPERM" || code === "EBUSY";
}

/** 預設進程清單探測（Windows 用 tasklist，POSIX 用 ps）；失敗時安全回傳空清單。 */
export function listRunningProcessNames({ platform = process.platform, timeoutMs = 2000 } = {}) {
  try {
    if (platform === "win32") {
      const res = spawnSync("tasklist", ["/FO", "CSV", "/NH"], {
        encoding: "utf-8",
        timeout: timeoutMs,
        windowsHide: true,
      });
      if (res.error || res.status !== 0 || !res.stdout) {
        return { ok: false, names: [], method: "tasklist", error: res.error?.message ?? `exit ${res.status}` };
      }
      const names = [];
      for (const line of res.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        // CSV 首欄為 "ImageName.exe"
        const m = /^"([^"]+)"/.exec(trimmed);
        if (m) names.push(m[1]);
      }
      return { ok: true, names, method: "tasklist" };
    }

    const res = spawnSync("ps", ["-eo", "comm="], {
      encoding: "utf-8",
      timeout: timeoutMs,
    });
    if (res.error || res.status !== 0 || !res.stdout) {
      return { ok: false, names: [], method: "ps", error: res.error?.message ?? `exit ${res.status}` };
    }
    const names = res.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    return { ok: true, names, method: "ps" };
  } catch (err) {
    return { ok: false, names: [], method: platform === "win32" ? "tasklist" : "ps", error: String(err?.message ?? err) };
  }
}

/**
 * 偵測指定 harness 對應宿主是否正在運行。
 * 支援注入 listProcesses（便於單元測試與離線模擬）。
 */
export function detectRunningHost(
  harnessId,
  { listProcesses = listRunningProcessNames, signatures = HOST_PROCESS_SIGNATURES } = {},
) {
  const patterns = signatures[harnessId] ?? [];
  if (patterns.length === 0) {
    return {
      harness: harnessId,
      status: "unknown",
      running: false,
      matchedProcesses: [],
      checked: false,
      method: "none",
    };
  }
  const probed = listProcesses();
  if (!probed || !probed.ok) {
    return {
      harness: harnessId,
      status: "unknown",
      running: false,
      matchedProcesses: [],
      checked: false,
      method: probed?.method ?? "unknown",
      error: probed?.error ?? "process probe failed",
    };
  }
  const matched = [];
  const seen = new Set();
  for (const name of probed.names ?? []) {
    if (patterns.some((re) => re.test(name))) {
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        matched.push(name);
      }
    }
  }
  const running = matched.length > 0;
  return {
    harness: harnessId,
    status: running ? "running" : "stopped",
    running,
    matchedProcesses: matched,
    checked: true,
    method: probed.method ?? "custom",
  };
}

/** 彙整多個 harness 的宿主運行狀態，供 install/update/uninstall 寫盤前評估與輸出使用。 */
export function summarizeHostRunning(harnessIds, { detectHost = detectRunningHost } = {}) {
  const uniqueIds = [...new Set((harnessIds ?? []).filter(Boolean))];
  const byHarness = {};
  const processes = [];
  const seenProc = new Set();
  let anyRunning = false;
  let anyUnknown = false;

  for (const id of uniqueIds) {
    const hs = detectHost(id);
    byHarness[id] = hs;
    if (hs.running) {
      anyRunning = true;
      for (const p of hs.matchedProcesses ?? []) {
        const key = p.toLowerCase();
        if (!seenProc.has(key)) {
          seenProc.add(key);
          processes.push(p);
        }
      }
    } else if (!hs.checked || hs.status === "unknown") {
      anyUnknown = true;
    }
  }

  const status = anyRunning ? "running" : anyUnknown || uniqueIds.length === 0 ? "unknown" : "stopped";
  const strategy = anyRunning ? "per-file-atomic-fallback" : "directory-atomic";
  return {
    running: anyRunning,
    status,
    processes,
    strategy,
    byHarness,
  };
}
