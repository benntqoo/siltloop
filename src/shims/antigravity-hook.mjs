// src/shims/antigravity-hook.mjs — Antigravity camelCase protojson ↔ ZCode hook 薄轉譯器。
//
// R9：失敗路徑維持 stdout {} + exit 0（fail-open），但向 stderr 輸出單行失敗摘要
// （若設 HARNESS_SHIM_DEBUG=1 亦附加 JSONL 至 <pluginRoot>/.shim-debug.log），避免失敗與真放行不可區分。
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * ZCode → Antigravity 工具名映射（單一真源，供 antigravity adapter 子代理轉譯與 shim 共用）。
 * 依 Antigravity 內建遷移指引（migrate-agent-settings）：
 *   Read/Glob/Grep → read_file、Edit → edit_file、Write → write_file、
 *   Bash → [run_command, manage_task]、WebSearch/WebFetch → search_web、Skill → null（無對應）。
 */
export const ZCODE_TO_AGY_TOOLS = {
  Read: ["read_file"],
  Glob: ["read_file"],
  Grep: ["read_file"],
  Edit: ["edit_file"],
  Write: ["write_file"],
  Bash: ["run_command", "manage_task"],
  WebSearch: ["search_web"],
  WebFetch: ["search_web"],
  Skill: null,
};

/**
 * Antigravity PreToolUse toolCall.name → ZCode 標準工具名映射。
 * 涵蓋 Antigravity 2.x 現行工具名（run_command/write_file/edit_file/read_file/search_web）
 * 與舊版／IDE 步階名（view_file/write_to_file/replace_file_content/multi_replace_file_content）。
 * 未收錄的工具名原樣透傳，不猜測。
 */
export const AGY_TO_ZCODE_TOOL = {
  run_command: "Bash",
  write_file: "Write",
  write_to_file: "Write",
  edit_file: "Edit",
  replace_file_content: "Edit",
  multi_replace_file_content: "Edit",
  read_file: "Read",
  view_file: "Read",
  search_web: "WebSearch",
  read_url_content: "WebFetch",
  grep_search: "Grep",
  find_by_name: "Glob",
  list_dir: "Glob",
};

/** 將 Antigravity 工具名正規化為 ZCode 標準工具名（未命中表則原樣回傳）。 */
export function mapAgyToolToZcode(agyToolName) {
  if (typeof agyToolName !== "string" || !agyToolName) return agyToolName;
  const key = agyToolName.toLowerCase();
  return Object.prototype.hasOwnProperty.call(AGY_TO_ZCODE_TOOL, key) ? AGY_TO_ZCODE_TOOL[key] : agyToolName;
}

/**
 * 從 Antigravity transcript.jsonl 讀取最後一筆有文字內容的助手回覆（Stop 事件無 lastAssistantMessage 時使用）。
 * 若該筆記錄被標記 truncated_fields 含 content，嘗試同目錄 transcript_full.jsonl 回補。
 */
export function extractLastAssistantMessageFromTranscript(transcriptPath) {
  if (typeof transcriptPath !== "string" || !transcriptPath || !existsSync(transcriptPath)) return "";
  try {
    const raw = readFileSync(transcriptPath, "utf-8");
    const lines = raw.split(/\r?\n/);
    let matched = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (!entry || typeof entry !== "object") continue;
      const isAssistant =
        entry.type === "PLANNER_RESPONSE" ||
        entry.role === "assistant" ||
        (entry.source === "MODEL" && entry.type !== "GENERIC");
      if (!isAssistant) continue;
      if (typeof entry.content === "string" && entry.content.trim()) {
        matched = entry;
        break;
      }
    }
    if (!matched) return "";
    if (Array.isArray(matched.truncated_fields) && matched.truncated_fields.includes("content")) {
      const fullPath = join(dirname(transcriptPath), "transcript_full.jsonl");
      if (existsSync(fullPath)) {
        try {
          const fullLines = readFileSync(fullPath, "utf-8").split(/\r?\n/);
          for (let i = fullLines.length - 1; i >= 0; i--) {
            const fl = fullLines[i].trim();
            if (!fl) continue;
            try {
              const fe = JSON.parse(fl);
              if (fe && fe.step_index === matched.step_index && typeof fe.content === "string" && fe.content.trim()) {
                return fe.content;
              }
            } catch {}
          }
        } catch {}
      }
    }
    return matched.content;
  } catch {
    return "";
  }
}

/** 將 Antigravity camelCase stdin 轉成 ZCode 鉤子可讀格式（保留原欄位並補齊 snake_case 別名）。 */
export function buildZcodePayload(agyPayload, fallbackEvent = "SessionStart") {
  const p = agyPayload && typeof agyPayload === "object" ? agyPayload : {};
  const eventName = p.hookEventName ?? p.hook_event_name ?? fallbackEvent;
  const cwd = p.cwd ?? (Array.isArray(p.workspacePaths) ? p.workspacePaths[0] : undefined) ?? process.cwd();
  const out = {
    ...p,
    hook_event_name: eventName,
    hookEventName: eventName,
    cwd,
  };
  if (p.conversationId && !out.session_id) out.session_id = p.conversationId;
  if (p.continuationActive === true && out.stop_hook_active === undefined) {
    out.stop_hook_active = true;
  }
  if (
    eventName === "Stop" &&
    !out.last_assistant_message &&
    !out.lastAssistantMessage &&
    typeof p.transcriptPath === "string"
  ) {
    const extracted = extractLastAssistantMessageFromTranscript(p.transcriptPath);
    if (extracted) {
      out.last_assistant_message = extracted;
      out.lastAssistantMessage = extracted;
    }
  }
  if (p.toolCall && typeof p.toolCall === "object") {
    const rawToolName = p.toolCall.name;
    out.raw_tool_name = rawToolName;
    out.tool_name = mapAgyToolToZcode(rawToolName);
    const rawArgs = p.toolCall.args && typeof p.toolCall.args === "object" ? p.toolCall.args : {};
    const toolInput = { ...rawArgs };
    // Antigravity 工具參數多採 PascalCase，補齊 ZCode 守衛規則慣用的 snake_case 別名
    if (typeof rawArgs.CommandLine === "string" && toolInput.command === undefined) {
      toolInput.command = rawArgs.CommandLine;
    }
    const pathVal = rawArgs.Path ?? rawArgs.TargetFile ?? rawArgs.AbsolutePath;
    if (typeof pathVal === "string" && toolInput.file_path === undefined) {
      toolInput.file_path = pathVal;
    }
    const contentVal = rawArgs.Content ?? rawArgs.CodeContent;
    if (typeof contentVal === "string" && toolInput.content === undefined) {
      toolInput.content = contentVal;
    }
    const newVal = rawArgs.Replacement ?? rawArgs.ReplacementContent;
    if (typeof newVal === "string" && toolInput.new_string === undefined) {
      toolInput.new_string = newVal;
    }
    const oldVal = rawArgs.Target ?? rawArgs.TargetContent;
    if (typeof oldVal === "string" && toolInput.old_string === undefined) {
      toolInput.old_string = oldVal;
    }
    out.tool_input = toolInput;
  }
  if (eventName === "PostToolUse") {
    const rawResp = p.toolResult ?? p.toolResponse ?? p.tool_response ?? p.result;
    if (rawResp !== undefined && out.tool_response === undefined) {
      out.tool_response = rawResp;
    } else if (
      out.tool_response === undefined &&
      (p.exitCode !== undefined || p.isError !== undefined || p.output !== undefined)
    ) {
      out.tool_response = {
        ...(p.exitCode !== undefined ? { exitCode: p.exitCode } : {}),
        ...(p.isError !== undefined ? { isError: p.isError } : {}),
        ...(p.output !== undefined ? { output: p.output } : {}),
      };
    }
  }
  return out;
}

/** 將 ZCode 鉤子 stdout JSON 轉譯為 Antigravity 嚴格 camelCase protojson（只輸出合法鍵）。 */
export function translateOutput(eventName, zcodeStdout) {
  const trimmed = String(zcodeStdout ?? "").trim();
  if (!trimmed) return {};
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object") return {};

  if (eventName === "SessionStart") {
    const ctx = parsed.hookSpecificOutput?.additionalContext;
    if (typeof ctx === "string" && ctx.trim()) {
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: ctx,
            },
          },
        ],
      };
    }
    return {};
  }

  if (eventName === "PreToolUse") {
    const dec = parsed.hookSpecificOutput?.permissionDecision;
    const reason = parsed.hookSpecificOutput?.permissionDecisionReason;
    if (dec === "deny" || dec === "ask" || dec === "allow" || dec === "force_ask") {
      return reason ? { decision: dec, reason: String(reason) } : { decision: dec };
    }
    return {};
  }

  if (eventName === "PostToolUse") {
    const ctx = parsed.hookSpecificOutput?.additionalContext;
    if (typeof ctx === "string" && ctx.trim()) {
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: ctx,
            },
          },
        ],
      };
    }
    return {};
  }

  if (eventName === "Stop") {
    if (parsed.decision === "block") {
      return parsed.reason ? { decision: "continue", reason: String(parsed.reason) } : { decision: "continue" };
    }
    return {};
  }

  return {};
}

function recordFailure(pluginRoot, info) {
  const line = `[antigravity-hook fail_open] hook=${info.hook ?? "?"} reason=${info.reason}${info.detail ? ` detail=${String(info.detail).replace(/\s+/g, " ").slice(0, 200)}` : ""}`;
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
  const pluginRoot = process.env.PLUGIN_ROOT ? resolve(process.env.PLUGIN_ROOT) : resolve(shimDir, "..");
  try {
    const targetHook = hookName ? join(pluginRoot, "hooks", `${hookName}.mjs`) : null;
    if (!targetHook || !existsSync(targetHook)) {
      recordFailure(pluginRoot, { hook: hookName, reason: "hook_not_found", detail: targetHook ?? "missing arg" });
      process.stdout.write("{}\n");
      process.exit(0);
    }

    const agyPayload = await readStdin();
    const zcodePayload = buildZcodePayload(agyPayload);
    const timeoutMs = Number(process.env.HARNESS_SHIM_TIMEOUT_MS) || 8000;
    const childEnv = { ...process.env };
    if (process.env.PLUGIN_DATA && !childEnv.ZCODE_PLUGIN_DATA) {
      childEnv.ZCODE_PLUGIN_DATA = process.env.PLUGIN_DATA;
    }
    const r = spawnSync(process.execPath, [targetHook], {
      input: JSON.stringify(zcodePayload),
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
      process.stdout.write("{}\n");
      process.exit(0);
    }
    const out = translateOutput(zcodePayload.hook_event_name, r.stdout);
    process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (err) {
    recordFailure(pluginRoot, { hook: hookName, reason: "exception", detail: err?.message ?? String(err) });
    process.stdout.write("{}\n");
  }
  process.exit(0);
}
