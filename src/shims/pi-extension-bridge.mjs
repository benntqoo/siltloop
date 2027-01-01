// src/shims/pi-extension-bridge.mjs — Pi 1.12.0 ExtensionAPI ↔ siltloop 鉤子同進程橋接器。
//
// 職責（依據 docs/research/pi-deepseek-measured.md §3.1 實測契約）：
//   1. session_start / before_agent_start ↔ siltloop SessionStart（注入 additionalContext）。
//   2. tool_call ↔ siltloop PreToolUse（工具名正規化 bash/powershell→Bash、read→Read 等；deny/ask 轉 { block: true, reason }）。
//   3. tool_result ↔ siltloop PostToolUse（若回傳 additionalContext 則附加文字區塊）。
//   4. agent_before_settle ↔ siltloop Stop（decision==="block" 轉 { entries: [custom_message], continue: true }）。
//   5. 任何子進程錯誤、超時或非法 JSON 皆維持 fail-open，向 stderr 寫單行診斷摘要（含 HARNESS_SHIM_DEBUG 支援）。
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/** Pi 1.12.0 內建小寫工具名 → siltloop 守衛標準工具名。未收錄者原樣透傳。 */
export const PI_TO_ZCODE_TOOL = {
  bash: "Bash",
  powershell: "Bash",
  read: "Read",
  write: "Write",
  edit: "Edit",
  grep: "Grep",
  find: "Glob",
  ls: "Glob",
};

/** 將 Pi 工具名正規化為 siltloop 標準工具名（未命中表則原樣回傳）。 */
export function mapPiToolToZcode(piToolName) {
  if (typeof piToolName !== "string" || !piToolName) return piToolName;
  const key = piToolName.toLowerCase();
  return Object.prototype.hasOwnProperty.call(PI_TO_ZCODE_TOOL, key) ? PI_TO_ZCODE_TOOL[key] : piToolName;
}

function extractTextFromMessageContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => block && typeof block === "object" && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
}

function extractLastAssistantMessage(event) {
  const lists = [event?.context?.contextMessages, event?.context?.llmMessages, event?.messages];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (let i = list.length - 1; i >= 0; i--) {
      const msg = list[i];
      if (msg && msg.role === "assistant") {
        const text = extractTextFromMessageContent(msg.content);
        if (text.trim()) return text;
      }
    }
  }
  return "";
}

/** 將 Pi ExtensionAPI 事件物件轉為 siltloop 鉤子標準 snake_case stdin JSON。 */
export function buildSiltloopPayload(eventType, event = {}, ctx = {}) {
  const cwd = ctx?.cwd ?? event?.cwd ?? process.cwd();
  const sessionId = ctx?.sessionId ?? ctx?.session?.id ?? event?.sessionId ?? undefined;
  const base = {
    hook_event_name: eventType,
    cwd,
    ...(sessionId ? { session_id: String(sessionId) } : {}),
  };

  if (eventType === "SessionStart") {
    return {
      ...base,
      source: event?.reason ?? "startup",
    };
  }

  if (eventType === "PreToolUse" || eventType === "PostToolUse") {
    const rawTool = typeof event?.toolName === "string" ? event.toolName : "";
    const rawInput = event?.input && typeof event.input === "object" ? { ...event.input } : {};
    const pathVal = rawInput.file_path ?? rawInput.path ?? rawInput.filePath;
    if (typeof pathVal === "string" && rawInput.file_path === undefined) {
      rawInput.file_path = pathVal;
    }
    const out = {
      ...base,
      tool_name: mapPiToolToZcode(rawTool),
      raw_tool_name: rawTool,
      tool_input: rawInput,
      ...(event?.toolCallId ? { tool_use_id: event.toolCallId } : {}),
    };
    if (eventType === "PostToolUse") {
      out.tool_response = {
        content: event?.content ?? [],
        isError: Boolean(event?.isError),
        ...(event?.exitCode !== undefined ? { exitCode: event.exitCode } : {}),
        ...(event?.details && typeof event.details === "object" ? { details: event.details } : {}),
      };
    }
    return out;
  }

  if (eventType === "Stop") {
    return {
      ...base,
      stop_hook_active: Boolean(event?.stop_hook_active ?? event?.stopHookActive ?? false),
      last_assistant_message: extractLastAssistantMessage(event),
      outcome: event?.outcome ?? "completed",
    };
  }

  return base;
}

function recordFailure(pluginRoot, info) {
  const line = `[pi-bridge fail_open] hook=${info.hook ?? "?"} reason=${info.reason}${info.detail ? ` detail=${String(info.detail).replace(/\s+/g, " ").slice(0, 200)}` : ""}`;
  try {
    process.stderr.write(`${line}\n`);
  } catch {}
  if (process.env.HARNESS_SHIM_DEBUG === "1" || process.env.HARNESS_SHIM_LOG) {
    try {
      const logFile = process.env.HARNESS_SHIM_LOG || join(pluginRoot, ".shim-debug.log");
      appendFileSync(logFile, `${JSON.stringify({ ts: new Date().toISOString(), ...info })}\n`, "utf-8");
    } catch {}
  }
}

/** 執行單一 siltloop 鉤子腳本並解析 JSON 輸出；任何錯誤皆 fail-open 回傳 null。 */
export function runSiltloopHook(hookName, pluginRoot, payload, { timeoutMs, env = process.env } = {}) {
  const targetHook = hookName ? join(pluginRoot, "hooks", `${hookName}.mjs`) : null;
  if (!targetHook || !existsSync(targetHook)) {
    recordFailure(pluginRoot, { hook: hookName, reason: "hook_not_found", detail: targetHook ?? "missing arg" });
    return null;
  }
  const effectiveTimeout = Number(timeoutMs ?? env?.HARNESS_SHIM_TIMEOUT_MS) || 8000;
  try {
    const childEnv = { ...env, PLUGIN_ROOT: pluginRoot };
    if (childEnv.PLUGIN_DATA && !childEnv.ZCODE_PLUGIN_DATA) {
      childEnv.ZCODE_PLUGIN_DATA = childEnv.PLUGIN_DATA;
    }
    const r = spawnSync(process.execPath, [targetHook], {
      input: JSON.stringify(payload),
      encoding: "utf-8",
      timeout: effectiveTimeout,
      env: childEnv,
      windowsHide: true,
    });
    if (r.error || r.status !== 0) {
      recordFailure(pluginRoot, {
        hook: hookName,
        reason: r.error?.code === "ETIMEDOUT" ? "timeout" : "child_failed",
        status: r.status,
        signal: r.signal,
        detail: r.error?.message || r.stderr || "",
      });
      return null;
    }
    const trimmed = String(r.stdout ?? "").trim();
    if (!trimmed) return null;
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (err) {
    recordFailure(pluginRoot, {
      hook: hookName,
      reason: "exception",
      detail: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

function hasStopCustomMessageInCurrentTurn(event, stopCustomType) {
  const lists = [event?.context?.contextMessages, event?.context?.llmMessages, event?.messages];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (let i = list.length - 1; i >= 0; i--) {
      const msg = list[i];
      if (!msg || typeof msg !== "object") continue;
      if (msg.customType === stopCustomType) return true;
      if (msg.role === "user") break;
    }
  }
  return false;
}

/**
 * 建立 Pi 1.12.0 ExtensionFactory：將 siltloop 插件鉤子橋接至 Pi ExtensionAPI 事件。
 * `hooks`: { SessionStart?: string[], PreToolUse?: string[], PostToolUse?: string[], Stop?: string[] }
 */
export function createPiExtension({
  pluginName,
  pluginRoot,
  hooks = {},
  commandDescription = null,
  runHook = runSiltloopHook,
}) {
  const sessionHooks = Array.isArray(hooks.SessionStart) ? hooks.SessionStart : [];
  const preToolHooks = Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse : [];
  const postToolHooks = Array.isArray(hooks.PostToolUse) ? hooks.PostToolUse : [];
  const stopHooks = Array.isArray(hooks.Stop) ? hooks.Stop : [];
  const MAX_TRACKED_SESSIONS = 100;

  return function siltloopPiExtension(pi) {
    // S3 + S4：以 Map 按 sessionId（缺省退回 cwd）隔離多會話 SessionStart 與 Stop 防重入狀態
    const sessionStates = new Map();

    const resolveSessionKey = (event, ctx) => {
      const sid = ctx?.sessionId ?? ctx?.session?.id ?? event?.sessionId;
      if (sid !== undefined && sid !== null && String(sid).trim() !== "") {
        return `sid:${String(sid)}`;
      }
      return `cwd:${String(ctx?.cwd ?? event?.cwd ?? process.cwd())}`;
    };

    const getOrCreateSessionState = (key) => {
      let state = sessionStates.get(key);
      if (state) {
        sessionStates.delete(key);
        sessionStates.set(key, state);
        return state;
      }
      state = { initialized: false, pendingContexts: [], stopHookActive: false };
      sessionStates.set(key, state);
      while (sessionStates.size > MAX_TRACKED_SESSIONS) {
        const oldestKey = sessionStates.keys().next().value;
        sessionStates.delete(oldestKey);
      }
      return state;
    };

    const collectSessionContexts = (event, ctx) => {
      const collected = [];
      const payload = buildSiltloopPayload("SessionStart", event, ctx);
      for (const h of sessionHooks) {
        const res = runHook(h, pluginRoot, payload);
        const text = res?.hookSpecificOutput?.additionalContext;
        if (typeof text === "string" && text.trim()) {
          collected.push(text.trim());
        }
      }
      return collected;
    };

    if (typeof pi.registerCommand === "function") {
      pi.registerCommand(`siltloop-${pluginName}`, {
        description:
          commandDescription ??
          `Show siltloop ${pluginName} Pi extension bridge status (SessionStart=${sessionHooks.length}, PreToolUse=${preToolHooks.length}, PostToolUse=${postToolHooks.length}, Stop=${stopHooks.length})`,
        handler: async () => {},
      });
    }

    if (sessionHooks.length > 0 && typeof pi.on === "function") {
      pi.on("session_start", (event, ctx) => {
        const key = resolveSessionKey(event, ctx);
        const state = getOrCreateSessionState(key);
        state.initialized = true;
        state.pendingContexts = collectSessionContexts(event, ctx);
        state.stopHookActive = false;
      });

      pi.on("before_agent_start", (event, ctx) => {
        const key = resolveSessionKey(event, ctx);
        const state = getOrCreateSessionState(key);
        if (!state.initialized) {
          state.initialized = true;
          state.pendingContexts = collectSessionContexts({ reason: "startup" }, ctx);
        }
        if (state.pendingContexts.length === 0) return undefined;
        const combined = state.pendingContexts.join("\n\n");
        state.pendingContexts = [];
        return {
          message: {
            customType: `siltloop:${pluginName}:session`,
            content: combined,
            display: false,
          },
        };
      });
    }

    if (preToolHooks.length > 0 && typeof pi.on === "function") {
      pi.on("tool_call", (event, ctx) => {
        const payload = buildSiltloopPayload("PreToolUse", event, ctx);
        for (const h of preToolHooks) {
          const res = runHook(h, pluginRoot, payload);
          const hso = res?.hookSpecificOutput;
          const dec = hso?.permissionDecision;
          if (dec === "deny" || dec === "ask") {
            const reason =
              hso?.permissionDecisionReason ||
              (dec === "ask"
                ? `[siltloop:${pluginName}] Tool call requires confirmation (blocked in Pi tool_call)`
                : `[siltloop:${pluginName}] Tool call blocked by guardrail`);
            return { block: true, reason: String(reason) };
          }
        }
        return undefined;
      });
    }

    if (postToolHooks.length > 0 && typeof pi.on === "function") {
      pi.on("tool_result", (event, ctx) => {
        const payload = buildSiltloopPayload("PostToolUse", event, ctx);
        const extraTexts = [];
        for (const h of postToolHooks) {
          const res = runHook(h, pluginRoot, payload);
          const add = res?.hookSpecificOutput?.additionalContext;
          if (typeof add === "string" && add.trim()) extraTexts.push(add.trim());
        }
        if (extraTexts.length === 0) return undefined;
        const existing = Array.isArray(event?.content) ? event.content : [];
        return {
          content: [...existing, ...extraTexts.map((text) => ({ type: "text", text }))],
        };
      });
    }

    if (stopHooks.length > 0 && typeof pi.on === "function") {
      const stopCustomType = `siltloop:${pluginName}:stop`;
      pi.on("agent_before_settle", (event, ctx) => {
        if (event?.outcome && event.outcome !== "completed") return undefined;
        const key = resolveSessionKey(event, ctx);
        const state = getOrCreateSessionState(key);
        // S4：防重入閘 — 本輪若因前次 Stop block 續行（狀態旗標、event.stop_hook_active 或同輪已注入 stop custom_message），立即放行並清除旗標
        const isReentry = Boolean(
          state.stopHookActive ||
            event?.stop_hook_active === true ||
            event?.stopHookActive === true ||
            hasStopCustomMessageInCurrentTurn(event, stopCustomType),
        );
        if (isReentry) {
          state.stopHookActive = false;
          return undefined;
        }
        const payload = buildSiltloopPayload("Stop", { ...event, stop_hook_active: false }, ctx);
        for (const h of stopHooks) {
          const res = runHook(h, pluginRoot, payload);
          if (res?.decision === "block") {
            const reason = res.reason ? String(res.reason) : `[siltloop:${pluginName}] Please review before settling.`;
            state.stopHookActive = true;
            return {
              entries: [
                {
                  type: "custom_message",
                  customType: stopCustomType,
                  content: reason,
                  display: true,
                },
              ],
              continue: true,
            };
          }
        }
        return undefined;
      });
    }
  };
}
