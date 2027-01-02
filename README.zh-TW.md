<p align="center">
  <img src="docs/assets/banner.jpg" alt="siltloop — 跨 IDE 代理記憶、技能沉澱與護欄安裝器" width="100%" />
</p>

<p align="center">
  <a href="README.md">English</a> | <strong>繁體中文</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg" alt="Node.js >= 22" />
  <img src="https://img.shields.io/badge/dependencies-0-orange.svg" alt="零執行期相依" />
</p>

# siltloop

**跨 IDE 的 AI 代理記憶、技能沉澱與護欄安裝器。**

*Silt*（沖積沉澱）將零散經驗沉澱為肥沃土層；*Loop*（閉環）持續驗證、評分並淘汰過時條目。`siltloop` 把開發會話中踩坑換來的經驗，沉澱為**可攜、隨 Git 版控的專案記憶**、**經閘門驗證的可重用技能**、**確定性工具護欄**與**最小權限子代理**，並透過**零執行期相依**（純 Node.js ≥ 22 ESM）的 CLI 統一分發至多種 AI IDE 與 CLI 宿主。

---

## 目錄

- [解決什麼問題](#解決什麼問題)
- [運作流程](#運作流程)
- [能力清單與每項閉環說明](#能力清單與每項閉環說明)
- [安裝方式與常用指令](#安裝方式與常用指令)
- [支援 Harness 對照表](#支援-harness-對照表)
- [從舊版 `zcode-plugin` 遷移](#從舊版-zcode-plugin-遷移)
- [開發與驗證](#開發與驗證)
- [授權條款](#授權條款)

---

## 解決什麼問題

AI 程式開發代理在跨會話協作時普遍面臨失憶問題，而粗糙的自動化方案往往製造更多噪音：

| 痛點 | 常見失敗模式 | `siltloop` 的解法 |
|---|---|---|
| **跨會話失憶** | 每個新會話都重踩同樣的環境怪癖、隱藏坑與專案約定。 | 以純文字、隨 Git 同步的專案記憶（`.agents/memory/MEMORY.md`），於 `SessionStart` 確定性注入。 |
| **自動抓取噪音爆炸** | 每輪自動截取回覆當記憶候選，實測逾九成是殘缺彙報、信噪比僅約 1%。 | 外部訊號（`test_red_to_green`、`review_finding`、`user_correction`）**只產草稿**，經人工 `--dry-run` 確認的結構化 **Delta**（`ADD` / `EDIT` / `SUPERSEDE` / `ARCHIVE`）才入庫。 |
| **未驗證與殭屍知識** | 過時規則與斷裂路徑長期佔用上下文，靜默誤導後續會話。 | **Verify 閘**（`file_exists` / `commit` / `command`）入庫前重驗證據；獨立的 **Utility Ledger**（`upvotes - 2 * downvotes`）動態排序、降權並列出退役候選。 |
| **純提示詞管不住工具呼叫** | `AGENTS.md` 僅是靜態文字；工作區 hook 往往卡在逐倉信任閘，且開場看不到待辦帳本。 | 使用者級 `project-guardrails` 讀取專案宣告（`.agents/guardrails.json`），提供 `PreToolUse` `deny`/`ask` 攔截與零設定開場帳本／體量索引。 |
| **技能膨脹與預算崩塌** | 技能無限增生撐爆宿主 metadata 預算，導致自動觸發率驟降。 | `skill-forge` 以 5 道入庫閘門把關（`--lint` 規格檢查、`--cost` 預算守衛、可執行驗證契約、單層落點、去重與遮蔽檢測）。 |
| **多 IDE 碎片化** | 團隊同時使用 Antigravity、ZCode、MiniMax、Pi、DeepSeek、Codex、OpenCode、Gemini CLI 與 WorkBuddy。 | 單一跨宿主 CLI（`siltloop`）統一處理安裝、差異比對、更新與健康診斷（`doctor`），並對共享 `.agents/skills/` 做引用計數。 |

---

## 運作流程

```mermaid
flowchart LR
  subgraph S1["1. 會話啟動（SessionStart）"]
    A1["memory-loop<br/>依效用與相關性注入 MEMORY.md"]
    A2["project-guardrails<br/>專案約定 + 活帳本索引 + 體量狀態"]
    A3["skill-forge<br/>還原技能沉澱鐵律"]
  end

  subgraph S2["2. 執行階段"]
    B1["PreToolUse 護欄<br/>逐欄位正則 deny / ask"]
    B2["PostToolUse 訊號捕獲<br/>test_red_to_green · review_finding"]
    B3["子代理與交叉審查<br/>雙軸平行獨立驗證"]
  end

  subgraph S3["3. 會話收尾（Stop）"]
    C1["Stop 結算提示<br/>只產草稿（每會話 ≤ 1 次）"]
    C2["/memory-add 與 /skill-forge<br/>寫入 inbox/*.json 與技能草稿"]
  end

  subgraph S4["4. 驗證、蒸餾與演化"]
    D1["Verify 閘與矛盾偵測<br/>file_exists · commit · command"]
    D2["結構化 Delta（--dry-run）<br/>ADD · EDIT · SUPERSEDE · ARCHIVE"]
    D3["Utility Ledger 與 SNR 指標<br/>HIT / UPVOTE / DOWNVOTE · 退役建議"]
  end

  S1 --> S2 --> S3 --> S4 --> S1
```

1. **會話啟動（SessionStart）**：掛鉤確定性注入排序後的 `MEMORY.md`（依 `[pin]`、`git status` 路徑親和、類型、時效與 Utility Ledger 分數加權）、零設定待辦帳本與文件體量摘要，以及技能沉澱鐵律。
2. **執行階段**：`PreToolUse` 依專案規則執行 `deny`/`ask` 攔截（設定檔損毀一律 fail-open）；`PostToolUse` 被動觀察客觀外部訊號（如測試指令紅轉綠、審查退回修復）並寫入隔離的會話暫存區。
3. **會話收尾（Stop 結算）**：`skill-forge` 結算本輪捕獲的高信噪比訊號，每會話至多提醒一次草稿沉澱（永不靜默改寫 `MEMORY.md` 或新建 `SKILL.md`）；值得長期保留的事實透過 `/memory-add` 附帶 `--signal` 與 `--verify` 寫入 `inbox/<hash>.json`。
4. **驗證、蒸餾與演化**：蒸餾前由 **Verify 閘** 重驗證據並偵測矛盾；`/memory-loop --dry-run` 預演結構化 **Delta** 變更（`ADD` / `EDIT` / `SUPERSEDE` / `ARCHIVE`），未點名條目逐字原樣保留；Utility Ledger（`upvotes - 2 * downvotes`）與 `audit --metrics` 持續量測信噪比（SNR）並標出低效用、斷徑或 90 天零命中的退役候選。
5. **跨 IDE 同步**：`siltloop` CLI 將插件、技能與子代理渲染並同步至各宿主，以單一鎖檔追蹤狀態並透過 `siltloop doctor` 偵測漂移。

---

## 能力清單與每項閉環說明

`siltloop` 的每項能力皆設計為端到端**閉環**，而非單向堆砌提示詞或腳本。

### 1. `memory-loop` — 隨 Git 同步的可攜專案記憶

專門承接不屬於 `AGENTS.md` 或正式文件的長期事實（環境怪癖、含根因的坑、外部系統實測行為、使用者偏好），集中存於 `<repo>/.agents/memory/`。詳見 [plugins/memory-loop/README.md](plugins/memory-loop/README.md)。

- **閉環說明**：
  `寫入候選`（`/memory-add` 一條事實一個檔 `inbox/<hash>.json`，附 `signal` 與 `verify`，多機合併零衝突）
  → `驗證與矛盾檢查`（重驗 `file_exists` / `commit` / `command`，阻擋未確認的 `UNVERIFIED` 或矛盾條目直併）
  → `結構化 Delta 蒸餾`（`/memory-loop --dry-run` 預演 `ADD` / `EDIT` / `SUPERSEDE` / `ARCHIVE`；原子備份寫入 `MEMORY.md`，大專題下沉 `topics/`，軟刪留存 `archive/YYYY-MM.md`）
  → `加權召回`（`SessionStart` 於字元預算內依 `[pin]` > 工作樹路徑親和 > 類型 > 時效 + Utility Ledger 分數排序注入）
  → `回饋與退役`（`.utility.json` 記錄 `HIT` / `UPVOTE` / `DOWNVOTE`；`audit --metrics` 輸出 SNR、驗證入庫率、重複踩坑率、30 天命中率、壓縮比與退役清單；`/memory-loop view` 產生離線單檔 HTML 檢視器）。

### 2. `skill-forge` — 技能沉澱 v2 與預算守衛

將多步排錯與可重複工作流沉澱為專案級技能（`.agents/skills/<name>/SKILL.md`），同時守住宿主 metadata 清單預算。完整規格見 [docs/spec/skill-forge-v2-spec.md](docs/spec/skill-forge-v2-spec.md) 與 [plugins/skill-forge/README.md](plugins/skill-forge/README.md)。

- **閉環說明**：
  `外部訊號捕獲`（`PostToolUse` 觀察 `test_red_to_green`、`review_finding`、`user_correction`，寫入隔離會話暫存，全鏈路 fail-open）
  → `Stop 結算`（每會話至多 1 次草稿提示，具重入保護與 home 目錄防護，絕不靜默落盤）
  → `5 道入庫驗證閘`（單層 `.agents/skills/<name>/SKILL.md` 且未被 gitignore、附可執行驗證指令或顯式 `manual-verify`、`skill-budget.mjs --lint` 零 `[DROP]`、`--cost` 預算守衛、去重與同名遮蔽檢查）
  → `用中即修`（沉澱鐵律：本輪用過的技能收尾回讀，讀到過時命令或失效路徑當場修正）
  → `體檢與剪枝`（`/skill-audit --metrics` 整合清單用量、合規率、30 天命中率與負分降權建議）。

### 3. `project-guardrails` — 零設定開場索引與工具護欄

免去逐倉庫核准工作區 hook 的門檻，讓專案自己宣告行為約定、開場帳本視線與 `PreToolUse` 安全規則。詳見 [plugins/project-guardrails/README.md](plugins/project-guardrails/README.md)。

- **閉環說明**：
  `宣告規則`（`.agents/guardrails.json` + `doc-budget.json`，或當 `.agents/HANDOFF.md` 存在時零設定自動啟用開場索引）
  → `開場可見性`（`SessionStart` 注入 `context[]`、唯讀 `🔴/🟡/⏳` 待辦帳本索引含行號指標，以及文件體量超限預警）
  → `工具呼叫攔截`（`PreToolUse` 逐欄位正則比對 `deny` / `ask`；設定損毀時自動 fail-open 不卡死會話）
  → `自檢與本機遙測`（`/guardrails check` 校驗 JSON 與正則；純本機 JSONL 遙測記錄 `pass` / `context` / `deny` / `ask` / `fail_open`，無任何外部上報）。

### 4. `doc-protocol` — 單一真值文件路由與體量協議

根治跨會話文件膨脹、過期數字到處抄、待辦帳本被日誌活埋等結構性問題。完整協議見 [skills/doc-protocol/SKILL.md](skills/doc-protocol/SKILL.md)。

- **閉環說明**：
  `熱／溫／冷三層分級與事實路由`（每類事實僅一個權威載體，他處只留指標不抄數字）
  → `未完成投影活帳本`（釘在交接文件頂部；完成項即時投影進冷層歸檔並自活表移除，零 `~~` 死行）
  → `開場體量預警`（由 `project-guardrails` 共用同一份 `doc-budget.json` 於會話開頭呈現）
  → `收尾機械閘門`（`check-doc-budget.py --root .` 於行數、位元組、死行或補記越線時回傳非 0）。

### 5. `cross-review` 與 `subagents/` — 實證交叉審查與分職子代理

提供獨立實證審查協議（[skills/cross-review/SKILL.md](skills/cross-review/SKILL.md)）與 4 個最小權限子代理定義（[subagents/README.md](subagents/README.md)）：`spec-reviewer`、`standards-reviewer`、`researcher`、`implementer`。

- **閉環說明**：
  `雙軸平行排查`（`spec-reviewer` 核對規格與範圍、`standards-reviewer` 核對倉庫規範與壞味道，皆為唯讀白名單工具）
  → `實證主審裁決`（`cross-review` 獨立重跑測試、直測產物、執行觸發鏈與共享狀態連動檢查，產出阻擋／應修／建議分級與併入結論）
  → `分工執行`（`implementer` 於獨立 worktree 實作；`researcher` 查核一手來源並附引用）
  → `審查回饋回流`（審查發現與修復作為 `review_finding` 訊號回流至 `skill-forge` / `memory-loop`，避免同類錯誤再犯）。

### 6. `siltloop` CLI — 跨宿主安裝、比對與診斷器

以單一引用計數鎖檔（`.agents/.siltloop-lock.json`）統一管理多 IDE／CLI 的安裝、升級、漂移診斷與乾淨回滾。

- **閉環說明**：
  `偵測與規劃`（`siltloop list` 探測宿主安裝態、運行程序與能力矩陣；`--dry-run` 預演全部動作）
  → `安裝與同步`（`siltloop install` / `update` 渲染各宿主專屬 shim／橋接檔，保留本機子代理覆寫，對共享 `.agents/skills/` 做引用計數）
  → `漂移與契約診斷`（`siltloop diff` / `doctor` 核對雜湊、junction／連結狀態、舊版鎖檔與宿主契約）
  → `乾淨卸載`（`siltloop uninstall` 僅移除無其他宿主引用的目標）。

---

## 安裝方式與常用指令

### 前置需求

- **Node.js ≥ 22**（零執行期相依）
- 目標宿主 IDE／CLI 已在本機安裝並完成初始化（可先用 `siltloop list` 確認 `installed: true`）

### 安裝 CLI

```bash
git clone https://github.com/benntqoo/siltloop.git
cd siltloop
npm link
```

也可不執行 `npm link`，直接以 Node 呼叫：

```bash
node bin/siltloop.mjs list
```

### 常用指令

```bash
# 1. 檢視偵測到的宿主、分級、能力與可用組件
siltloop list

# 2. 先 dry-run 預演安裝動作，確認無誤再寫入
siltloop install --harness antigravity --dry-run

# 3. 安裝完整套件至指定宿主（預設 --scope user）
siltloop install --harness antigravity

# 4. 安裝至專案層級（例如 Codex / OpenCode / Gemini CLI 共享 .agents/skills/）
siltloop install --harness codex,opencode --scope project

# 5. 僅安裝指定組件，或強制使用 copy 模式取代 junction
siltloop install --harness antigravity --only memory-loop,cross-review
siltloop install --harness codex --scope project --mode copy

# 6. 檢查來源／安裝漂移、更新、健康診斷或乾淨卸載
siltloop diff --harness antigravity
siltloop update --harness antigravity
siltloop doctor --harness antigravity
siltloop uninstall --harness antigravity
```

<details>
<summary>CLI 參數一覽</summary>

| 參數 | 選項／預設值 | 說明 |
|---|---|---|
| `--harness <ids>` | 預設 `antigravity`（支援逗號分隔或 `all`） | 指定目標宿主 adapter |
| `--scope <scope>` | `user`（預設）\| `project` | 安裝於使用者層級或當前專案根目錄 |
| `--mode <mode>` | `auto`（預設）\| `copy` \| `junction` | 技能連結模式（`auto` 依各宿主預設） |
| `--only <names>` | 逗號分隔組件名 | 僅處理指定的插件、技能或子代理 |
| `--exclude <names>` | 逗號分隔組件名 | 排除指定組件 |
| `--root <path>` | 預設當前工作目錄 | 指定專案根目錄 |
| `--dry-run` | 布林旗標 | 僅預演不寫檔 |
| `--force` | 布林旗標 | 在支援情境下覆寫衝突檢查 |
| `--json` | 布林旗標 | 輸出機器可讀 JSON |

</details>

---

## 支援 Harness 對照表

執行 `siltloop list --json` 可即時查看本機各宿主的實測能力矩陣；技能適配規範詳見 [docs/spec/adapter-skills-spec.md](docs/spec/adapter-skills-spec.md)。

| Harness | 分級 | 插件與 Hooks | 技能（Skills） | 子代理（Subagents） | 預設技能模式與路徑 | 備註 |
|---|---|---|---|---|---|---|
| **`antigravity`** | Tier 1 | 完整（`memory-loop`、`project-guardrails`、`skill-forge`，經 `protojson_camel` shim） | `cross-review`、`doc-protocol` | 4 個原生 Markdown（`implementer`、`researcher`、`spec-reviewer`、`standards-reviewer`） | `junction` · `.agents/skills` / `~/.gemini/config/skills` | 斜線命令降級為 skill；`SessionStart` 於啟動觸發。 |
| **`minimax`** | Tier 1 | 完整（Local Plugin V1 封裝，含 `hooks.json` 與 `minimax-hook.mjs` shim） | `cross-review`、`doc-protocol` | 4 個原生子代理插件（小寫工具名） | `junction` · `.agents/skills` / `~/.agents/skills` | 完整支援 `SessionStart`、`PreToolUse`、`PostToolUse`、`Stop`。 |
| **`zcode`** | Tier 1 | 完整接管（`memory-loop`、`project-guardrails`、`skill-forge` 安裝至 `~/.zcode/plugins/` 或 `.zcode/plugins/` 並透過 `plugins.dirs` 掛載，不依賴 GUI 市集） | `cross-review`、`doc-protocol` | 4 個原生 Markdown（`.zcode/agents/` / `~/.zcode/agents/`） | `junction` · `.agents/skills` / `~/.agents/skills` | 保留本機 `model` / `thoughtLevel` 覆寫；`doctor` 校驗 `skills.metadataBudget` 與三插件接管態（不動插件快取）。 |
| **`pi`** | Tier 2 | 完整（經 ExtensionAPI 橋接 `session_start` / `tool_call` / `tool_result` / `agent_before_settle`） | `cross-review`、`doc-protocol` + 命令技能 | 4 個降級為單層技能（`siltloop-subagent-*`） | `junction` · `.agents/skills` / `~/.agents/skills` | 專案級資源受 Pi Project Trust 保護（`requiresProjectTrust: true`）。 |
| **`deepseek`** | Tier 2 | Cordis 插件（`tools/pre-execute` / `tools/post-execute` waterfall，不寫無效 `.dsh/hooks.json`） | `cross-review`、`doc-protocol` + 命令技能 | 4 個降級為單層技能（`siltloop-subagent-*`） | `junction` · `.agents/skills` / `~/.agents/skills` | 需掛載 `dsh` profile；無 `Stop` waterfall 事件（手動呼叫 `skill-forge`）。 |
| **`codex`** | Tier 1 | —（技能層） | `cross-review`、`doc-protocol` | — | `junction` · `.agents/skills` / `~/.agents/skills` | 跨宿主共用 `.agents/skills/` 並以鎖檔引用計數。 |
| **`opencode`** | Tier 1 | —（技能層） | `cross-review`、`doc-protocol` | — | `junction` · `.agents/skills` / `~/.agents/skills` | 跨宿主共用 `.agents/skills/` 並以鎖檔引用計數。 |
| **`gemini-cli`** | Tier 2 | —（技能層） | `cross-review`、`doc-protocol` | — | `junction` · `.agents/skills` / `~/.agents/skills` | 跨宿主共用 `.agents/skills/` 並以鎖檔引用計數。 |
| **`workbuddy`** | Tier 2 | —（技能層） | `cross-review`、`doc-protocol` | — | `copy` · `.workbuddy/skills` / `~/.workbuddy/skills` | 安裝至原生 `.workbuddy/skills/`，預設採用 `copy` 模式。 |

---

## 從舊版 `zcode-plugin` 遷移

若先前曾以 `zcode-plugin` 的 `scripts/harness.mjs` 安裝過組件（寫入 `~/.agents/.zcode-harness-lock.json` 或 `<repo>/.agents/.harness-lock.json`），`siltloop doctor` 與 `siltloop diff` 會回報舊版鎖檔，衝突的 `siltloop install` 也會提示先清理：

1. 使用舊版 harness 卸載既有項目：
   ```bash
   node <zcode-plugin>/scripts/harness.mjs uninstall --harness antigravity
   ```
   卸載後會留下空的舊鎖檔，請手動刪除（`~/.agents/.zcode-harness-lock.json` 或 `<repo>/.agents/.harness-lock.json`）。若舊版 harness 不在手邊，請直接檢視該鎖檔、手動刪除其登記的每個目標（含 `~/.gemini/config/plugins/memory-loop` 與 `~/.gemini/config/skills/` 下的更名技能連結），再刪除鎖檔。
2. 改用 `siltloop` 安裝：
   ```bash
   siltloop install --harness antigravity
   ```
3. 驗證無舊鎖檔殘留：
   ```bash
   siltloop doctor --harness antigravity
   ```

---

## 開發與驗證

```bash
# 執行完整 Node.js 測試套件（含 fail-open、去識別化與沉澱 v2 測試）
npm test

# 檢查全倉 Markdown 相對連結是否全部可達
npm run check:links

# 核對發布 tarball 與 package.json#files 追蹤檔一致
npm run check:tarball
```

---

## 授權條款

[MIT](LICENSE) — 第三方 MIT 授權歸屬詳見 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
