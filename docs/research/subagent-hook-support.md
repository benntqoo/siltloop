# 9 家 Harness Subagent 與 Hook 支援度調研

- **調研日期**：2026-12-31
- **調研對象**：`zcode`、`antigravity`、`minimax code`、`pi`、`deepseek harness`、`codex`、`workbuddy`、`gemini cli`、`opencode`（共 9 家專案導向 harness；消費版 Gemini Desktop 已依 [adapter-skills-spec.md](../spec/adapter-skills-spec.md) D-SK2 排除）。
- **證據分級**：
  - **L1（官方文件＋本機實測）**：本機已安裝運行環境並實際執行探針驗證（Antigravity、OpenCode `1.15.5`、Codex CLI `0.137.0`）。
  - **L2（官方／公開文件查證）**：查證官方文件、原始碼協議或公開規格，本機未安裝運行 CLI（ZCode、MiniMax Code、Pi、DeepSeek Harness、WorkBuddy、Gemini CLI）。

---

## 1. Subagent 支援度矩陣

| Harness | 定義格式與路徑（專案級 / 全局） | 觸發／委派方式 | 模型指定方式 | 驗證層級 |
|---|---|---|---|---|
| **Google Antigravity** | 插件隨附 `agents/*.md`（YAML frontmatter＋Markdown 系統提示）或會話內 `define_subagent`；路徑隨插件落於 `.agents/plugins/<pkg>/` 或 `~/.gemini/config/plugins/<pkg>/` | 主代理呼叫 `invoke_subagent(TypeName, Role, Prompt, Model, Workspace)`（非同步背景執行，完成後回傳訊息） | 委派參數 `Model`：`inherit`（預設）、`flash_lite`、`flash`、`pro` 等檔位 | **L1**（內建文件＋當前運行環境） |
| **OpenCode** (`1.15.5`) | 專案 `.opencode/agents/<name>.md`、全局 `~/.config/opencode/agents/<name>.md`（YAML frontmatter 設 `mode: subagent`）；或於 `opencode.json` / `opencode.jsonc` 的 `"agents"` 宣告 | 主代理按 `description` 自動委派子任務，或使用者點名切換／呼叫 | Frontmatter `model: <provider>/<model>`（實測解析為 `{ providerID, modelID }`） | **L1**（官方文件＋`opencode debug agent` 實測） |
| **OpenAI Codex CLI** (`0.137.0`) | **TOML 檔**（非 Markdown）：專案 `.codex/agents/<name>.toml`、全局 `~/.codex/agents/<name>.toml`（欄位 `name`、`description`、`developer_instructions`、`sandbox_mode`） | 預設不自動猜測派發；於主提示中顯式點名（如 `Spawn <name> ...`）或由編排規則觸發；`multi_agent` 旗標實測為 `stable: true` | TOML 欄位 `model = "..."` 與 `model_reasoning_effort = "low" \| "medium" \| "high"` | **L1**（官方文件＋`codex features list` 實測；專案層需信任） |
| **ZCode** | Markdown（YAML frontmatter＋系統提示）：專案 `.zcode/agents/*.md`、全局 `~/.zcode/agents/*.md`（亦隨插件 `agents/` 分發） | 主代理透過任務委派工具（Task / Subagent 區塊）依 `description` 或顯式名稱派發 | Frontmatter `model`／推理檔位（本機設定頁常附 `model`／`thoughtLevel`，同步時須保留本機覆寫） | **L2**（官方文件＋既有 `siltloop` 子代理規格） |
| **MiniMax Code** (`mcode`) | Markdown：專案 `.minimax/agents/*.md`、全局 `~/.minimax/agents/*.md`（或插件 `agents/`，相容 `.claude/agents/` 風格） | 主代理將高噪音探索／審查任務委派給隔離上下文子代理並取回精簡摘要 | Frontmatter `model` 欄位（未設時繼承父會話） | **L2**（官方／公開文件） |
| **Gemini CLI** | Markdown（YAML frontmatter＋系統提示＋工具權限）：專案 `.gemini/agents/*.md`、全局 `~/.gemini/agents/*.md` | 主代理依描述委派，或於互動介面以 `@agent_name` 手動觸發；管理命令 `/agents list`、`/agents reload` | Frontmatter 宣告模型與工具存取限制 | **L2**（官方文件） |
| **WorkBuddy** | Markdown（YAML frontmatter＋系統提示，**支援於 frontmatter 內聯宣告專屬 `hooks`**）：專案 `.workbuddy/agents/*.md`、全局 `~/.workbuddy/agents/*.md`（相容 `.codebuddy/agents/`） | 主代理委派專門子代理（搜尋／除錯／審查等） | Frontmatter 宣告模型與工具配置（外部來源 frontmatter hooks 受安全閘門管控） | **L2**（官方文件） |
| **DeepSeek Harness** (`dsh`) | 透過 `dsh-subagent` 服務配置多種委派後端（Local spawn/fork、ACP、DSH SDK，亦可直接委派給外部 Claude Code 或 Codex） | 主代理平行委派給子代理，具獨立工作目錄與生命週期（可搭配 `dsh-subagent-hub` 監控） | 由所選委派後端／配置決定（繼承或指定後端模型） | **L2**（公開文件／開源倉庫） |
| **Pi** (`pi-coding-agent`) | 無單一內建 `.pi/agents/*.md` 靜態規範；透過擴充套件（如 `pi-subagents`）以子進程（`pi --mode json -p --no-session`）衍生 | 擴充套件註冊委派工具／命令，衍生背景或前景隔離子進程 | 透過子進程 CLI 參數或擴充設定指定模型 | **L2**（官方文件／擴充生態） |

---

## 2. Hook 支援度矩陣

| Harness | 設定路徑（專案 / 全局 / 插件） | 主要事件種類 | 協議與執行方式 | 阻擋／改寫／注入能力 | 信任閘門與特性 | 驗證層級 |
|---|---|---|---|---|---|---|
| **Google Antigravity** | `.agents/hooks.json`、`~/.gemini/config/hooks.json`、原生插件**根目錄** `<plugin>/hooks.json` | `SessionStart`、`PreToolUse`、`PostToolUse`、`PreInvocation`、`PostInvocation`、`Stop`（共 6 種；`Pre/PostToolUse` 採分組 `matcher`，其餘為扁平陣列） | 同步 Shell command（僅 `type: "command"`）；**嚴格 camelCase protojson** `stdin`/`stdout`（未知鍵會導致解析失敗） | **阻擋**：`PreToolUse` 回 `decision: "deny" \| "ask" \| "force_ask"`；`Stop` 回 `decision: "continue"` 攔停。<br>**改寫**：`PreToolUse` 淺層 `overwrite` 參數、`PostToolUse` `overwriteResult`。<br>**注入**：`SessionStart`/`PreInvocation`/`PostInvocation` 透過 `injectSteps` 注入 `systemMessage`/`userMessage`/`errorMessage`。 | 使用者／工作區 hook 失敗時 **fail-open**；組織策略 hook 為 fail-closed。 | **L1**（內建 `hooks.md`＋[antigravity-hook.mjs](../../src/shims/antigravity-hook.mjs) 實戰驗證） |
| **OpenAI Codex CLI** (`0.137.0`) | 專案 `.codex/hooks.json`、全局 `~/.codex/hooks.json`、系統級 `hooks.json` 或 `config.toml` `[hooks]`；**`plugin_hooks` 實測為 `removed`** | `SessionStart`、`SubagentStart`、`UserPromptSubmit`、`PreToolUse`、`PermissionRequest`、`PostToolUse`、`PreModelRequest`、`PostModelRequest`、`SubagentStop`、`Stop` | Shell command；JSON `stdin`/`stdout`（類 Claude Code 風格，`matcher` 對應工具名如 `Bash`） | **阻擋**：`PreToolUse` 可拒絕工具呼叫；支援子代理事件傳播。<br>**注入**：`SessionStart`／生命週期事件可回傳上下文。 | **嚴格雜湊信任閘門**：專案／本機新增或修改 hook 預設跳過，須經 `/hooks` 審核信任；可於 `config.toml` `[features] hooks = false` 關閉。`hooks` 實測為 `stable: true`。 | **L1**（官方文件＋`codex features list` 實測） |
| **OpenCode** (`1.15.5`) | **非 `hooks.json`**；須以 JS/TS 插件自動載入：專案 `.opencode/plugins/*.ts\|.js` 或於 `opencode.json` `"plugin"` 註冊 npm 套件 | 程式化鉤子（V1 `"tool.execute.before"` / V2 `ctx.tool.hook("execute.before", ...)` 等，覆蓋內建工具與 MCP 工具） | **同進程 JS/TS 函式回呼**（非 stdin/stdout Shell 子進程） | **阻擋**：於 `tool.execute.before` 內直接 `throw new Error(...)` 中止呼叫。<br>**改寫**：可直接修改 `output.args` / `event.args`。<br>**注入**：透過插件 API 與工具事件掛鉤。 | 本地 `.opencode/plugins/` 啟動即自動載入，不需額外註冊。 | **L1**（官方文件＋本機 CLI 確認版本） |
| **ZCode** | 專案 `.zcode/config.json`、全局 `~/.zcode/cli/config.json`、插件 `hooks/hooks.json` | `SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PermissionRequest`、`PostToolUse`、`PostToolUseFailure`、`Stop` | Shell/Process（`type: "command"` / `"process"`）；**snake_case JSON** `stdin`/`stdout`（`hookSpecificOutput.additionalContext`、`permissionDecision`、`decision: "block"`） | **阻擋**：`PreToolUse` `permissionDecision: "deny" \| "ask"`；`Stop` `decision: "block"`。<br>**改寫**：支援動態改寫參數。<br>**注入**：`SessionStart` 回 `additionalContext` 注入上下文。 | 工作區 hook 預設未信任，需以 `zcode hooks trust review` / `grant --hook-digest <SHA256>` 授權。 | **L2**（官方文件＋`siltloop` 現有插件基準規格） |
| **MiniMax Code** (`mcode`) | 專案／全局 `.minimax/` 設定或插件 `hooks.json`（相容 `.claude/` 風格） | `SessionStart`、`PreToolUse`、`PostToolUse`、`Stop` 等（相容 Claude Code 事件模型） | Shell command（Windows 需 `commandWindows`，逾時建議 `1–10s`，工具名小寫）；**snake_case JSON** `stdin`/`stdout`＋退出碼 | **阻擋**：`PreToolUse` 以 **exit code `2`**（`stderr` 回傳模型）或 JSON 決策阻擋。<br>**注入**：`SessionStart` `stdout` 自動注入初始上下文。 | 採確定性腳本攔截，對逾時與平台指令格式較敏感。 | **L2**（官方／公開文件） |
| **Gemini CLI** | `.gemini/settings.json` / `~/.gemini/settings.json` 內 `"hooks"` 區塊 | `SessionStart`、`BeforeTool`（對應 `PreToolUse`）、`AfterTool`（對應 `PostToolUse`）等同步生命週期事件 | 同步 Shell command（`type: "command"`）；JSON `stdin`/`stdout` | **阻擋**：`BeforeTool` 可驗證參數並攔截危險工具呼叫（如密鑰掃描、擋寫檔）。<br>**注入**：`SessionStart` 可載入記憶與啟動上下文。 | 同步中介層設計，阻塞 agent loop 直到腳本回應。 | **L2**（官方文件） |
| **WorkBuddy** | 專案 `.workbuddy/settings.json`、全局 `~/.workbuddy/settings.json`、插件 `.workbuddy-plugin/plugin.json` 關聯 `hooks.json`、或子代理 frontmatter `hooks` | `SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`Stop` | Shell command（Windows 走預設 Shell 或 Git Bash，單 hook 60s 逾時）；JSON `stdin`＋退出碼／JSON `stdout` | **阻擋**：`PreToolUse` 非零退出碼或 `deny` 阻擋工具執行。<br>**注入**：`SessionStart` 注入環境與規範上下文。 | 外部來源（如 Skill/Agent frontmatter hooks）受 `allowUntrustedFrontmatterHooks` 安全閘門限制。 | **L2**（官方文件） |
| **DeepSeek Harness** (`dsh`) | 專案 `.dsh/hooks.json`、全局 `~/.dsh/hooks.json`（透過 `@deepseek-ai/dsh-hook-protocol` 與橋接插件如 `dsh-hooks-claude-code`） | `SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`PostToolUseFailure`、`Stop`、`SessionEnd` | Shell command；相容 Claude Code / Codex 風格 JSON `stdin`/`stdout`＋退出碼（底層為 Cordis 插件事件） | **阻擋**：`PreToolUse` 回 `deny` 或非零退出碼阻斷呼叫，錯誤卡片回傳模型糾錯。<br>**注入**：`SessionStart` 注入 `additionalContext`，全事件寫入 append-only JSONL 會話日誌。 | 高度插件化，相容層透過橋接插件掛載。 | **L2**（公開文件／開源倉庫） |
| **Pi** (`pi-coding-agent`) | **非 `hooks.json`**；透過 TS/JS Extension 模組呼叫 `ExtensionAPI`（`pi.on(...)`） | `session_start`、`tool_execution_start`、`tool_call` 等程式化事件 | **同進程 TS/JS Extension API**（非 Shell 子進程） | **阻擋**：`tool_call` 回傳 `{ block: true, reason, terminate? }`。<br>**改寫**：直接原地修改 `event.input`。<br>**注入**：透過 `session_start` 初始化狀態與設定活動工具。 | 背景子進程繼承父會話已載入的 guard extensions；前景互動子代理具獨立作用域。 | **L2**（官方文件） |

---

## 3. 本機實測紀錄（Windows）

於倉外臨時隔離目錄執行實機探針驗證：
1. **OpenCode (`1.15.5`)**：建立 `.opencode/agents/probe-reviewer.md`（frontmatter 含 `mode: subagent`、`model: anthropic/claude-sonnet-4-20250514`），執行 `opencode debug agent probe-reviewer --pure`：
   - 正常發現並解析為結構化物件：`{ "name": "probe-reviewer", "mode": "subagent", "model": { "providerID": "anthropic", "modelID": "claude-sonnet-4-20250514" } }`。
2. **OpenAI Codex CLI (`0.137.0`)**：執行 `codex features list` 與 `.codex/agents/probe_reviewer.toml` 探針：
   - `hooks`：`stable` / `true`
   - `multi_agent`：`stable` / `true`
   - `plugin_hooks`：**`removed` / `false`**（確認 Codex 不支援插件內嵌 hook，必須寫入頂層 `hooks.json` 或 `config.toml`）
   - 未信任臨時目錄下的 `.codex/agents/probe_reviewer.toml` 不會自動注入 `prompt-input`，符合其專案信任與顯式 `Spawn` 模型。
3. **Google Antigravity（當前運行環境）**：
   - `hooks.json` 契約（6 事件、camelCase protojson、根目錄置放）已由內建 `agy-customizations/docs/hooks.md` 與 `siltloop` 既有 [antigravity-hook.mjs](../../src/shims/antigravity-hook.mjs) 驗證。

---

## 4. 對 `siltloop` Adapter 的降級策略與架構建議

`siltloop` 的核心價值包含三條橫切機制：**`SessionStart` 記憶／入口注入**、**`PreToolUse` 安全守衛阻擋**、**`Stop` 沉澱提醒**，外加 **4 個標準 Subagent**（`implementer`、`researcher`、`spec-reviewer`、`standards-reviewer`）。基於上述 9 家差異，建議採 **三層協議家族＋分級降級策略**：

### 4.1 Hook 協議家族與 Shim 轉譯策略

| 協議家族 | 適用 Harness | 轉譯／適配策略 | 關鍵注意事項 |
|---|---|---|---|
| **家族 A：Shell + snake_case JSON**（原生基準） | `zcode`、`minimax`、`workbuddy`、`deepseek`、`codex` | 直接復用 `siltloop` 既有 `hooks/*.mjs` 核心腳本；各 adapter 僅轉譯外層設定檔結構（`hooks.json` / `settings.json`）、事件名與 `matcher`（如工具名大小寫、`commandWindows`）。 | **Codex** 因 `plugin_hooks` 已移除，adapter 必須將 hook 合併寫入 `.codex/hooks.json` 或 `~/.codex/hooks.json`（並於 `install` 提示執行 `/hooks` 信任）；**ZCode** 同理需提示 `zcode hooks trust grant`。 |
| **家族 B：Shell + 異構 JSON／事件名** | `antigravity`、`gemini-cli` | 透過薄轉譯 Shim（如既有的 [antigravity-hook.mjs](../../src/shims/antigravity-hook.mjs)）做 `stdin`/`stdout` 雙向轉譯：`antigravity` 轉 camelCase protojson＋`injectSteps`；`gemini-cli` 映射 `BeforeTool`↔`PreToolUse`、`AfterTool`↔`PostToolUse` 並寫入 `.gemini/settings.json`。 | `antigravity` 插件必放根目錄 `hooks.json`（非 `hooks/hooks.json`）；失敗路徑維持 fail-open 並將摘要寫入 `stderr`。 |
| **家族 C：同進程 JS/TS 插件 API** | `opencode`、`pi` | 由 adapter 產生極薄的 JS 橋接插件（例如 `.opencode/plugins/siltloop-guard.js` 或 Pi Extension），在 `tool.execute.before` / `tool_call` 中同步調用 `siltloop` 共用純邏輯模組（如 `guard.mjs`），依結果 `throw new Error(...)`（OpenCode）或回傳 `{ block: true, reason }`（Pi）。 | **避免在同進程鉤子裡再 spawn Node 子進程**，直接 `import` 純 ESM 判斷模組可將延遲壓到毫秒級且無跨平台 Shell 轉義問題。 |

### 4.2 Subagent 轉譯與降級矩陣

| 目標形態 | 適用 Harness | 轉換策略 |
|---|---|---|
| **Markdown + Frontmatter（原生對齊）** | `zcode`、`antigravity`、`minimax`、`gemini-cli`、`workbuddy`、`opencode` | 以 `siltloop` 的 `subagents/*.md` 為單一真源，按宿主差異調整 frontmatter（例如 OpenCode 必加 `mode: subagent`；ZCode 同步時保留本機 `model`/`thoughtLevel`；WorkBuddy 不內聯未信任 frontmatter hooks）。 |
| **TOML 轉譯** | `codex` | Adapter 將 `subagents/*.md` 的 frontmatter＋正文確定性渲染為 `.codex/agents/<name>.toml`（`name`、`description`、`sandbox_mode`、`developer_instructions`），不手寫維護兩份定義。 |
| **降級為 Skill / 規則說明** | `pi`（無內建靜態代理目錄）、`deepseek`（視後端而定） | 若宿主未安裝 `pi-subagents` 等擴充，將子代理角色規範降級為 `.agents/skills/` 內的審查／實作工作流技能，並在 `siltloop list`／`doctor` 的 `degraded[]` 明確標示。 |

### 4.3 能力缺口時的明確降級規則（Degradation Contract）

1. **缺 `Stop` 事件**（如 OpenCode、Gemini CLI 早期配置）：`skill-forge` 的回合末沉澱提醒改降級為 `AGENTS.md` 規則＋可手動觸發的沉澱技能，於 `degraded[]` 記錄 `"hooks:Stop -> skill/rule"`。
2. **缺專案級自動信任**（Codex `/hooks`、ZCode `hooks trust grant`、Pi project trust、WorkBuddy `allowUntrustedFrontmatterHooks`）：`siltloop install` 絕不試圖繞過宿主信任機制，而是於安裝完成後印出對應宿主的授權指令，並由 `doctor` 檢查是否仍待信任。
3. **擴充 `adapter.capabilities`（接續 [adapter-skills-spec.md](../spec/adapter-skills-spec.md)）**：建議於 M2/M3 實作多 harness hook／subagent 時，補入 `hookConfigLocation`（`"plugin_root" | "settings_json" | "hooks_json" | "js_plugin"`）、`hookTrustGate`（`boolean`）、`subagentFormat`（`"markdown" | "toml" | "extension" | "none"`）三欄，讓 `planner` 與 `doctor` 維持單一宣告真源。
