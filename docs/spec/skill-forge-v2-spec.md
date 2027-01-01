# `skill-forge` 沉澱 v2 規格（外部訊號、Verify 閘、Utility Ledger、Delta 演化與 SNR 指標）

- **狀態**：定案規格（本文件僅定案規格、資料契約與驗證閘門，不含程式碼實作）
- **日期**：2027-01-02
- **依據調研**：來源倉 `zcode-plugin` 調研 `docs/research/rsi-sedimentation-and-naming.md`（2026-12-31，涵蓋 Voyager / Reflexion / ExpeL / AWM / SkillWeaver / SkillRL / ACE 七大系統與早期全自動抓取 511 候選失敗實證）
- **關聯規格**：[adapter-skills-spec.md](adapter-skills-spec.md)
- **現行實作參照**：
  - `skill-forge`：[README.md](../../plugins/skill-forge/README.md)、[stop-skill-nudge.mjs](../../plugins/skill-forge/hooks/stop-skill-nudge.mjs)、[session-skill-rules.mjs](../../plugins/skill-forge/hooks/session-skill-rules.mjs)、[skill-forge.md](../../plugins/skill-forge/commands/skill-forge.md)、[skill-audit.md](../../plugins/skill-forge/commands/skill-audit.md)、[skill-budget.mjs](../../plugins/skill-forge/scripts/skill-budget.mjs)
  - `memory-loop`：[store.mjs](../../plugins/memory-loop/hooks/lib/store.mjs)、[memory-ops.mjs](../../plugins/memory-loop/hooks/lib/memory-ops.mjs)、[recall-memory.mjs](../../plugins/memory-loop/hooks/recall-memory.mjs)

---

## 1. 背景與核心決議（Decisions）

v1 的沉澱閉環由 `skill-forge`（方法／技能）與 `memory-loop`（專案事實／坑）分工承接，但存在五項結構性缺口：觸發高度依賴模型自覺與回覆正則、入庫缺乏可重驗的證據閘、缺乏命中與誤導回饋計分、蒸餾採整檔重寫易生細節流失、以及僅量體量不量信噪比。

早期全自動抓取實證（3 倉 511 候選 → 逾 90% 為被截斷的彙報開頭，首批 274 條僅蒸出 3 條有效事實，信噪比約 1.1%）與 Voyager 消融實驗（移除驗證閘導致有效成果驟降 73%）共同確立了 v2 的六項硬決議：

| 編號 | 決議主題 | 定案內容 | 依據／理由 |
|---|---|---|---|
| **D-SF1** | **外部訊號只產草稿，永不靜默直寫** | 外部事件（測試紅轉綠、審查退回／應修、使用者顯式糾正）僅產出待審草稿（進 `inbox/` 或 Stop 提示），**嚴禁**由 hook 直接自動改寫 `MEMORY.md` 或新建 `SKILL.md`。 | 防止雜訊無人把關直接污染熱層上下文；維持每會話至多 1 次打擾上限。 |
| **D-SF2** | **雙層 Verify 閘把關入庫** | 記憶候選新增可選 `verify` 欄位，蒸餾前 `audit` 自動重驗、失敗標 `UNVERIFIED` 且阻擋無確認直併；新技能須附可執行驗證指令（或顯式 `manual-verify` 原因）並通過 `skill-budget --lint` 與 `--cost` 預算閘。 | 借鑑 Voyager／SkillWeaver，確保入庫條目有可復核的客觀證據，不把過時猜測帶入下個會話。 |
| **D-SF3** | **Utility Ledger 與熱層正文分離** | 命中與回饋計分獨立存於帳本（不回寫進 `MEMORY.md` 或 `SKILL.md` 正文），並透過 `utilityScore = upvotes - 2 * downvotes` 參與注入排序與誤導條目自動降權。 | 借鑑 ExpeL，分辨「常青鐵律」與「殭屍／誤導知識」，同時避免計數變動污染 `MEMORY.md` 預算與版控 diff。 |
| **D-SF4** | **結構化 Delta 取代整檔重寫** | 蒸餾與維護統一改為顯式 Delta 操作（`ADD` / `EDIT` / `SUPERSEDE` / `ARCHIVE`），先 `--dry-run` 呈現變更集，確認後再原子套用並觸發矛盾與退役檢查。 | 借鑑 ACE Curator，消除全量重寫引發的簡短偏誤（brevity bias）與上下文崩塌（context collapse）。 |
| **D-SF5** | **以 SNR 為首的價值量測** | 在體量指標（`4,000` 字／`skills.metadataBudget`）之外，建立 5 項品質與 ROI 指標（SNR、驗證入庫率、重複踩坑率、30 天命中率、上下文壓縮比），納入 `audit --metrics`。 | 借鑑 SkillRL／ACE，將「不爆預算」升級為「高信噪比且持續發揮作用」。 |
| **D-SF6** | **跨 Harness 共享落點與降級兼容** | 沉澱技能主落點統一對齊 [adapter-skills-spec.md](adapter-skills-spec.md) D-SK1（專案 `<projectRoot>/.agents/skills/<name>/SKILL.md`，單層 `depth=1`）；不具備 `PostToolUse` 或 `Stop` 鉤子的宿主自動降級為命令手動觸發，不阻塞核心工作流。 | 確保同一份規格可在 `antigravity`、`zcode`、`minimax`、`pi`、`deepseek` 及純技能宿主間一致演進。 |

---

## 2. 外部訊號觸發層（External Signal Triggers）

### 2.1 設計原則

1. **取代純回覆正則為主驅動**：既有 [stop-skill-nudge.mjs](../../plugins/skill-forge/hooks/stop-skill-nudge.mjs) 的 `DONE_RE && LESSON_RE && PATH_RE` 正則保留為低優先兜底；當會話內已捕獲高信噪比外部訊號時，以結構化訊號驅動草稿與提示。
2. **只產草稿／提示，絕不自動落盤定稿**：任何外部訊號只允許寫入「待審草稿」（`inbox/*.json` 帶 `draft: true` 或會話狀態暫存）或於 `Stop` 階段提示代理決定；**絕不**未經確認直接寫入 `MEMORY.md` 或建立 `SKILL.md`。
3. **保留四道防打擾與安全閘**：
   - `stop_hook_active === true` → 立即放行（防重入震盪）。
   - 每 `session_id` 至多觸發 1 次 `Stop` 阻斷提示（狀態檔沿用 `nudge-state.json` 並加 LRU 剪枝）。
   - 工作區位於使用者 home（`target.isUserLevel === true` 或 `ctx.isHome === true`）→ 立即放行，不污染全局庫。
   - 全鏈路 `try/catch` 採 `fail-open`（`emitFailOpen`），任何 I/O 或解析異常不得阻塞工具執行或會話收尾。

### 2.2 三類外部訊號契約

| 訊號類型（`signal`） | 觸發條件（客觀可判定） | 捕獲位置 | 預設建議去向 | 自動附帶證據（`evidence` / `verify`） |
|---|---|---|---|---|
| **`test_red_to_green`** | 同一會話內，同一測試指令（正規化指令前綴，如 `npm test`、`pytest`、`node --test`）先以非 `0` 結束，經檔案修改後轉為 exit `0`，且失敗→修復迭代 ≥ 2 輪（或失敗至通過跨越顯著除錯步驟） | `PostToolUse` 觀察終端機／命令工具結果，將狀態記於會話暫存；`Stop` 結算時讀取 | 根因／環境坑 → `memory-loop` 候選草稿；多步排錯配方 → `skill-forge` 提示 | 失敗指令與通過指令作為 `evidence`；`verify: { kind: "command", ref: "<pass-cmd>" }` |
| **`review_finding`** | 工作區新增或更新審查報告（如 `docs/review/*REVIEW*.md`）內含明確退回／阻擋／應修標記（如 `退回`、`阻擋`、`Blocking`、`Should-fix`、`應修`），且本輪針對該項完成修復提交或檔案修改 | `PostToolUse`（寫檔／讀審查報告）或 `Stop` 掃描當輪 `git status` 變動與審查檔 | 跨會話紅線／慣例 → `memory-loop` 候選草稿；重複檢查流程 → 併入既有 skill | 審查檔路徑與條目編號作為 `evidence`；`verify: { kind: "file_exists", ref: "<review-file>" }` 或修復 `commit` |
| **`user_correction`** | 使用者在對話中明確糾正代理假設、撤銷錯誤做法或拍板新紅線（由命令 `/memory-add --signal user_correction` 顯式標記，或由 `Stop` 階段對照使用者明確糾正語句產出高優先草稿） | 命令參數顯式傳入（主）；`Stop` 輔助識別（輔） | 高優先 `memory-loop` 候選（`confidence: "high"`）；若屬方法論則提示更新對應 `SKILL.md` | 使用者決策摘要作為 `evidence`；若指向具體檔案或設定則附 `file_exists` |

### 2.3 會話訊號暫存（Session Signal Buffer）

為避免 `PostToolUse` 頻繁改動專案目錄，外部訊號過程態存於宿主插件資料目錄（與 `nudge-state.json` 同源，優先 `ZCODE_PLUGIN_DATA` / `CLAUDE_PLUGIN_DATA`，退回 `os.tmpdir()/skill-forge/`）：

```json
{
  "sessionId": "sess_abc123",
  "cwd": "/path/to/repo",
  "updatedAt": "2027-01-02T01:30:00.000Z",
  "testRuns": [
    { "cmd": "npm test", "exitCode": 1, "ts": "2027-01-02T01:20:00.000Z" },
    { "cmd": "npm test", "exitCode": 0, "ts": "2027-01-02T01:28:00.000Z" }
  ],
  "signals": [
    {
      "kind": "test_red_to_green",
      "confidence": "medium",
      "summary": "npm test failed twice before passing",
      "files": ["src/core/planner.mjs"],
      "verify": { "kind": "command", "ref": "npm test" },
      "ts": "2027-01-02T01:28:00.000Z"
    }
  ]
}
```

- **保留策略**：按 `sessionId` 隔離，單檔保留最近 50 個會話、單會話最多記錄 20 筆訊號，防止無限成長。
- **Stop 結算優先序**：`user_correction` > `review_finding` > `test_red_to_green` > 既有正則兜底（`DONE_RE && LESSON_RE && PATH_RE`）。若本輪已寫入 `SKILL.md`、命令檔或已執行 `/memory-add`，則視為已處理，放行不重複催促。

### 2.4 跨 Harness 訊號能力降級

| Harness 類型 | 可用鉤子事件 | v2 外部訊號行為 |
|---|---|---|
| 完整鉤子宿主（`antigravity`、`minimax`、`pi`、`deepseek`、`zcode`） | `SessionStart` + `PostToolUse` + `Stop`（或對應橋接事件） | 完整啟用三類外部訊號捕獲與 `Stop` 草稿提示 |
| 僅支援部分鉤子宿主 | 無 `PostToolUse` 或無 `Stop` | 關閉缺少事件之自動捕獲，透過 `SessionStart` 提示與 `/memory-add --signal ...`、`/skill-forge` 手動入口維持同等資料契約 |
| 純技能宿主（`codex`、`opencode`、`gemini-cli`、`workbuddy`） | 無 hook | 透過降級技能／手動命令寫入帶 `signal` 與 `verify` 的標準候選，與完整宿主共用同一份 `.agents/memory/` 與 `.agents/skills/` |

---

## 3. 入庫驗證閘（Admission & Verify Gate）

### 3.1 記憶候選 `inbox/*.json` 驗證契約

在既有 [store.mjs](../../plugins/memory-loop/hooks/lib/store.mjs) 的 `normalizeFact` 結構（`id`, `ts`, `type`, `fact`, `evidence`, `files`, `confidence`, `supersedes`）基礎上，向後相容新增兩個可選欄位：`signal` 與 `verify`。

```json
{
  "id": "a1b2c3d4e5f60718",
  "ts": "2027-01-02T01:30:00.000Z",
  "type": "pitfall",
  "fact": "Hook scripts inside plugins must use .mjs suffix to avoid Node ESM detection failures.",
  "evidence": "test_red_to_green: npm test passed after renaming hook to .mjs",
  "files": ["plugins/skill-forge/hooks/stop-skill-nudge.mjs"],
  "confidence": "high",
  "signal": "test_red_to_green",
  "verify": {
    "kind": "file_exists",
    "ref": "plugins/skill-forge/hooks/stop-skill-nudge.mjs"
  }
}
```

#### `verify` 欄位規格

| `verify.kind` | `verify.ref` 語意 | 重驗方式（`audit` / 蒸餾前） | 通過條件 |
|---|---|---|---|
| **`file_exists`** | 倉庫內相對路徑（禁止絕對路徑、禁止 `..` 逃逸） | `existsSync(join(ctx.root, ref))` | 檔案或目錄存在 |
| **`commit`** | Git commit SHA（7–40 位十六進位） | `git cat-file -e <ref>^{commit}`（超時 1,500ms） | 該 commit 存在於本倉歷史 |
| **`command`** | 可重跑的**只讀／驗證型**指令（≤ 200 字元） | 僅於顯式執行 `/memory-loop audit --run-verify` 或蒸餾前互動確認時執行（預設超時 10,000ms，不於 `SessionStart` 自動跑） | Exit code === 0 |

#### 驗證狀態與阻擋規則

1. **`VERIFIED`**：`verify` 重驗通過，允許進入蒸餾 Delta 候選集。
2. **`UNVERIFIED`**：存在 `verify` 但重驗失敗（檔案已刪、commit 不存在、指令回非 0）；蒸餾工具**禁止**將其無確認併入 `MEMORY.md`，須於 `--dry-run` 報告獨立標示 `[UNVERIFIED]`，由使用者裁決「更新證據／丟棄／顯式 `--force-unverified` 覆寫」。
3. **`NO_VERIFY`**：未附 `verify`（向後相容舊候選或純偏好 `preference` 條目）；`audit` 計入「驗證入庫率」分母並提示補齊證據，但不硬阻擋 `preference` 類條目。
4. **安全邊界**：`verify.kind === "command"` 嚴禁於 `SessionStart` 或背景自動執行，僅允許在人工觸發的 `audit --run-verify` 或蒸餾確認前執行，並拒絕含破壞性寫入（如 `rm`、`git push`、`git reset --hard`）之指令。

### 3.2 技能沉澱 `SKILL.md` 驗證閘

所有透過 `/skill-forge` 或代理主動沉澱之專案技能，入庫（落盤並通過檢查）前須同時滿足以下 5 項閘門：

1. **落點與結構合規**（對齊 [adapter-skills-spec.md](adapter-skills-spec.md) D-SK1 / D-SK5）：
   - 主落點為 `<projectRoot>/.agents/skills/<kebab-name>/SKILL.md`（單層 `maxSkillDepth === 1`、`SKILL.md` 為實體檔案、非單檔 symlink）。
   - 執行 `git check-ignore -v <path>` 須無輸出（確保隨倉版控）。
2. **可驗證契約（Voyager / SkillWeaver 對齊）**：
   - `SKILL.md` 正文須包含**至少 1 條可執行驗證指令或明確驗證用例**（例如 `## 驗證` 節中的具體命令與預期輸出）；若屬純人工判斷流程，須於 `metadata` 或正文顯式標註 `manual-verify: <原因>`。
3. **Frontmatter 規格零 `[DROP]`**：
   - 呼叫 `node <skill-forge>/scripts/skill-budget.mjs --lint`，該技能必須為 `[OK]`（必填 `name`、`description` ≤ 1,024 字元，且僅使用核准頂層鍵：`name`、`description`、`when_to_use`、`license`、`metadata`）。
4. **清單預算守衛**：
   - 呼叫 `skill-budget.mjs --cost <skill-dir>` 預估增量字元；若總用量達上限 85% 輸出警告並建議先考慮合併既有 skill 或改為命令（零預算）；若超過 100% 則**阻擋新建**，要求先壓縮或調整預算。
5. **去重與邊界檢查**：
   - 寫入前先掃描專案與使用者級技能目錄，確認無同名遮蔽（`~/.agents/skills/` 或 `~/.zcode/skills/` 同名覆蓋風險）及同主題重複技能。

---

## 4. 命中回饋計分與降權（Utility Ledger）

### 4.1 儲存位置與隔離設計

為遵循「不污染 `MEMORY.md` 4,000 字熱層預算、不製造無意義 git 合併衝突」原則，Utility Ledger 採獨立 JSON 檔存放：

- **預設落點**：`<memoryDir>/.utility.json`（即 `<projectRoot>/.agents/memory/.utility.json`）。
- **版控策略**：
  - 公開倉或多人協作倉：建議於 `.gitignore` 忽略 `.agents/memory/.utility.json`（本機累積效用計分，避免每輪執行產生大量計數 diff 衝突），或改存本機目錄 `~/.agents/siltloop/utility/<repoHash>.json`。
  - 單人私有倉：可選擇入庫跨機共享。
- **容錯**：檔案缺失、損毀或格式不符時一律 `fail-open` 視為空帳本（所有條目 `utilityScore = 0`），不影響記憶注入。

### 4.2 資料結構 Schema

```json
{
  "version": 1,
  "updatedAt": "2027-01-02T01:30:00.000Z",
  "entries": {
    "mem:a1b2c3d4e5f60718": {
      "kind": "memory",
      "ref": "Hook scripts inside plugins must use .mjs suffix",
      "hits": 7,
      "upvotes": 4,
      "downvotes": 0,
      "lastUsedAt": "2027-01-02T01:25:00.000Z",
      "lastOutcome": "upvote"
    },
    "skill:doc-protocol": {
      "kind": "skill",
      "ref": ".agents/skills/doc-protocol/SKILL.md",
      "hits": 12,
      "upvotes": 6,
      "downvotes": 1,
      "lastUsedAt": "2027-01-02T01:20:00.000Z",
      "lastOutcome": "upvote"
    }
  }
}
```

- **鍵值安定性**：記憶條目以內容指紋 `factId(type, fact)`（或蒸餾時保留於行尾註記的短 ID，如 `[#a1b2c3d4]`，未帶 ID 的既有條目以正規化正文前 80 字元雜湊對齊）作為鍵；技能以 `skill:<name>` 作為鍵。

### 4.3 計分事件規則（借鑑 ExpeL）

| 操作 | 觸發條件 | 帳本更新 |
|---|---|---|
| **`HIT`** | 條目在 `SessionStart` 被實際注入（未被裁剪）且當輪工作路徑或工具操作命中其關聯檔案；或技能被顯式調用／讀取 `SKILL.md` | `hits += 1`，更新 `lastUsedAt` |
| **`UPVOTE`** | 會話中引用該記憶／技能後，對應測試一次通過、審查無該類問題、或使用者明確確認有效（亦可經 `/memory-loop feedback <id> upvote` 手動記錄） | `upvotes += 1`，`lastOutcome = "upvote"`，更新 `lastUsedAt` |
| **`DOWNVOTE`** | 依循該條目執行仍失敗、審查指出該規則已過時／誤導、或使用者明確糾正該條目（亦可經 `/memory-loop feedback <id> downvote --reason "..."` 記錄） | `downvotes += 1`，`lastOutcome = "downvote"`，更新 `lastUsedAt` |

> **防膨脹與防誤刷**：同一 `session_id` 對同一鍵至多計 1 次 `HIT` 與 1 次回饋（`UPVOTE` 或 `DOWNVOTE`）；不允許由模型在無外部驗證事件下自我連續 `UPVOTE`。

### 4.4 注入排序加權與自動降權

在 [memory-ops.mjs](../../plugins/memory-loop/hooks/lib/memory-ops.mjs) 既有的 `scoreEntry(raw, sectionTitle, changedPaths, now)` 基礎上，併入 Utility Ledger 權重：

```text
rawUtility   = upvotes - 2 * downvotes
utilityDelta = clamp(rawUtility, -6, +6)
finalScore   = baseScore + utilityDelta
```

- **既有 `baseScore` 保留**：`[pin]` / `topics/` 索引（`+10`）、工作樹路徑親和（`+3`）、條目類型 `pitfall`/`convention`（`+2`）或 `fact`（`+1`）、30 天內時效（`+1`）。
- **負分降權效果**：
  - 單次 `downvote`（`upvotes = 0`）即扣 `-2`，抵銷 `pitfall` 類型加權；
  - 兩次 `downvote`（`upvotes = 0`）扣 `-4`，在 `MEMORY.md` 超過 `maxChars`（預設 `4,000`）時優先被 `rankAndSelectMemory()` 裁出熱層注入；
  - 即便帶有 `[pin]`，若滿足 `downvotes >= 2 && downvotes > upvotes`，`audit` 必須輸出高優先警告，提示人工複檢或摘除 `[pin]`。
- **技能側降權提示**：`/skill-audit` 讀取同一帳本，將 `downvotes >= 2 && downvotes > upvotes` 或 90 天零命中的技能標為「建議精修／合併／改為命令／歸檔」，不自動刪除檔案。

---

## 5. 結構化 Delta 蒸餾與矛盾退役（Delta Operations & Retirement）

### 5.1 拒絕整檔重寫：Delta 操作契約（借鑑 ACE Curator）

現行 `/memory-loop` 蒸餾以「重整並重寫整份 `MEMORY.md`」為主，長期多輪蒸餾易觸發 ACE 論文指出的**簡短偏誤（brevity bias）**與**上下文崩塌（context collapse）**。v2 強制所有蒸餾與維護變更先產出結構化 **Delta Plan**，經 `--dry-run` 呈現逐條操作 diff 並獲確認後，才由單一交易套用（沿用 `writeMemoryAtomic` 的 `.MEMORY.md.bak` → `.tmp` → `renameSync` → 落盤校驗）。

| 操作（`op`） | 語意 | 必填欄位 | 原子副作用 |
|---|---|---|---|
| **`ADD`** | 新增一條尚未涵蓋的已驗證事實至指定分節 | `section`, `entry`（含日期與來源）, `inboxIds[]` | 插入目標分節尾端；清空對應 `inbox/*.json` |
| **`EDIT`** | 局部修訂既有條目（補證據、更正路徑或精修措辭），**保留原條目其餘細節** | `targetRef`（條目 ID 或精確原文行）, `newEntry`, `reason` | 原位替換單條；保留 Utility Ledger 歷史計數（除因誤導修訂時重置 `downvotes` 並記審計日誌） |
| **`SUPERSEDE`** | 新事實取代舊說法 | `targetRef`, `newEntry`, `reason`, `inboxIds[]` | 先將舊條目原子追加至 `archive/YYYY-MM.md`（附 `superseded_by` 與日期），再於 `MEMORY.md` 原位寫入新條目 |
| **`ARCHIVE`** | 軟刪過時、斷徑、低效用或無用條目 | `targetRef`, `reason`（必填） | 先原子追加至 `archive/YYYY-MM.md`（沿用既有軟刪流程），再自 `MEMORY.md` 移除；Utility Ledger 標記 `archived: true` |

#### Delta 交易不變量

1. **只動被點名的條目**：未出現在 Delta Plan 中的既有條目必須**逐字原樣保留**（byte-for-byte），徹底消除重寫漂移。
2. **先歸檔後刪除**：`SUPERSEDE` 與 `ARCHIVE` 必先確認 `archive/YYYY-MM.md` 落盤成功，才更新 `MEMORY.md`。
3. **驗證失敗不提交**：若 Delta Plan 含未經顯式覆寫的 `UNVERIFIED` 候選、或寫入後超過 `maxChars` 且無對應 `ARCHIVE`/遷往 `topics/` 動作，預檢階段即報錯中止。

### 5.2 矛盾偵測（Conflict Detection）

蒸餾前 `audit` 與 `--dry-run` 自動比對收件箱候選與既有活躍條目（`MEMORY.md` + `topics/*.md`），命中下列任一條件即標記為 **`CONFLICT`（待裁決）**：

1. **顯式取代宣告**：候選帶有 `supersedes` 欄位，自動定位目標條目並預設建議 `SUPERSEDE` Delta。
2. **同檔／同鍵重疊**：候選的 `files[]` 與既有條目反引号路徑有交集，且包含相同配置鍵名（如 `metadataBudget`、`maxChars`、環境變數名或命令旗標）或正反斷言語氣衝突（如「遺失／不存在」vs「已回填／預設為 X」）。
3. **同主題重複**：語義或關鍵詞高度重疊於既有條目時，提示改採 `EDIT` 合併而非重複 `ADD`。

標記為 `CONFLICT` 的候選**不可**自動以 `ADD` 併入，必須於 `--dry-run` 輸出並排對照，由使用者選擇 `SUPERSEDE`、`EDIT` 或丟棄候選。

### 5.3 自動退役候選條件（Retirement Candidates）

`audit` 每次執行皆確定性掃描所有活躍記憶條目（及技能庫），滿足**任一**條件即列入「建議 `ARCHIVE` 退役清單」（只報建議、不靜默刪除）：

| # | 條件 | 適用對象 | 判定規則 |
|---|---|---|---|
| **1** | **負效用過高** | 記憶條目、技能 | `downvotes >= 2` 且 `downvotes > upvotes` |
| **2** | **引用斷徑** | 記憶條目、技能 | 條目反引號引用之倉庫相對路徑已不存在（沿用 `auditMemory` 既有 `brokenPaths` 檢查） |
| **3** | **長期零命中** | 非 `[pin]` 記憶條目、技能 | 距建立日或上次命中日 **> 90 天** 且期間 `hits === 0`（相較 v1 的 180 天純年齡檢查更精準） |
| **4** | **已被取代／衝突淘汰** | 記憶條目 | 收件箱已出現經 `VERIFIED` 驗證的新候選宣告取代該條目，或同檔／同鍵衝突已裁決舊條目失效 |

---

## 6. 價值量測指標（Value Metrics & SNR）

### 6.1 五大核心指標與健康線

在既有體量指標（`MEMORY.md` 字符數、`skill-budget` 清單用量）之外，v2 定義 5 項品質與 ROI 指標，以**沉澱信噪比（SNR）**為首要北極星指標：

| 指標 | 定義與計算公式 | 資料來源 | 目標健康線 | 告警／處置動作 |
|---|---|---|---|---|
| **沉澱信噪比（SNR）** | 蒸餾併入（`ADD` + `EDIT` + `SUPERSEDE`）條數 ÷ 同期進入收件箱總候選數（含被丟棄與過期未併條目） | 蒸餾審計日誌（`.agents/memory/.metrics.jsonl`，僅記計數摘要，不入熱層） | **≥ 60%**（對照早期全自動抓取實證 ~1.1%） | < 60% 時於 `audit --metrics` 標紅，建議收緊外部訊號觸發門檻或檢視噪音來源 |
| **驗證入庫率** | 帶有效 `evidence` 且通過 `verify`（`VERIFIED`）的併入條目數 ÷ 總併入條目數（不含純 `preference`） | `inbox/*.json` 與蒸餾審計日誌 | **≥ 85%** | < 85% 時提醒補齊 `verify` 欄位與可重跑證據 |
| **重複踩坑率（30 天）** | 30 天內 `review_finding` 或 `test_red_to_green` 再發且命中既有 `MEMORY.md`／`SKILL.md` 已記錄坑的次數 | 外部訊號日誌與 `MEMORY.md`／技能關聯比對 | **趨近 0** | ≥ 1 時標示「已記錄但未生效」，檢查描述觸發詞、`[pin]` 或轉為強約束守衛測試 |
| **條目存活與命中率（30 天）** | 30 天內 `hits >= 1` 的活躍記憶條目（或專案技能）數 ÷ 活躍總條目數 | Utility Ledger（`.utility.json`）與 `MEMORY.md`／`.agents/skills/` | **≥ 40%** | < 40% 時自動觸發剪枝提示，優先檢視 90 天零命中清單 |
| **上下文壓縮比** | `MEMORY.md` 總字符數與「平均單條事實字符數（`memoryChars / activeEntries`）」，輔以 `memoryChars / rawInboxChars` | `MEMORY.md` 與蒸餾審計日誌 | **總量 ≤ 4,000 字**、無單條膨脹且無 Delta 細節崩塌 | 超 80%（3,200 字）預警、超 100% 觸發 `topics/` 專題分層或 `ARCHIVE` |

### 6.2 指標審計日誌與查詢入口

- **輕量事件日誌**：每次執行蒸餾提交（非 `--dry-run`）或技能入庫驗證時，向 `<memoryDir>/.metrics.jsonl` 追加一行 JSON 摘要（`ts`, `event`, `inboxTotal`, `mergedCount`, `droppedCount`, `verifiedCount`, `unverifiedCount`, `memoryChars`, `activeEntries`），不影響 `SessionStart` 啟動耗時。
- **查詢命令**：
  - `/memory-loop audit --metrics`（支援 `--json`）：輸出既有體量／斷徑／積壓檢查 **加上** 5 項核心指標、健康線燈號（`OK` / `WARN` / `RED`）與退役候選清單。
  - `/skill-audit --metrics`（支援 `--json`）：整合 `skill-budget.mjs` 清單用量、`--lint` 合規率、30 天技能命中率與負分技能清單。

---

## 7. 分期實作規劃與退出閘門（Rollout Phases & Exit Gates）

本規格採三期漸進落地，每期均可獨立驗收並保持與 v1 資料完全向後相容：

| 階段 | 範圍 | 退出閘門 |
|---|---|---|
| **Phase 1：Verify 閘 + Delta 蒸餾** | `store.mjs` 擴充 `signal`/`verify`；`memory-ops.mjs` 實作 `verify` 重驗、矛盾偵測與 `ADD`/`EDIT`/`SUPERSEDE`/`ARCHIVE` 原子套用；`skill-forge` 命令與 `skill-budget.mjs` 補入庫驗證閘。 | 單元測試覆蓋 `VERIFIED`/`UNVERIFIED` 阻擋、Delta 逐字保留未點名條目、`SUPERSEDE`/`ARCHIVE` 先歸檔後改寫、及 `skill-budget` 預算阻擋。 |
| **Phase 2：外部訊號觸發層** | `skill-forge` 新增 `PostToolUse` 輕量訊號捕獲（`test_red_to_green`、`review_finding`）與 `Stop` 訊號結算；`/memory-add` 支援 `--signal`、`--verify`；各 adapter（`antigravity`、`minimax`、`pi`、`deepseek`）同步橋接。 | 新增沙箱 E2E 驗證紅轉綠≥2 輪與審查退回皆只產草稿／提示、絕不直寫 `MEMORY.md`；`tests/hook-fail-open.test.mjs` 與防重入測試全綠。 |
| **Phase 3：Utility Ledger + SNR 指標** | 實作 `.utility.json` 讀寫、`HIT`/`UPVOTE`/`DOWNVOTE` 記錄與 `rankAndSelectMemory()` 降權公式；實作 `.metrics.jsonl` 與 `audit --metrics` / `/skill-audit --metrics` 輸出。 | 單元測試驗證 `utilityScore = upvotes - 2 * downvotes` 降權排序、90 天零命中／負分退役清單、SNR 計算精度；`npm test`（含去識別化守衛）、`npm run check:links`、`npm run check:tarball` 全綠。 |

---

## 8. 參考依據

1. Wang et al. (2023), *Voyager: An Open-Ended Embodied Agent with Large Language Models*, arXiv:2305.16291（執行驗證閘與消融數據）。
2. Shinn et al. (NeurIPS 2023), *Reflexion: Language Agents with Verbal Reinforcement Learning*, arXiv:2303.11366（外部測試失敗回饋觸發反思）。
3. Zhao et al. (AAAI 2024), *ExpeL: LLM Agents Are Experiential Learners*, arXiv:2308.10144（`ADD`/`UPVOTE`/`DOWNVOTE`/`EDIT` 經驗計分與淘汰）。
4. Wang et al. (ICML 2024), *Agent Workflow Memory*, arXiv:2409.07429（僅從驗證成功軌跡抽取模板工作流）。
5. Zheng et al. (Apr 2025), *SkillWeaver: Web Agents can Self-Improve by Discovering and Honing Skills*, arXiv:2504.07079（實跑驗證打磨與跨模型遷移）。
6. Aiming Lab (2026 / NeurIPS 2026), *SkillRL: Evolving Agents via Recursive Skill-Augmented Reinforcement Learning*（階層技能庫與失敗教訓壓縮）。
7. Zhang et al. (ICLR 2026), *ACE: Agentic Context Engineering — Evolving Contexts for Self-Improving Language Models*（結構化 Delta Playbook 防簡短偏誤與上下文崩塌）。
8. 來源倉 `zcode-plugin` 調研文件：`docs/research/rsi-sedimentation-and-naming.md`（2026-12-31）。
