// src/shims/deepseek-cordis-bridge.mjs — DeepSeek Harness 0.4.0-rc.2 Cordis 插件管線 ↔ siltloop 鉤子橋接器。
//
// 職責（依據 docs/research/pi-deepseek-measured.md §3.2 與 @deepseek-ai/dsh-tools 實碼契約）：
//   1. tools/pre-execute waterfall ↔ siltloop PreToolUse：
//      - 正規化工具名（bash/shell/run_command→Bash、read/read_file→Read、write/write_file→Write、edit/edit_file→Edit 等），保留 raw_tool_name。
//      - permissionDecision==="deny" → { kind: "deny", reason }；"ask" → { kind: "ask", reason }；其餘呼叫 next()（或回 { kind: "allow" }）。
//   2. tools/post-execute waterfall ↔ siltloop PostToolUse（及首次工具呼叫附帶未投遞的 SessionStart additionalContexts）：
//      - decision==="block" → { kind: "block", feedback: [{ type: "text", text: reason }] }；
//      - additionalContext → 附加至 accept 決策的 additionalContexts。
//   3. session.start 事件（與獨立 collectSessionContext(cwd)）↔ siltloop SessionStart。
//   4. 任何子進程錯誤、超時或非法 JSON 皆維持 fail-open，向 stderr 寫單行診斷摘要（含 HARNESS_SHIM_DEBUG 支援）。
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/** DeepSeek Harness 工具名 → siltloop 守衛標準工具名。未收錄者原樣透傳。 */
export const DSH_TO_ZCODE_TOOL = {
  bash: "Bash",
  shell: "Bash",
  run_command: "Bash",
  exec: "Bash",
  powershell: "Bash",
  read: "Read",
  read_file: "Read",
  write: "Write",
  write_file: "Write",
  edit: "Edit",
  edit_file: "Edit",
  grep: "Grep",
  search: "Grep",
  glob: "Glob",
  find: "Glob",
  list_dir: "Glob",
  web_fetch: "WebFetch",
  web_search: "WebSearch",
  skill: "Skill",
  subagent: "Agent",
  subagent_fork: "Agent",
};

/** 將 DeepSeek Harness 工具名正規化為 siltloop 標準工具名（未命中表則原樣回傳）。 */
export function mapDshToolToZcode(dshToolName) {
  if (typeof dshToolName !== "string" || !dshToolName) return dshToolName;
  const key = dshToolName.toLowerCase();
  return Object.prototype.hasOwnProperty.call(DSH_TO_ZCODE_TOOL, key) ? DSH_TO_ZCODE_TOOL[key] : dshToolName;
}

/** 將 DeepSeek Cordis 工具執行物件（exec）轉為 siltloop 標準 snake_case stdin JSON。 */
export function buildSiltloopPayload(eventName, exec = {}, extra = {}) {
  const cwd = extra?.cwd ?? exec?.cwd ?? exec?.agent?.cwd ?? process.cwd();
  const sessionId = extra?.sessionId ?? exec?.sessionId ?? exec?.agent?.sessionId ?? undefined;
  const base = {
    hook_event_name: eventName,
    cwd,
    ...(sessionId ? { session_id: String(sessionId) } : {}),
  };

  if (eventName === "SessionStart") {
    return {
      ...base,
      source: extra?.source ?? "startup",
    };
  }

  if (eventName === "PreToolUse" || eventName === "PostToolUse") {
    const rawTool = typeof exec?.name === "string" ? exec.name : typeof exec?.toolName === "string" ? exec.toolName : "";
    const rawArgs = exec?.arguments ?? exec?.args ?? exec?.input;
    const toolInput = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? { ...rawArgs } : {};
    const pathVal = toolInput.file_path ?? toolInput.path ?? toolInput.filePath;
    if (typeof pathVal === "string" && toolInput.file_path === undefined) {
      toolInput.file_path = pathVal;
    }
    const out = {
      ...base,
      tool_name: mapDshToolToZcode(rawTool),
      raw_tool_name: rawTool,
      tool_input: toolInput,
      ...(exec?.callId ? { tool_use_id: String(exec.callId) } : {}),
    };
    if (eventName === "PostToolUse" && extra?.result !== undefined) {
      out.tool_response = extra.result;
    }
    return out;
  }

  return base;
}

function recordFailure(pluginRoot, info) {
  const line = `[deepseek-cordis fail_open] hook=${info.hook ?? "?"} reason=${info.reason}${info.detail ? ` detail=${String(info.detail).replace(/\s+/g, " ").slice(0, 200)}` : ""}`;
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

/**
 * 建立 DeepSeek Harness Cordis 插件物件（export name / inject / apply）。
 * `hooks`: { SessionStart?: string[], PreToolUse?: string[], PostToolUse?: string[] }
 */
export function createDeepSeekCordisPlugin({
  pluginName,
  pluginRoot,
  hooks = {},
  runHook = runSiltloopHook,
}) {
  const sessionHooks = Array.isArray(hooks.SessionStart) ? hooks.SessionStart : [];
  const preToolHooks = Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse : [];
  const postToolHooks = Array.isArray(hooks.PostToolUse) ? hooks.PostToolUse : [];

  const collectSessionContexts = (cwd = process.cwd(), extra = {}) => {
    const collected = [];
    const payload = buildSiltloopPayload("SessionStart", {}, { ...extra, cwd });
    for (const h of sessionHooks) {
      const res = runHook(h, pluginRoot, payload);
      const text = res?.hookSpecificOutput?.additionalContext;
      if (typeof text === "string" && text.trim()) {
        collected.push(text.trim());
      }
    }
    return collected;
  };

  const MAX_TRACKED_SESSIONS = 100;

  function resolveSessionKey(source, defaultCwd) {
    const sid = source?.sessionId ?? source?.agent?.sessionId;
    if (sid !== undefined && sid !== null && String(sid).trim() !== "") {
      return `sid:${String(sid)}`;
    }
    return `cwd:${String(source?.cwd ?? source?.agent?.cwd ?? defaultCwd)}`;
  }

  function apply(ctx, config = {}) {
    const defaultCwd = config?.cwd ?? process.cwd();
    // S3：以 Map 按 sessionId（缺省退回 cwd）隔離多會話 SessionStart 狀態，並限制上限防記憶體洩漏
    const sessionStates = new Map();

    const getSessionState = (key) => sessionStates.get(key);
    const setSessionState = (key, state) => {
      if (sessionStates.has(key)) sessionStates.delete(key);
      sessionStates.set(key, state);
      while (sessionStates.size > MAX_TRACKED_SESSIONS) {
        const oldestKey = sessionStates.keys().next().value;
        sessionStates.delete(oldestKey);
      }
      return state;
    };

    if (sessionHooks.length > 0 && typeof ctx?.on === "function") {
      ctx.on("session.start", (ev) => {
        const key = resolveSessionKey(ev, defaultCwd);
        const collected = collectSessionContexts(ev?.cwd ?? defaultCwd, {
          sessionId: ev?.sessionId,
          source: ev?.source ?? "startup",
        });
        setSessionState(key, { collected: true, pendingContexts: collected });
        return collected;
      });
    }

    if (preToolHooks.length > 0 && typeof ctx?.on === "function") {
      ctx.on("tools/pre-execute", async (exec, next) => {
        const proceed = () => (typeof next === "function" ? next() : { kind: "allow" });
        try {
          const payload = buildSiltloopPayload("PreToolUse", exec, { cwd: exec?.cwd ?? defaultCwd });
          for (const h of preToolHooks) {
            const res = runHook(h, pluginRoot, payload);
            const hso = res?.hookSpecificOutput;
            const dec = hso?.permissionDecision;
            if (dec === "deny") {
              return {
                kind: "deny",
                reason: String(hso?.permissionDecisionReason || `[siltloop:${pluginName}] Tool call blocked by guardrail`),
              };
            }
            if (dec === "ask") {
              return {
                kind: "ask",
                reason: String(
                  hso?.permissionDecisionReason || `[siltloop:${pluginName}] Tool call requires confirmation`,
                ),
              };
            }
          }
        } catch (err) {
          recordFailure(pluginRoot, {
            hook: pluginName,
            reason: "pre_execute_exception",
            detail: err instanceof Error ? err.message : String(err),
          });
        }
        return proceed();
      });
    }

    if ((postToolHooks.length > 0 || sessionHooks.length > 0) && typeof ctx?.on === "function") {
      ctx.on("tools/post-execute", async (exec, result, next) => {
        const extraContexts = [];
        // S2：僅將 siltloop 鉤子邏輯包在 try/catch；next() 置於外層，確保無論成功或下游拋錯皆最多呼叫一次
        try {
          if (sessionHooks.length > 0) {
            const key = resolveSessionKey(exec, defaultCwd);
            let state = getSessionState(key);
            if (!state?.collected) {
              const collected = collectSessionContexts(exec?.cwd ?? defaultCwd, {
                sessionId: exec?.sessionId ?? exec?.agent?.sessionId,
              });
              state = setSessionState(key, { collected: true, pendingContexts: collected });
            }
            if (state.pendingContexts.length > 0) {
              extraContexts.push(...state.pendingContexts);
              state.pendingContexts = [];
            }
          }

          if (postToolHooks.length > 0) {
            const payload = buildSiltloopPayload("PostToolUse", exec, { cwd: exec?.cwd ?? defaultCwd, result });
            for (const h of postToolHooks) {
              const res = runHook(h, pluginRoot, payload);
              if (res?.decision === "block") {
                const reason = String(res.reason || `[siltloop:${pluginName}] Tool result blocked`);
                return {
                  kind: "block",
                  feedback: [{ type: "text", text: reason }],
                  ...(extraContexts.length > 0 ? { additionalContexts: extraContexts } : {}),
                };
              }
              const add = res?.hookSpecificOutput?.additionalContext;
              if (typeof add === "string" && add.trim()) {
                extraContexts.push(add.trim());
              }
            }
          }
        } catch (err) {
          recordFailure(pluginRoot, {
            hook: pluginName,
            reason: "post_execute_exception",
            detail: err instanceof Error ? err.message : String(err),
          });
        }

        const baseDecision = typeof next === "function" ? await next() : { kind: "accept" };
        if (extraContexts.length === 0) return baseDecision;
        const baseObj = baseDecision && typeof baseDecision === "object" ? baseDecision : { kind: "accept" };
        const existingContexts = Array.isArray(baseObj.additionalContexts) ? baseObj.additionalContexts : [];
        return {
          ...baseObj,
          additionalContexts: [...existingContexts, ...extraContexts],
        };
      });
    }
  }

  return {
    name: `siltloop-${pluginName}`,
    inject: [],
    apply,
    collectSessionContexts,
  };
}
