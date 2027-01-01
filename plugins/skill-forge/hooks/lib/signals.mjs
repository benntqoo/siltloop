// skill-forge v2 — 外部訊號暫存與偵測庫（PostToolUse 捕獲 + Stop 結算共用）
//
// 硬決議 D-SF1：外部訊號只寫入宿主插件資料目錄的暫存檔（signal-buffer.json）與 Stop 提示，
// 嚴禁直接改寫專案目錄的 MEMORY.md 或新建 SKILL.md。
// 全模組採 fail-open：任何 I/O 或解析異常皆靜默退化，不阻塞工具執行或會話收尾。

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

export const MAX_BUFFER_SESSIONS = 50;
export const MAX_SIGNALS_PER_SESSION = 20;
const MAX_TEST_RUNS_PER_SESSION = 30;
const MAX_EDITED_FILES_PER_SESSION = 50;
const MAX_OBSERVED_REVIEWS_PER_SESSION = 20;
const VERIFY_CMD_MAX_CHARS = 200;

export const SIGNAL_PRIORITY = {
  user_correction: 3,
  review_finding: 2,
  test_red_to_green: 1,
};

const TOOL_NAME_MAP = {
  bash: "Bash",
  shell: "Bash",
  run_command: "Bash",
  exec: "Bash",
  powershell: "Bash",
  write: "Write",
  write_file: "Write",
  write_to_file: "Write",
  edit: "Edit",
  edit_file: "Edit",
  replace_file_content: "Edit",
  multi_replace_file_content: "Edit",
  read: "Read",
  read_file: "Read",
  view_file: "Read",
};

const TEST_CMD_RE =
  /^(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test(?::[\w-]+)?|t)\b|(?:bun|deno)\s+test\b|node\s+--test\b|(?:python3?|py)\s+-m\s+(?:pytest|unittest)\b|(?:npx\s+)?(?:pytest|vitest|jest|mocha)\b|cargo\s+test\b|go\s+test\b|dotnet\s+test\b|mvn\s+test\b|(?:\.[\\/])?gradlew?(?:\.bat)?\s+test\b|rspec\b|phpunit\b|ctest\b)/i;

const COMPOUND_SHELL_RE = /[;&|`<>]|\$\(/;

const DESTRUCTIVE_CMD_RE =
  /[\r\n`]|\$\(|(?:^|[;&|(\s])(?:rm|rmdir|del|erase|remove-item|mv|cp|chmod|chown|eval|exec|iex)\b|\bgit\s+(?:push|reset|clean|checkout|restore|rebase|commit|merge)\b|(?<![=-])>>?\|?(?!&\d)/i;

export const REVIEW_FINDING_RE =
  /(?:退回|阻擋|阻挡|Blocking|Should-fix|應修|应修|MUST\s*FIX|REQUEST_CHANGES)/i;

const USER_CORRECTION_RE =
  /(?:不是這樣|不是这样|不要這樣|不要这样|別這樣|别这样|搞錯了|搞错了|說錯了|说错了|弄錯了|弄错了|理解錯了|理解错了|以後一律|以后一律|這是紅線|这是红线|設為紅線|设为红线|違反紅線|违反红线|don't do that|wrong assumption|that(?:'s| is) wrong|never do that)/i;

/**
 * 狀態檔所在目錄：只認宿主給的 `ZCODE_PLUGIN_DATA`（`CLAUDE_PLUGIN_DATA` 是它的別名），
 * 且必須是絕對路徑、不含 `..`；拿不到或不合規就退回暫存目錄下的固定子目錄。
 */
export function resolveStateDir() {
  const declared = process.env.ZCODE_PLUGIN_DATA || process.env.CLAUDE_PLUGIN_DATA || "";
  const fallback = join(tmpdir(), "skill-forge");
  if (!isAbsolute(declared) || declared.split(/[\\/]+/).includes("..")) return fallback;
  return resolve(declared);
}

export function signalBufferPath(stateDir = resolveStateDir()) {
  return join(stateDir, "signal-buffer.json");
}

export function normalizeToolName(rawName) {
  if (typeof rawName !== "string" || !rawName.trim()) return "";
  const key = rawName.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(TOOL_NAME_MAP, key) ? TOOL_NAME_MAP[key] : rawName.trim();
}

/** 將絕對或相對檔案路徑規整為倉內正斜線相對路徑；超出倉根則回傳 null。 */
export function toRepoRelPath(filePath, targetRoot) {
  if (typeof filePath !== "string" || !filePath.trim()) return null;
  const raw = filePath.trim();
  if (!targetRoot) return raw.replace(/\\/g, "/");
  const abs = isAbsolute(raw) ? resolve(raw) : resolve(targetRoot, raw);
  const rel = relative(resolve(targetRoot), abs).replace(/\\/g, "/");
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  return rel;
}

/** 判斷路徑是否為審查報告檔（docs/review/*.md 或檔名含 REVIEW 的 .md）。 */
export function isReviewReportPath(relPath) {
  if (typeof relPath !== "string" || !relPath) return false;
  const norm = relPath.replace(/\\/g, "/");
  return /(?:^|\/)docs\/review\/[^/]+\.md$/i.test(norm) || /(?:^|\/)[^/]*REVIEW[^/]*\.md$/i.test(norm);
}

/** 判斷路徑是否屬於 skill 或 command 沉澱落點。 */
export function isSkillOrCommandPath(relPath) {
  if (typeof relPath !== "string" || !relPath) return false;
  const norm = relPath.replace(/\\/g, "/");
  return /(?:^|\/)SKILL\.md$/i.test(norm) || /(?:^|\/)(?:skills|commands)\/[a-z0-9-]+(?:\/|$|\.md$)/i.test(norm);
}

/**
 * 識別並正規化測試指令前綴（非測試指令或含複合／重定向／子殼運算符回傳 null）。
 * 剝除單一前導 `cd ... &&`（或 `;`）與簡單 `KEY=VAL ` 環境變數賦值，折疊空白。
 */
export function normalizeTestCommand(rawCmd) {
  if (typeof rawCmd !== "string") return null;
  if (/[\r\n]/.test(rawCmd)) return null;
  let cmd = rawCmd.trim().replace(/\s+/g, " ");
  if (!cmd) return null;
  // 剝除前導 cd <dir> && / ;
  cmd = cmd.replace(/^cd\s+(?:"[^"]+"|'[^']+'|\S+)\s*(?:&&|;)\s*/i, "");
  // 剝除前導 KEY=VAL
  while (/^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)\s+/.test(cmd)) {
    cmd = cmd.replace(/^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)\s+/, "");
  }
  cmd = cmd.trim();
  // 拒絕複合指令、管線、重定向、子殼與背景執行（放行單純 2>&1 / 1>&2 串流合併）
  const withoutFdDup = cmd.replace(/(?:^|\s)[12]>&[12](?=\s|$)/g, "");
  if (COMPOUND_SHELL_RE.test(withoutFdDup)) return null;
  if (!TEST_CMD_RE.test(cmd)) return null;
  return cmd;
}

function extractResponseText(toolResponse) {
  if (typeof toolResponse === "string") return toolResponse;
  if (!toolResponse || typeof toolResponse !== "object") return "";
  const parts = [];
  for (const k of ["stdout", "stderr", "output", "text", "message"]) {
    if (typeof toolResponse[k] === "string" && toolResponse[k]) parts.push(toolResponse[k]);
  }
  if (Array.isArray(toolResponse.content)) {
    for (const blk of toolResponse.content) {
      if (blk && typeof blk === "object" && typeof blk.text === "string") parts.push(blk.text);
    }
  }
  return parts.join("\n");
}

/** 從各種宿主的 tool_response 形狀擷取指令退出碼；無法判定回傳 null。 */
export function extractExitCode(toolResponse) {
  if (toolResponse === undefined || toolResponse === null) return null;
  if (typeof toolResponse === "object" && !Array.isArray(toolResponse)) {
    for (const k of ["exitCode", "exit_code", "status", "code"]) {
      if (typeof toolResponse[k] === "number" && Number.isInteger(toolResponse[k])) {
        return toolResponse[k];
      }
    }
    if (toolResponse.details && typeof toolResponse.details === "object") {
      for (const k of ["exitCode", "exit_code", "status"]) {
        if (typeof toolResponse.details[k] === "number" && Number.isInteger(toolResponse.details[k])) {
          return toolResponse.details[k];
        }
      }
    }
    if (toolResponse.isError === true || toolResponse.is_error === true) return 1;
    const text = extractResponseText(toolResponse);
    const m = /(?:exited with code|exit code|exit_code|ExitCode)\s*[:=]?\s*(\d+)/i.exec(text);
    if (m) return Number(m[1]);
    if (toolResponse.isError === false || toolResponse.is_error === false || toolResponse.ok === true || toolResponse.success === true) {
      return 0;
    }
    return null;
  }
  if (typeof toolResponse === "string") {
    const m = /(?:exited with code|exit code|exit_code|ExitCode)\s*[:=]?\s*(\d+)/i.exec(toolResponse);
    if (m) return Number(m[1]);
  }
  return null;
}

function extractReviewMarkers(text) {
  if (typeof text !== "string" || !text) return [];
  const matches = text.match(new RegExp(REVIEW_FINDING_RE.source, "gi"));
  if (!matches) return [];
  return [...new Set(matches.map((m) => m.trim()))].slice(0, 5);
}

/** 讀取會話訊號暫存；缺失或損毀一律回空物件。 */
export function loadSignalBuffer(stateDir = resolveStateDir()) {
  const file = signalBufferPath(stateDir);
  try {
    if (!existsSync(file)) return { version: 1, sessions: {} };
    const parsed = JSON.parse(readFileSync(file, "utf-8"));
    if (parsed && typeof parsed === "object" && parsed.sessions && typeof parsed.sessions === "object" && !Array.isArray(parsed.sessions)) {
      return { version: 1, sessions: parsed.sessions };
    }
  } catch {
    // 損毀退回空暫存
  }
  return { version: 1, sessions: {} };
}

/** 原子寫回會話訊號暫存（並套用會話上限 50 剪枝）。 */
export function saveSignalBuffer(buffer, stateDir = resolveStateDir()) {
  const file = signalBufferPath(stateDir);
  const sessions = buffer?.sessions && typeof buffer.sessions === "object" ? { ...buffer.sessions } : {};
  const keys = Object.keys(sessions);
  if (keys.length > MAX_BUFFER_SESSIONS) {
    for (const oldKey of keys.slice(0, keys.length - MAX_BUFFER_SESSIONS)) {
      delete sessions[oldKey];
    }
  }
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, sessions }), "utf-8");
    renameSync(tmp, file);
  } catch {
    // 記帳失敗不阻塞
  }
}

function getOrInitSession(buffer, sessionId, cwd) {
  const existing = buffer.sessions[sessionId];
  const session =
    existing && typeof existing === "object"
      ? {
          sessionId,
          cwd: cwd || existing.cwd || "",
          updatedAt: new Date().toISOString(),
          editedFiles: Array.isArray(existing.editedFiles) ? [...existing.editedFiles] : [],
          editedAfterLastFail: Boolean(existing.editedAfterLastFail),
          testRuns: Array.isArray(existing.testRuns) ? [...existing.testRuns] : [],
          observedReviews: Array.isArray(existing.observedReviews) ? [...existing.observedReviews] : [],
          signals: Array.isArray(existing.signals) ? [...existing.signals] : [],
          memoryAdded: Boolean(existing.memoryAdded),
          skillWritten: Boolean(existing.skillWritten),
        }
      : {
          sessionId,
          cwd: cwd || "",
          updatedAt: new Date().toISOString(),
          editedFiles: [],
          editedAfterLastFail: false,
          testRuns: [],
          observedReviews: [],
          signals: [],
          memoryAdded: false,
          skillWritten: false,
        };
  // 刷新插入序以維持 LRU 剪枝
  delete buffer.sessions[sessionId];
  buffer.sessions[sessionId] = session;
  return session;
}

function pushSignal(session, signal) {
  session.signals.push(signal);
  if (session.signals.length > MAX_SIGNALS_PER_SESSION) {
    session.signals = session.signals.slice(-MAX_SIGNALS_PER_SESSION);
  }
}

function pushUniqueCapped(list, item, cap) {
  const filtered = list.filter((x) => x !== item);
  filtered.push(item);
  return filtered.length > cap ? filtered.slice(-cap) : filtered;
}

function buildReviewFindingSignal(rev, files, ts) {
  const markerStr = rev.markers.length > 0 ? rev.markers.join("/") : "review_finding";
  return {
    kind: "review_finding",
    confidence: "high",
    summary: `審查報告 ${rev.file} 含退回／應修標記（${markerStr}），本輪已完成對應修復`,
    evidence: `review_finding: ${rev.file} (${markerStr})`,
    files: files.slice(-5),
    verify: { kind: "file_exists", ref: rev.file },
    ts,
  };
}

/**
 * 處理單次 PostToolUse 事件，僅更新暫存訊號，不觸碰專案檔案。
 * 回傳 { recorded, signalsAdded }。
 */
export function recordPostToolUse(payload, { targetRoot, stateDir = resolveStateDir() } = {}) {
  const sessionId = String(payload?.session_id ?? payload?.sessionId ?? "unknown");
  const cwd = String(payload?.cwd ?? targetRoot ?? "");
  const rawTool = payload?.tool_name ?? payload?.toolName ?? payload?.toolCall?.name ?? "";
  const tool = normalizeToolName(rawTool);
  if (!tool) return { recorded: false, signalsAdded: [] };

  const input =
    (payload?.tool_input && typeof payload.tool_input === "object" ? payload.tool_input : null) ??
    (payload?.toolInput && typeof payload.toolInput === "object" ? payload.toolInput : null) ??
    (payload?.toolCall?.args && typeof payload.toolCall.args === "object" ? payload.toolCall.args : {});
  const response = payload?.tool_response ?? payload?.toolResponse ?? payload?.toolResult ?? payload?.result;

  const buffer = loadSignalBuffer(stateDir);
  const session = getOrInitSession(buffer, sessionId, cwd);
  const ts = new Date().toISOString();
  const signalsAdded = [];
  let dirty = false;

  if (tool === "Write" || tool === "Edit") {
    const rawPath = input.file_path ?? input.path ?? input.Path ?? input.TargetFile ?? input.AbsolutePath;
    const rel = toRepoRelPath(rawPath, targetRoot);
    if (rel) {
      dirty = true;
      if (isSkillOrCommandPath(rel)) {
        session.skillWritten = true;
      }
      if (isReviewReportPath(rel)) {
        let text = String(input.content ?? input.Content ?? input.new_string ?? input.Replacement ?? "");
        if (!REVIEW_FINDING_RE.test(text) && targetRoot) {
          try {
            const abs = join(targetRoot, ...rel.split("/"));
            if (existsSync(abs)) text = readFileSync(abs, "utf-8");
          } catch {}
        }
        const markers = extractReviewMarkers(text);
        if (markers.length > 0) {
          const existsRev = session.observedReviews.find((r) => r.file === rel);
          if (!existsRev) {
            session.observedReviews.push({ file: rel, markers, signaled: false, ts });
            if (session.observedReviews.length > MAX_OBSERVED_REVIEWS_PER_SESSION) {
              session.observedReviews = session.observedReviews.slice(-MAX_OBSERVED_REVIEWS_PER_SESSION);
            }
          }
          // 若本輪已有非審查檔修改，直接記為 review_finding
          const nonReviewEdits = session.editedFiles.filter((f) => !isReviewReportPath(f));
          if (nonReviewEdits.length > 0) {
            const rev = session.observedReviews.find((r) => r.file === rel);
            if (rev && !rev.signaled) {
              rev.signaled = true;
              const sig = buildReviewFindingSignal(rev, nonReviewEdits, ts);
              pushSignal(session, sig);
              signalsAdded.push(sig);
            }
          }
        }
      } else {
        session.editedFiles = pushUniqueCapped(session.editedFiles, rel, MAX_EDITED_FILES_PER_SESSION);
        if (session.testRuns.some((r) => r.exitCode !== 0)) {
          session.editedAfterLastFail = true;
        }
        // 本輪已讀過或寫過含退回標記的審查報告，且接著修改了程式檔 → 觸發 review_finding
        for (const rev of session.observedReviews) {
          if (!rev.signaled) {
            rev.signaled = true;
            const sig = buildReviewFindingSignal(rev, session.editedFiles, ts);
            pushSignal(session, sig);
            signalsAdded.push(sig);
          }
        }
      }
    }
  } else if (tool === "Read") {
    const rawPath = input.file_path ?? input.path ?? input.Path ?? input.TargetFile ?? input.AbsolutePath;
    const rel = toRepoRelPath(rawPath, targetRoot);
    if (rel && isReviewReportPath(rel)) {
      let text = extractResponseText(response);
      if (!REVIEW_FINDING_RE.test(text) && targetRoot) {
        try {
          const abs = join(targetRoot, ...rel.split("/"));
          if (existsSync(abs)) text = readFileSync(abs, "utf-8");
        } catch {}
      }
      const markers = extractReviewMarkers(text);
      if (markers.length > 0) {
        dirty = true;
        const existsRev = session.observedReviews.find((r) => r.file === rel);
        if (!existsRev) {
          session.observedReviews.push({ file: rel, markers, signaled: false, ts });
          if (session.observedReviews.length > MAX_OBSERVED_REVIEWS_PER_SESSION) {
            session.observedReviews = session.observedReviews.slice(-MAX_OBSERVED_REVIEWS_PER_SESSION);
          }
        }
      }
    }
  } else if (tool === "Bash") {
    const rawCmd = String(input.command ?? input.CommandLine ?? input.cmd ?? "").trim();
    if (rawCmd) {
      const exitCode = extractExitCode(response);
      if (/(?:project\.mjs["']?\s+add\b|\/memory-add\b)/i.test(rawCmd) && exitCode === 0) {
        dirty = true;
        session.memoryAdded = true;
      }
      if (/\bgit\s+commit\b/i.test(rawCmd) && exitCode === 0 && session.observedReviews.length > 0) {
        dirty = true;
        for (const rev of session.observedReviews) {
          if (!rev.signaled) {
            rev.signaled = true;
            const sig = buildReviewFindingSignal(rev, session.editedFiles, ts);
            pushSignal(session, sig);
            signalsAdded.push(sig);
          }
        }
      }
      const normCmd = normalizeTestCommand(rawCmd);
      if (normCmd && exitCode !== null) {
        dirty = true;
        session.testRuns.push({ cmd: rawCmd.slice(0, VERIFY_CMD_MAX_CHARS), normCmd, exitCode, ts });
        if (session.testRuns.length > MAX_TEST_RUNS_PER_SESSION) {
          session.testRuns = session.testRuns.slice(-MAX_TEST_RUNS_PER_SESSION);
        }
        if (exitCode !== 0) {
          session.editedAfterLastFail = false;
        } else {
          // 計算自上次同一指令通過（或會話開頭）以來的失敗次數
          let failCount = 0;
          for (let i = session.testRuns.length - 2; i >= 0; i--) {
            const run = session.testRuns[i];
            if (run.normCmd !== normCmd) continue;
            if (run.exitCode === 0) break;
            failCount += 1;
          }
          if (failCount >= 2 && session.editedAfterLastFail) {
            const safeVerify =
              normCmd.length <= VERIFY_CMD_MAX_CHARS && !DESTRUCTIVE_CMD_RE.test(normCmd)
                ? { kind: "command", ref: normCmd }
                : undefined;
            const sig = {
              kind: "test_red_to_green",
              confidence: "medium",
              summary: `${normCmd} failed ${failCount} times before passing`,
              evidence: `test_red_to_green: ${normCmd} failed ${failCount}x then passed (exit 0)`,
              files: session.editedFiles.slice(-5),
              ...(safeVerify ? { verify: safeVerify } : {}),
              ts,
            };
            pushSignal(session, sig);
            signalsAdded.push(sig);
            session.editedAfterLastFail = false;
          }
        }
      }
    }
  }

  if (dirty) {
    saveSignalBuffer(buffer, stateDir);
  }
  return { recorded: dirty, signalsAdded };
}

/** 讀取指定會話已累積的暫存狀態（不寫檔）。 */
export function getSessionSignals(sessionId, stateDir = resolveStateDir()) {
  const buffer = loadSignalBuffer(stateDir);
  const s = buffer.sessions[sessionId];
  if (!s || typeof s !== "object") {
    return { signals: [], memoryAdded: false, skillWritten: false, editedFiles: [] };
  }
  return {
    signals: Array.isArray(s.signals) ? s.signals : [],
    memoryAdded: Boolean(s.memoryAdded),
    skillWritten: Boolean(s.skillWritten),
    editedFiles: Array.isArray(s.editedFiles) ? s.editedFiles : [],
  };
}

/**
 * Stop 階段輔助：掃描當輪 `git status --porcelain`，若同時存在含退回／應修標記的審查檔與程式碼修改，
 * 補出一筆 review_finding 訊號（支援無 PostToolUse 的宿主）。fail-open，超時 1,500ms。
 */
export function scanGitStatusReviewSignal(targetRoot) {
  if (!targetRoot || !existsSync(join(targetRoot, ".git"))) return null;
  try {
    const r = spawnSync("git", ["-c", "core.quotepath=false", "status", "--porcelain", "-uall"], {
      cwd: targetRoot,
      encoding: "utf-8",
      timeout: 1500,
      windowsHide: true,
    });
    if (r.error || r.status !== 0 || !r.stdout) return null;
    const reviewFiles = [];
    const codeFiles = [];
    for (const line of r.stdout.split(/\r?\n/)) {
      if (line.length < 4) continue;
      let pathPart = line.slice(3).trim();
      if (pathPart.includes(" -> ")) pathPart = pathPart.split(" -> ").pop().trim();
      pathPart = pathPart.replace(/^"|"$/g, "").replace(/\\/g, "/");
      if (!pathPart) continue;
      if (isReviewReportPath(pathPart)) reviewFiles.push(pathPart);
      else codeFiles.push(pathPart);
    }
    if (reviewFiles.length === 0 || codeFiles.length === 0) return null;
    for (const rf of reviewFiles) {
      const abs = join(targetRoot, ...rf.split("/"));
      if (!existsSync(abs)) continue;
      const content = readFileSync(abs, "utf-8");
      const markers = extractReviewMarkers(content);
      if (markers.length > 0) {
        return buildReviewFindingSignal({ file: rf, markers }, codeFiles, new Date().toISOString());
      }
    }
  } catch {
    // fail-open
  }
  return null;
}

/** Stop 階段輔助：偵測顯式 user_correction 訊號（payload 欄位或使用者糾正語句）。 */
export function detectUserCorrectionSignal(payload) {
  if (!payload || typeof payload !== "object") return null;
  const ts = new Date().toISOString();
  if (payload.signal === "user_correction" || payload.user_correction === true) {
    const summary = String(payload.correction_summary ?? payload.last_user_message ?? "使用者明確糾正代理做法").trim();
    return {
      kind: "user_correction",
      confidence: "high",
      summary: summary.slice(0, 200),
      evidence: `user_correction: ${summary.slice(0, 200)}`,
      files: Array.isArray(payload.files) ? payload.files.slice(0, 5) : [],
      ts,
    };
  }
  const userMsg = String(payload.last_user_message ?? payload.lastUserMessage ?? "").trim();
  if (userMsg.length >= 6 && USER_CORRECTION_RE.test(userMsg)) {
    return {
      kind: "user_correction",
      confidence: "high",
      summary: userMsg.slice(0, 200),
      evidence: `user_correction: ${userMsg.slice(0, 200)}`,
      files: [],
      ts,
    };
  }
  return null;
}

/** 依優先序 user_correction > review_finding > test_red_to_green 選出最高優先訊號。 */
export function selectTopSignal(signals) {
  if (!Array.isArray(signals) || signals.length === 0) return null;
  let best = null;
  let bestPri = -1;
  for (const s of signals) {
    if (!s || typeof s !== "object") continue;
    const pri = SIGNAL_PRIORITY[s.kind] ?? 0;
    if (pri >= bestPri) {
      best = s;
      bestPri = pri;
    }
  }
  return best;
}

function resolveMemoryDirForSignals(targetRoot) {
  for (const rel of [".agents/guardrails.json", ".zcode/guardrails.json"]) {
    const file = join(targetRoot, rel);
    if (!existsSync(file)) continue;
    try {
      const cfg = JSON.parse(readFileSync(file, "utf-8"));
      const dir = typeof cfg?.memory?.dir === "string" ? cfg.memory.dir.trim().replace(/\\/g, "/") : "";
      if (dir && !dir.startsWith("/") && !/^[a-zA-Z]:/.test(dir) && !dir.split("/").includes("..")) {
        return join(targetRoot, dir);
      }
    } catch {
      // fail-open
    }
  }
  return join(targetRoot, ".agents", "memory");
}

function textMatchesFileRef(lowerText, relFile) {
  const norm = String(relFile ?? "").trim().replace(/\\/g, "/").toLowerCase();
  if (!norm) return false;
  if (lowerText.includes(norm)) return true;
  const base = basename(norm);
  if (base.length >= 5 && lowerText.includes(`\`${base}\``)) return true;
  return false;
}

function collectKnownPitfallDocs(targetRoot, memoryDir, skillsDir = "") {
  const docs = [];
  const memFile = join(memoryDir, "MEMORY.md");
  if (existsSync(memFile)) {
    try {
      const lines = readFileSync(memFile, "utf-8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!/^\s*[-*]\s+/.test(line)) continue;
        docs.push({ ref: `MEMORY.md:${i + 1}`, lower: line.toLowerCase() });
      }
    } catch {
      // fail-open
    }
  }
  const skillDirs = new Set([join(targetRoot, ".agents", "skills")]);
  if (skillsDir) skillDirs.add(resolve(skillsDir));
  for (const baseDir of skillDirs) {
    if (!existsSync(baseDir)) continue;
    const relBase = relative(resolve(targetRoot), baseDir).replace(/\\/g, "/");
    if (!relBase || relBase.startsWith("..") || isAbsolute(relBase)) continue;
    try {
      for (const ent of readdirSync(baseDir, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
        const skillFile = join(baseDir, ent.name, "SKILL.md");
        if (!existsSync(skillFile)) continue;
        try {
          docs.push({
            ref: `${relBase}/${ent.name}/SKILL.md`,
            lower: readFileSync(skillFile, "utf-8").toLowerCase(),
          });
        } catch {
          // fail-open
        }
      }
    } catch {
      // fail-open
    }
  }
  return docs;
}

function hasRecordedRepeatPitfall(metricsFile, sessionId, signalKind) {
  if (!sessionId || sessionId === "unknown" || !existsSync(metricsFile)) return false;
  try {
    const lines = readFileSync(metricsFile, "utf-8").split(/\r?\n/);
    for (const line of lines) {
      const t = line.trim();
      if (!t || !t.includes("repeat_pitfall")) continue;
      try {
        const ev = JSON.parse(t);
        if (ev?.event === "repeat_pitfall" && ev.sessionId === sessionId && ev.signal === signalKind) {
          return true;
        }
      } catch {
        // 壞行跳過
      }
    }
  } catch {
    // fail-open
  }
  return false;
}

/**
 * Stop 結算輔助（v2 §6.1）：比對本輪 `review_finding` / `test_red_to_green` 訊號涉及的檔案
 * 是否命中既有 `MEMORY.md` 或專案 `SKILL.md` 已記錄條目；若命中則向 `<memoryDir>/.metrics.jsonl`
 * 追加 `repeat_pitfall` 事件（同 session + signal 去重，fail-open，絕不改寫 MEMORY.md / SKILL.md）。
 */
export function detectAndRecordRepeatPitfall(targetRoot, signals, { sessionId = "", skillsDir = "", now = Date.now() } = {}) {
  if (!targetRoot || !Array.isArray(signals) || signals.length === 0) {
    return { recorded: false, events: [] };
  }
  const pitfallSignals = signals.filter(
    (s) =>
      s &&
      (s.kind === "review_finding" || s.kind === "test_red_to_green") &&
      Array.isArray(s.files) &&
      s.files.length > 0,
  );
  if (pitfallSignals.length === 0) {
    return { recorded: false, events: [] };
  }

  const memoryDir = resolveMemoryDirForSignals(targetRoot);
  const docs = collectKnownPitfallDocs(targetRoot, memoryDir, skillsDir);
  if (docs.length === 0) {
    return { recorded: false, events: [] };
  }

  const metricsFile = join(memoryDir, ".metrics.jsonl");
  const sid = String(sessionId ?? "").trim();
  const seenKinds = new Set();
  const written = [];

  for (const sig of pitfallSignals) {
    if (seenKinds.has(sig.kind)) continue;
    const matchedFiles = new Set();
    const matchedRefs = new Set();
    for (const file of sig.files) {
      for (const doc of docs) {
        if (textMatchesFileRef(doc.lower, file)) {
          matchedFiles.add(file);
          matchedRefs.add(doc.ref);
        }
      }
    }
    if (matchedRefs.size === 0) continue;
    seenKinds.add(sig.kind);
    if (hasRecordedRepeatPitfall(metricsFile, sid, sig.kind)) continue;

    const record = {
      ts: new Date(now).toISOString(),
      event: "repeat_pitfall",
      count: 1,
      signal: sig.kind,
      ...(sid && sid !== "unknown" ? { sessionId: sid } : {}),
      matchedFiles: [...matchedFiles].slice(0, 5),
      matchedRefs: [...matchedRefs].slice(0, 5),
    };
    try {
      mkdirSync(dirname(metricsFile), { recursive: true });
      appendFileSync(metricsFile, `${JSON.stringify(record)}\n`, "utf-8");
      written.push(record);
    } catch {
      // fail-open
    }
  }

  return { recorded: written.length > 0, events: written };
}
