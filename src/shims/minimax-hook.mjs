// src/shims/minimax-hook.mjs — MiniMax Code snake_case JSON ↔ siltloop 鉤子薄轉譯器。
//
// 職責：
//   1. 將 MiniMax 小寫原生工具名（bash / write / edit / read / grep / glob / web_fetch / skill / task / agent）
//      正規化為 siltloop 守衛規則標準名（Bash / Write / Edit / Read / Grep / Glob / WebFetch / Skill / Task / Agent），
//      同時保留 raw_tool_name，使 .agents/guardrails.json 寫標準名或小寫原名皆可生效。
//   2. 補齊 MiniMax 注入的 PLUGIN_DATA → ZCODE_PLUGIN_DATA 與 MINIMAX_PROJECT_DIR → cwd 退路。
//   3. 確保 hookSpecificOutput 必帶與當前事件一致的 hookEventName（MiniMax V1 契約要求）。
//   4. 失敗路徑維持 fail-open（exit 0 + 空 stdout），向 stderr 寫單行診斷摘要（含 HARNESS_SHIM_DEBUG 支援）。
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * ZCode／siltloop 標準工具名 → MiniMax 原生小寫工具名映射（供 minimax adapter 子代理轉譯共用）。
 * 依 MiniMax Local Plugin Subagent 契約：僅能填原生小寫工具名，禁填 Read/Bash/task。
 */
export const ZCODE_TO_MINIMAX_TOOLS = {
  Read: ["read"],
  Edit: ["edit"],
  Write: ["write"],
  Bash: ["bash"],
  Grep: ["grep"],
  Glob: ["glob"],
  WebFetch: ["web_fetch"],
  WebSearch: null, // MiniMax 由 features.webSearch 控制，非 tools 陣列項目
  Skill: ["skill"],
  Task: null, // MiniMax Local Plugin Subagent 禁填 task
  Agent: null, // MiniMax Local Plugin Subagent 禁填 agent
};

/** MiniMax PreToolUse 小寫原生工具名 → siltloop 守衛標準工具名。未收錄者原樣透傳。 */
export const MINIMAX_TO_ZCODE_TOOL = {
  bash: "Bash",
  write: "Write",
  edit: "Edit",
  read: "Read",
  grep: "Grep",
  glob: "Glob",
  web_fetch: "WebFetch",
  skill: "Skill",
  task: "Task",
  agent: "Agent",
};

/** 將 MiniMax 原生工具名正規化為 siltloop 標準工具名（未命中表則原樣回傳）。 */
export function mapMinimaxToolToZcode(minimaxToolName) {
  if (typeof minimaxToolName !== "string" || !minimaxToolName) return minimaxToolName;
  const key = minimaxToolName.toLowerCase();
  return Object.prototype.hasOwnProperty.call(MINIMAX_TO_ZCODE_TOOL, key)
    ? MINIMAX_TO_ZCODE_TOOL[key]
    : minimaxToolName;
}

/** 將 MiniMax stdin JSON 轉成 siltloop 鉤子可讀格式（保留原始欄位與 raw_tool_name）。 */
export function buildSiltloopPayload(mmPayload, fallbackEvent = "SessionStart") {
  const p = mmPayload && typeof mmPayload === "object" ? mmPayload : {};
  const eventName = p.hook_event_name ?? p.hookEventName ?? fallbackEvent;
  const cwd = p.cwd ?? process.env.MINIMAX_PROJECT_DIR ?? process.cwd();
  const out = {
    ...p,
    hook_event_name: eventName,
    cwd,
  };
  if (typeof p.tool_name === "string" && p.tool_name) {
    out.raw_tool_name = p.tool_name;
    out.tool_name = mapMinimaxToolToZcode(p.tool_name);
  }
  if (p.tool_input && typeof p.tool_input === "object") {
    const ti = { ...p.tool_input };
    // MiniMax 部分工具參數可能採 path / filePath，補齊 file_path 供 guardrails 規則比對
    const pathVal = ti.file_path ?? ti.path ?? ti.filePath;
    if (typeof pathVal === "string" && ti.file_path === undefined) {
      ti.file_path = pathVal;
    }
    out.tool_input = ti;
  }
  return out;
}

/** 驗證並正規化子鉤子 stdout JSON 為 MiniMax V1 合法格式；空輸出或非法 JSON 回 null（靜默放行）。 */
export function translateOutput(eventName, childStdout) {
  const trimmed = String(childStdout ?? "").trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  if (eventName === "SessionStart" || eventName === "SubagentStart") {
    const ctx = parsed.hookSpecificOutput?.additionalContext;
    if (typeof ctx === "string" && ctx.trim()) {
      return {
        hookSpecificOutput: {
          hookEventName: eventName,
          additionalContext: ctx,
        },
      };
    }
    return null;
  }

  if (eventName === "PreToolUse") {
    const hso = parsed.hookSpecificOutput;
    const dec = hso?.permissionDecision;
    if (dec === "deny" || dec === "ask" || dec === "allow") {
      const out = {
        hookEventName: "PreToolUse",
        permissionDecision: dec,
      };
      if (hso.permissionDecisionReason) out.permissionDecisionReason = String(hso.permissionDecisionReason);
      if (hso.additionalContext) out.additionalContext = String(hso.additionalContext);
      if (hso.updatedInput && typeof hso.updatedInput === "object") out.updatedInput = hso.updatedInput;
      return { hookSpecificOutput: out };
    }
    return null;
  }

  if (eventName === "PostToolUse") {
    const ctx = parsed.hookSpecificOutput?.additionalContext;
    if (typeof ctx === "string" && ctx.trim()) {
      return {
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          additionalContext: ctx,
        },
      };
    }
    return null;
  }

  if (eventName === "Stop" || eventName === "SubagentStop") {
    if (parsed.decision === "block") {
      return parsed.reason ? { decision: "block", reason: String(parsed.reason) } : { decision: "block" };
    }
    return null;
  }

  return parsed;
}

function recordFailure(pluginRoot, info) {
  const line = `[minimax-hook fail_open] hook=${info.hook ?? "?"} reason=${info.reason}${info.detail ? ` detail=${String(info.detail).replace(/\s+/g, " ").slice(0, 200)}` : ""}`;
  try {
    process.stderr.write(`${line}\n`);
  } catch {}
  if (process.env.HARNESS_SHIM_DEBUG === "1" || process.env.HARNESS_SHIM_LOG) {
    try {
      const baseDir = process.env.PLUGIN_DATA || pluginRoot;
      const logFile = process.env.HARNESS_SHIM_LOG || join(baseDir, ".shim-debug.log");
      appendFileSync(logFile, `${JSON.stringify({ ts: new Date().toISOString(), ...info })}\n`, "utf-8");
    } catch {}
  }
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf-8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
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

if (isDirectEntry(process.argv[1], import.meta.url)) {
  const hookName = process.argv[2];
  const shimDir = dirname(fileURLToPath(import.meta.url));
  const pluginRoot =
    process.env.PLUGIN_ROOT || process.env.MINIMAX_PLUGIN_ROOT
      ? resolve(process.env.PLUGIN_ROOT || process.env.MINIMAX_PLUGIN_ROOT)
      : resolve(shimDir, "..");
  try {
    const targetHook = hookName ? join(pluginRoot, "hooks", `${hookName}.mjs`) : null;
    if (!targetHook || !existsSync(targetHook)) {
      recordFailure(pluginRoot, { hook: hookName, reason: "hook_not_found", detail: targetHook ?? "missing arg" });
      process.exit(0);
    }

    const mmPayload = await readStdin();
    const siltloopPayload = buildSiltloopPayload(mmPayload);
    const timeoutMs = Number(process.env.HARNESS_SHIM_TIMEOUT_MS) || 8000;
    const childEnv = { ...process.env };
    if (process.env.PLUGIN_DATA && !childEnv.ZCODE_PLUGIN_DATA) {
      childEnv.ZCODE_PLUGIN_DATA = process.env.PLUGIN_DATA;
    }
    const r = spawnSync(process.execPath, [targetHook], {
      input: JSON.stringify(siltloopPayload),
      encoding: "utf-8",
      timeout: timeoutMs,
      env: childEnv,
    });
    if (r.error || r.status !== 0) {
      recordFailure(pluginRoot, {
        hook: hookName,
        reason: r.error?.code === "ETIMEDOUT" ? "timeout" : "child_failed",
        status: r.status,
        signal: r.signal,
        detail: r.error?.message || r.stderr || "",
      });
      process.exit(0);
    }
    const out = translateOutput(siltloopPayload.hook_event_name, r.stdout);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (err) {
    recordFailure(pluginRoot, { hook: hookName, reason: "exception", detail: err?.message ?? String(err) });
  }
  process.exit(0);
}
