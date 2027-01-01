# Pi 與 DeepSeek Harness 契約實測報告（L1）

- **實測日期**：2027-01-01
- **實測環境**：Windows（本機已安裝 CLI 與運行時）
  - **Pi**：`@earendil-works/pi-coding-agent` `1.12.0`（`C:\Users\Ben\.pi\agent\bin\pi.ps1`）
  - **DeepSeek Harness (`dsh`)**：`0.4.0-rc.2`（`D:\IDE\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd`）
- **對照基準**：[subagent-hook-support.md](subagent-hook-support.md)（L2 文件查證）與 [project-agents-skills-support.md](project-agents-skills-support.md)（L2 文件查證）。
- **驗證方式**：於倉外臨時隔離 Git 倉庫建立探針（實體目錄 `probe-direct`、Windows NTFS Directory Junction `probe-junction`、二層巢狀 `nested/probe-nested`、同名衝突 `probe-conflict`、子目錄 `packages/sub/.agents/skills/probe-subdir`、專案擴充 `.pi/extensions/probe-hook.ts`），分別以 **Pi `pi --mode rpc --no-session --offline`** 與 **DeepSeek Harness 內建 `SkillRegistry` + `FileSystemSkillProvider`** 實跑驗證，並交叉查證兩者已安裝套件原始碼。

---

## 1. 總覽對照：L2 文件假設 vs L1 本機實測

| 維度 | Pi `1.12.0`（L1 實測） | DeepSeek Harness `0.4.0-rc.2`（L1 實測） | 相較 L2 基線的關鍵修正 |
|---|---|---|---|
| **專案 `.agents/skills` 載入** | **支援**，自 `cwd` 向上走到 `.git` 根；**受 Project Trust 閘門保護** | **支援**，僅掃 `.git` 根（不掃中間子目錄）；**無 Project Trust 閘門** | 補齊子目錄行為差異與 Trust 實測 |
| **同層優先級（原生 vs `.agents/skills`）** | **原生優先**（`.pi/skills` 勝 `.agents/skills`） | **原生優先**（`.dsh/skills` Rank 100 勝 `.agents/skills` Rank 200） | 確認 Pi 同為 `native_first`（L2 未明列） |
| **掃描深度** | **遞迴**（二層 `nested/probe-nested/SKILL.md` 可載入） | **嚴格單層 `depth: 1`**（二層被忽略） | L1 實證 DSH 單層約束、Pi 遞迴 |
| **Windows NTFS Directory Junction** | **通過**（`probe-junction` 正常發現） | **通過**（`path` 經 `realpath` 解析，`resourceBase.path` 保留 junction 路徑） | 兩者由 L2 推測升級為 L1 通過 |
| **Hook 機制** | 同進程 TS/JS Extension（`jiti` 免編譯），含 `session_start`、`tool_call`、`tool_result`、**`agent_before_settle`**（可續行） | **無 `.dsh/hooks.json`、無 `dsh-hook-protocol`**；僅有同進程 Cordis 插件事件（`tools/pre-execute`、`tools/post-execute`、`checkGuards`） | **重大修正**：DSH `0.4.0-rc.2` 非家族 A（Shell+`hooks.json`），實為家族 C（Cordis 插件）；Pi 補齊 `Stop` 等價事件 `agent_before_settle` |
| **Subagent 定義與載入** | **核心無內建 `.pi/agents/*.md`**；僅官方範例擴充 `examples/extensions/subagent/`（預設只讀 `~/.pi/agent/agents/*.md`） | **內建同進程 `subagent` / `subagent_fork` 工具**（`spawn`/`fork` provider）與 Cordis YAML Preset；**無靜態 `.dsh/agents/*.md` 掃描器** | 確認兩者皆無開箱即用的專案級靜態 Markdown 子代理目錄 |

---

## 2. 專案 `.agents/skills` 載入實測

### 2.1 探針設計（倉外臨時 Git 倉庫 `<tmp>/proj`）

- `<tmp>/proj/.agents/skills/probe-direct/SKILL.md`（單層實體目錄）
- `<tmp>/proj/.agents/skills/probe-junction` → Windows NTFS Directory Junction 指向 `<tmp>/ext-skill`（內含實體 `SKILL.md`）
- `<tmp>/proj/.agents/skills/nested/probe-nested/SKILL.md`（二層巢狀目錄）
- `<tmp>/proj/.agents/skills/probe-conflict/SKILL.md`（`description: FROM_AGENTS_DIR`）
- `<tmp>/proj/.pi/skills/probe-conflict/SKILL.md`（`description: FROM_PI_DIR`）
- `<tmp>/proj/.dsh/skills/probe-conflict/SKILL.md`（`description: FROM_DSH_DIR`）
- `<tmp>/proj/packages/sub/.agents/skills/probe-subdir/SKILL.md`（中間子目錄技能）

### 2.2 Pi `1.12.0` 實測結果

以 `pi --mode rpc --no-session --offline` 送入 `{"id":"1","type":"get_commands"}` 觀察載入清單，並對照 `dist/core/package-manager.js` 與 `dist/core/skills.js`：

1. **未授權（不帶 `--approve`，且無 `~/.pi/agent/trust.json` 記錄）**：
   - `.agents/skills/*`、`.pi/skills/*`、`.pi/extensions/probe-hook.ts` **全數跳過**（僅載入內建擴充 `llama`/`mcp` 與全局 `~/.agents/skills`）。
   - 符合 `docs/security.md`：在 `-p` / `--mode json` / `--mode rpc` 非互動模式下，`defaultProjectTrust` 預設 `"ask"` 會跳過所有受保護專案資源。
2. **已授權（`--approve`），工作目錄為倉根 `<tmp>/proj`**：
   - `skill:probe-direct`：**載入**
   - `skill:probe-junction`：**載入**（NTFS Directory Junction 相容）
   - `skill:probe-nested`：**載入**（`skills.js` 遞迴掃描子目錄直到遇見 `SKILL.md`）
   - `skill:probe-conflict`：**`FROM_PI_DIR` 勝出**（`package-manager.js` 依序載入：專案 `.pi/skills` → 專案 `.agents/skills` → 全局 `~/.pi/agent/skills` → 全局 `~/.agents/skills`，`skills.js` 採先到先贏＋記錄 `collision` 診斷）
   - `probe-hook-cmd`（來自 `.pi/extensions/probe-hook.ts`）：**載入**
3. **已授權（`--approve`），工作目錄為子目錄 `<tmp>/proj/packages/sub`**：
   - `.agents/skills/*`（倉根）：**載入**（`collectAncestorAgentsSkillDirs()` 自 `cwd` 向上走到 `.git` 根）
   - `.pi/skills/*` 與 `.pi/extensions/*`（倉根）：**未載入**（`.pi/` 僅檢查當前 `cwd/.pi/`，不向上遍歷），因此 `skill:probe-conflict` 改由倉根 `.agents/skills` 的 **`FROM_AGENTS_DIR` 勝出**。
4. **未授權但顯式傳入 `-e <proj>/.pi/extensions/probe-hook.ts`**：
   - 顯式 `-e` **繞過 Project Trust** 載入該擴充，但專案 `.agents/skills` 仍維持跳過。

### 2.3 DeepSeek Harness `0.4.0-rc.2` 實測結果

以 `ELECTRON_RUN_AS_NODE=1` 載入 `app.asar` 內真實的 `@deepseek-ai/dsh-skill` 與 `@deepseek-ai/dsh-skill-filesystem`，對 `<tmp>/proj` 與 `<tmp>/proj/packages/sub` 呼叫 `ctx.skills.snapshot({ cwd })`：

1. **倉根 `<tmp>/proj`**：
   - `probe-conflict`：**載入，`FROM_DSH_DIR` 勝出**（`source: "project-dsh"`，Rank `100` > `project-agents` Rank `200`）
   - `probe-direct`：**載入**（`source: "project-agents"`）
   - `probe-junction`：**載入**（`source: "project-agents"`；`path` 經 `realpath` 解析為 `<tmp>/ext-skill/SKILL.md`，`resourceBase.path` 保留 `<tmp>/proj/.agents/skills/probe-junction`）
   - `probe-nested`：**未載入**（`dsh-skill-filesystem` 僅掃單層 `depth: 1`，只認 `<root>/<dir>/SKILL.md` 或 `<root>/<file>.md`）
2. **子目錄 `<tmp>/proj/packages/sub`**：
   - 結果與倉根完全相同：回溯至 `.git` 根後**僅掃描 `<gitRoot>/.dsh/skills` 與 `<gitRoot>/.agents/skills`**；中間子目錄的 `packages/sub/.agents/skills/probe-subdir` **未載入**。
3. **完整 Rank 序（實碼確認）**：
   - `project-dsh` (`100`) > `project-agents` (`200`) > runtime (`250`) > `custom` (`300`) > `user-dsh` (`400`) > `user-agents` (`500`) > `bundled` (`600`)。

---

## 3. Hook 機制實測與契約對照

### 3.1 Pi `1.12.0`：同進程 Extension API（家族 C）

- **落點與熱載入**：`~/.pi/agent/extensions/`（全局）或 `.pi/extensions/`（專案級，受 Project Trust 保護），支援單檔 `*.ts|*.js`、子目錄 `*/index.ts|js` 或含 `pi.extensions` 的 `package.json`；由 `jiti` 直接載入 TypeScript，無需預先編譯。
- **與 `siltloop` 三條橫切 Hook 的實測對應**：

| `siltloop` Hook | Pi `1.12.0` 等價事件 | 能力與契約細節 |
|---|---|---|
| `SessionStart` | `session_start` / `before_agent_start` | `session_start` 帶 `reason: "startup" \| "reload" \| "new" \| "resume" \| "fork"`；`before_agent_start` 可就地修改 `systemPromptOptions` 注入上下文。 |
| `PreToolUse` | `tool_call` | 執行前觸發；`event.input` 可原地改寫；回傳 `{ block: true, reason?, terminate? }` 阻擋工具呼叫（內建工具名為小寫 `bash`、`powershell`、`read`、`write`、`edit` 等）。 |
| `PostToolUse` | `tool_result` / `tool_execution_end` | `tool_result` 可鏈式改寫回傳內容；`tool_execution_end` 涵蓋所有終止態（含被擋與錯誤）。 |
| `Stop` | **`agent_before_settle`**（與 `turn_end`） | **L1 補齊**：Pi 在確認無後續工作、進入 `agent_settled` 前會觸發 `agent_before_settle`，處理器可回傳 `{ entries, continue: true }` 注入 `custom_message` 並要求續行（等價於 `Stop` 攔停提醒）。 |

- **注意事項**：專案級 `.pi/extensions/` 僅看當前 `cwd/.pi/extensions`（不在子目錄向上繼承），且未 trust 時會靜默跳過；因此跨專案通用守衛（如 `siltloop`）安裝於 `~/.pi/agent/extensions/`（user scope）比 `.pi/extensions/` 更穩健。

### 3.2 DeepSeek Harness `0.4.0-rc.2`：Cordis 插件管線（重大 L1 修正）

- **推翻 L2 假設**：[subagent-hook-support.md](subagent-hook-support.md)（L2）原記錄 DSH 透過 `.dsh/hooks.json`、`@deepseek-ai/dsh-hook-protocol` 與 `dsh-hooks-claude-code` 支援 Shell+JSON Hook（歸類為家族 A）。
- **L1 實測結果**：
  - 掃描 `app.asar` 內全部 394 個 `@deepseek-ai/*` 套件與 `dsh --profile headless --dump-default-config` 輸出：**不存在任何 `dsh-hook-protocol`、`dsh-hooks-claude-code` 套件，亦無任何程式碼讀取 `.dsh/hooks.json` 或 `~/.dsh/hooks.json`**。
  - 實際攔截面位於同進程 **Cordis 插件管線**（透過 `dsh plugin --profile <name> add <pkg>`、`cordis.patch.yml` 或 `--patch` 掛載）：
    - `@deepseek-ai/dsh-tools` 的 `ToolExecutionPipeline` 透過 Cordis waterfall 派發 **`tools/pre-execute`**（決策 `{ kind: "allow" | "ask" | "cancel" | ... }`，接著跑 `tools.checkGuards(exec)`）與 **`tools/post-execute`**（決策 `{ kind: "accept" | "block", content?, value?, additionalContexts? }`）。
    - `@deepseek-ai/dsh-cordis-host-runner` 暴露 `ModEvents` 型別介面（`session.start`、`session.end`、`prompt.submit`、`turn.start`、`turn.complete`、`tool.call`、`command.run`、`ui.render`），屬於 Cordis 擴充作者 API，非靜態 JSON 檔。
    - 另注意 `dsh --profile desktop` 由 Electron 應用獨佔管理（CLI 直接啟動會拒絕：`profile "desktop" is managed exclusively by the Electron application`）。
- **對 `siltloop` 的結論**：在 `dsh 0.4.0-rc.2` 下，**不應將 DSH 歸入家族 A（寫入 `.dsh/hooks.json` 會完全無效）**；應歸入 **家族 C（同進程 JS 插件）** 或在尚未提供 Cordis 插件包前走明確降級路徑。

---

## 4. Subagent 機制與降級路徑實測

### 4.1 Pi `1.12.0`

- **實測現況**：
  - 核心 `package-manager.js` 僅自動探索 `extensions`、`skills`、`prompts`、`themes` 四類資源，**無內建 `agents` 目錄掃描**。
  - 官方於 `examples/extensions/subagent/` 提供參考擴充：讀取 `~/.pi/agent/agents/*.md`（預設 `agentScope: "user"`）與可選的 `.pi/agents/*.md`（需顯式 `agentScope: "project" | "both"` 且受 Project Trust／互動確認約束），每個子代理以子進程 `pi --mode json -p --no-session` 衍生。
- **`siltloop` 降級路徑**：
  1. **預設（未偵測到 subagent 擴充）**：將 `siltloop` 4 個子代理降級為 `.agents/skills/` 內的角色工作流技能，並在 `degraded[]` 記錄 `"subagents -> skills (pi has no built-in agents dir)"`。
  2. **進階（未來可選）**：若 `siltloop` 的 Pi adapter 隨附或偵測到 `subagent` 擴充，則可將 `subagents/*.md` 輸出至 `~/.pi/agent/agents/*.md`（frontmatter：`name`、`description`、`tools`、`model`）。

### 4.2 DeepSeek Harness `0.4.0-rc.2`

- **實測現況**：
  - 內建完整的同進程子代理服務與工具：`@deepseek-ai/dsh-subagent`、`@deepseek-ai/dsh-subagent-spawn-in-process`（`subagent` 工具）、`@deepseek-ai/dsh-subagent-fork-in-process`（`subagent_fork` 工具）、`@deepseek-ai/dsh-tool-subagent-control`、`@deepseek-ai/dsh-agent-team`。
  - 模型與權限路由受 Host 設定（`subagentModelSelection`、`agentPreset` allowlist）與 Cordis YAML 的 `@deepseek-ai/dsh-agent-preset` 管控。
  - 掃描全部 394 個 `@deepseek-ai/*` 套件確認：**不存在 `.dsh/agents/*.md` 或 `.agents/agents/*.md` 靜態 Markdown 子代理掃描器**（僅 `dsh-agent-instructions` 讀取 `~/.dsh/AGENTS.md`、`~/.agents/AGENTS.md` 與工作區 `AGENTS.md`/`CLAUDE.md`）。
- **`siltloop` 降級路徑**：
  1. **角色定義降級為 Skill**：將 `siltloop` 4 個子代理角色規範落點於 `<projectRoot>/.agents/skills/`（嚴格單層扁平結構），由主代理在呼叫內建 `subagent` / `subagent_fork` 時讀取對應技能作為委派指示。
  2. **`degraded[]` 宣告**：於 `siltloop list`／`doctor` 明確標示 `"subagents -> skills (dsh uses in-process subagent/preset, no static .dsh/agents/*.md)"`；且在未實作 Cordis 插件前同步標示 `"hooks -> rules/skills (dsh 0.4.0-rc.2 has no .dsh/hooks.json loader)"`。

---

## 5. 對 `siltloop` Adapter 規格的落地建議

| 能力欄位 | `pi`（建議值） | `deepseek` / `dsh`（建議值） |
|---|---|---|
| `projectSkillsDir` | `".agents/skills"`（需提醒 `/trust` 或 `--approve`） | `".agents/skills"`（限倉根、單層 `maxSkillDepth: 1`） |
| `userSkillsDir` | `"~/.agents/skills"`（或 `"~/.pi/agent/skills"`） | `"~/.agents/skills"`（或 `"~/.dsh/skills"`） |
| `nativeVsAgentsPrecedence` | `"native_first"`（`.pi/skills` > `.agents/skills`） | `"native_first"`（`.dsh/skills` > `.agents/skills`） |
| `supportsJunction` | `true`（L1 實測通過） | `true`（L1 實測通過） |
| `hookConfigLocation` | `"js_plugin"`（`.pi/extensions/` 或 `~/.pi/agent/extensions/`） | `"cordis_plugin"`（尚未提供插件前降級為 `"none"`） |
| `hookTrustGate` | `true`（專案級資源須 trust；user 級免 trust） | `false`（技能免 trust；Cordis 插件由 profile 管理） |
| `subagentFormat` | `"extension"`（無擴充時降級 `"none"` → skills） | `"none"`（無靜態 Markdown 檔，降級為 skills 搭配內建 `subagent` 工具） |

- **後續更新備忘**：[subagent-hook-support.md](subagent-hook-support.md) 中 Pi 與 DeepSeek Harness 兩列現已有 L1 實證依據（特別是更正 DSH 的 Hook 家族歸類與補齊 Pi 的 `agent_before_settle`），後續規劃 M2/M3 adapter 實作時應以本實測報告為準。
