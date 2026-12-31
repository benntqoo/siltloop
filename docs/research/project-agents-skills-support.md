# 專案級 `.agents/skills` 共用目錄跨 Harness 支援度調研

- **調研日期**：2026-12-31
- **調研範圍**：9 個 AI Agent Harness 對專案級 `.agents/skills`（對照全局 `~/.agents/skills`）之支援度、優先級、觸發方式與 Windows NTFS Junction／Symlink 相容性。
- **驗證口徑**：區分「本機實測驗證（Empirical）」與「官方／公開文件查證（Docs）」，未於本機安裝執行的 harness 一律標明「未本機實測」。

---

## 1. 總覽矩陣

| Harness | 專案級 `.agents/skills` | 專案級原生路徑 | 全局路徑（對照） | 優先級（高 → 低） | 觸發方式 | Junction / Symlink 相容 | 驗證方式 |
|---|---|---|---|---|---|---|---|
| **Google Antigravity** | **原生支援**（含 `.agent/`、`_agents/`、`_agent/` 別名，自 CWD 向上走到倉根） | `.agents/skills/`（即原生專案路徑） | `~/.gemini/config/skills/`、`~/.agents/skills/`（實測均載入） | 專案（由 CWD 向上） > 專案 `skills.json` > 全局 > 內建 | 漸進揭露（系統提示注入 `name`+`description`，按需讀 `SKILL.md`） | **已實測通過**：Windows NTFS Junction 可正常載入（本機 `~/.gemini/config/skills/` 全數為 Junction 且正常發現） | 內建文件（`agy-customizations`）＋本機運行時實測 |
| **OpenAI Codex CLI** (`codex-cli 0.137.0`) | **原生支援** | `.agents/skills/`（`.codex/` 放設定） | `~/.agents/skills/`、`~/.codex/skills/.system/` | 專案 `.agents/skills/` > 全局 `~/.agents/skills/` > 系統內建 | 漸進揭露（自動比對 `description` 或顯式 `$SkillName`／純文字點名） | **已實測通過**：目錄 Junction 可正常發現並解析至目標路徑；**禁對單檔 `SKILL.md` 建符號連結**；新版沙箱對異常重解析點較嚴格 | 官方文件＋本機 `codex debug prompt-input` 實測 |
| **OpenCode** (`opencode 1.15.5`) | **原生支援**（自 CWD 向上走到 Git worktree 根） | `.opencode/skills/`（亦相容 `.claude/skills/`） | `~/.config/opencode/skills/`、`~/.agents/skills/`、`~/.claude/skills/` | 較深子目錄 > 專案根 > 全局；**本機實測同層同名時 `.agents/skills` 勝過 `.opencode/skills`** | 漸進揭露（透過內建 `skill` 工具按需載入完整 `SKILL.md`） | **已實測通過**：專案 `.agents/skills/` 內 Windows NTFS Junction 可正常發現；外部工具若直接用 `fs.symlink()` 在無開發者模式 Windows 上易遇 `EPERM` | 官方文件＋本機 `opencode debug skill --pure` 實測 |
| **ZCode** | **文件標示支援** | `.zcode/skills/` | `~/.zcode/skills/`、`~/.agents/skills/`（亦相容 `~/.claude/skills/`） | 專案（就近 `.zcode` 標記優先於外層 `.git`）> 全局 | 漸進揭露（自動比對 `description`）＋手動 `/` 或 `$skill` | 目錄級 Junction／Symlink 原則相容；本機未裝 `zcode` CLI，未跑運行時實測 | 官方／生態文件（未本機 CLI 實測） |
| **Pi** (`pi-coding-agent`) | **原生支援**（自 CWD 向上走到倉根；**需專案先被 trust**） | `.pi/skills/` | `~/.pi/agent/skills/`、`~/.agents/skills/`（另支援 `settings.json` 與 `--skill`） | 專案（需信任）> 全局 > 套件／內建 | 漸進揭露（前言注入系統提示，按需讀檔）＋ TUI 手動 `/skill:<name>` | Node.js 檔案系統遍歷，目錄 Junction 可用；避免對單檔建 symlink 或在無開發者模式使用非降權 `fs.symlink` | 官方文件（未本機實測） |
| **DeepSeek Harness** (`dsh`) | **原生支援**（Rank 200；**限一層深度** `<root>/<name>/SKILL.md`） | `<projectRoot>/.dsh/skills/`（Rank 100） | `~/.dsh/skills/`（Rank 400）、`~/.agents/skills/`（Rank 500）、內建（Rank 600） | 嚴格數值排序（低值優先）：`.dsh/skills`(100) > `.agents/skills`(200) > 自訂(300) > `~/.dsh/skills`(400) > `~/.agents/skills`(500) > 內建(600) | 漸進揭露（按 Rank 合併目錄清單，按需載入） | 需維持單層目錄結構（不可多層巢狀）；目錄連結原則可用但未本機實測 | 公開文件／規格（未本機實測） |
| **MiniMax Code** (`mcode`) | **原生支援**（與 `.minimax/skills/` 並列） | `.minimax/skills/`（亦相容 `.claude/skills/`） | `~/.agents/skills/`、`~/.minimax/skills/` | 專案（`.minimax/skills/`、`.agents/skills/`）> 全局 > 內建 | 漸進揭露（`SKILL.md` 前言索引，按需載入） | 官方文件明確支援**目錄級** symlink（整個根目錄或單一技能目錄）並監看變更；**`SKILL.md` 本身須為一般檔案**，斷鏈會自動略過 | 官方／專案文件（未本機實測） |
| **Gemini CLI / Gemini Desktop** | **Gemini CLI：原生支援**<br>**Gemini Desktop（消費版 App）：不支援本地掃描** | **CLI**：`.gemini/skills/`<br>**Desktop**：無（UI 上傳） | **CLI**：`~/.agents/skills/`、`~/.gemini/skills/`<br>**Desktop**：雲端／UI（Customize → Skills） | **CLI**：Workspace > User > Extension > Built-in；**同層同名時 `.agents/skills/` 優先於 `.gemini/skills/`** | **CLI**：漸進揭露＋ `/skills list`、`gemini skills list`<br>**Desktop**：UI 啟用 | **CLI**：Node.js 實作，目錄 Junction 可用（未本機實測）<br>**Desktop**：僅支援 UI 上傳 `SKILL.md` 或 zip，無本地連結概念 | 官方文件（未本機實測） |
| **WorkBuddy** | **未確認原生支援**（多透過 `npx skills` 等跨工具器橋接至 `.workbuddy/skills/`） | `.workbuddy/skills/` | `~/.workbuddy/skills/`（部分版本 `~/.workbuddy-ai/skills/`） | 專案 `.workbuddy/skills/` > 全局 `~/.workbuddy/skills/` | 漸進揭露（`SKILL.md` 中繼資料）＋任務比對啟用 | 未本機運行時實測；跨工具橋接建議預設 `copy` 或將目錄 Junction 掛入 `.workbuddy/skills/` | 官方文件＋本機目錄存在性檢查（未 CLI 實測） |

---

## 2. 本機實測紀錄（Windows）

於臨時隔離目錄（倉外，含 `.git` 標記）建立兩個探針技能與一組衝突對照，驗證實際 CLI 行為：
- `probe-direct`：實體目錄 `<tmp>/proj/.agents/skills/probe-direct/SKILL.md`
- `probe-junction`：Windows NTFS Directory Junction `<tmp>/proj/.agents/skills/probe-junction` → `<tmp>/ext-skill`（含實體 `SKILL.md`）
- `probe-conflict`（OpenCode 專用）：同時在 `<tmp>/proj/.agents/skills/probe-conflict/` 與 `<tmp>/proj/.opencode/skills/probe-conflict/` 放同名技能，不同 `description`

### 實測結果
1. **OpenCode (`1.15.5`)** — 執行 `opencode debug skill --pure`：
   - `probe-direct`：**發現**（`<tmp>/proj/.agents/skills/probe-direct/SKILL.md`）
   - `probe-junction`：**發現**（`<tmp>/proj/.agents/skills/probe-junction/SKILL.md`）
   - `~/.agents/skills/*`：**全數發現**
   - `probe-conflict`：**`.agents/skills` 版本勝出**（回報 `FROM_AGENTS_DIR`，覆寫同層 `.opencode/skills`）
2. **Codex CLI (`0.137.0`)** — 執行 `codex debug prompt-input`：
   - `probe-direct`：**發現**
   - `probe-junction`：**發現**，且輸出路徑已解析為真實目標 `<tmp>/ext-skill/SKILL.md`
   - `~/.agents/skills/*`：**全數發現**，且專案級 `.agents/skills` 條目排在全局 `~/.agents/skills` 之前
3. **Google Antigravity（當前運行環境）**：
   - 全局 `~/.agents/skills/*` 與 `~/.gemini/config/skills/*`（後者全數為 NTFS Directory Junction）皆已於會話啟動時載入 `<skills>` 清單。
   - 專案級 `.agents/skills/*/SKILL.md` 依內建 `agy-customizations` 規格由 CWD 向上至倉根探索，優先於全局。

---

## 3. 關鍵共通規律與差異

1. **`.agents/skills` 已成為跨 Harness 專案級事實標準**：
   - 9 家中有 **7 家**（Antigravity、Codex、OpenCode、ZCode、Pi、DeepSeek Harness、MiniMax Code）以及 **Gemini CLI** 均支援專案級 `.agents/skills/<name>/SKILL.md`。
   - 僅 **WorkBuddy**（原生只保證 `.workbuddy/skills/`）與 **Gemini Desktop 消費版 App**（純 UI 上傳）不走本地 `.agents/skills/`。
2. **優先級分歧（同層 `.agents/skills` vs 原生目錄）**：
   - 所有支援專案級的 harness 一致遵循 **專案 > 全局 > 內建**。
   - 但在**專案同層**與原生目錄衝突時方向相反：
     - **`.agents/skills` 優先**：OpenCode（本機實測）、Gemini CLI（官方規格）。
     - **原生目錄優先**：DeepSeek Harness（`.dsh/skills` Rank 100 > `.agents/skills` Rank 200）。
     - **Antigravity**：`.agents/skills/` 即其原生專案路徑，無雙目錄衝突。
3. **兩個實務地雷**：
   - **單層深度限制**：DeepSeek Harness 嚴格只掃一層（`<root>/<name>/SKILL.md`），不支援巢狀分類子目錄；統一採扁平 `<skills-root>/<skill-name>/SKILL.md` 最安全。
   - **Windows 連結策略**：多數 harness（Codex、MiniMax Code 等）**禁止對單檔 `SKILL.md` 建符號連結**，但普遍相容**目錄級 NTFS Junction**（無須系統管理員權限或開發者模式）；Codex 新版沙箱在跨路徑重解析點偶有限制，需保留 `--mode copy` 退路。
   - **信任門檻**：Pi 對專案級 `.agents/skills` 要求先信任專案（trusted project）才會載入，CI 或自動化文件需提醒使用者。

---

## 4. 對 `siltloop` Adapter 架構的建議

目前 `siltloop` 已於 [antigravity.mjs](../../src/adapters/antigravity.mjs) 實作專案級 `scope === "project"` 寫入 `<projectRoot>/.agents/skills/<name>`。基於本次調研，建議後續 M1/M2 adapter 設計如下：

1. **將專案級 `.agents/skills/` 定為跨 Harness 共享層（Canonical Project Skill Target）**
   - 對 **Antigravity、Codex、OpenCode、ZCode、Pi、DeepSeek Harness、MiniMax Code、Gemini CLI** 等共用 `.agents/skills/` 的 harness，技能（`kind: "skill"`）在 `--scope project` 下統一落點於 `<projectRoot>/.agents/skills/<skill-name>/`（單層扁平結構，`SKILL.md` 保持實體檔）。
   - 多個相容 harness 同機共用同一專案時，只需安裝一次到 `.agents/skills/`，避免在 `.opencode/skills/`、`.zcode/skills/`、`.dsh/skills/` 製造多份重複副本與優先級打架。
2. **鎖檔與衝突治理（避免多 Adapter 互踩）**
   - 專案級鎖檔 `.agents/.siltloop-lock.json` 應允許「跨 harness 共享技能條目」（或以共享目標路徑去重），當使用者同時啟用 `antigravity` 與 `codex`/`opencode` 時，不應報 `ConflictError`，卸載時採參考計數（無任何 harness 引用才移除）。
3. **非 `.agents/skills` 原生陣營採 Adapter 特例映射**
   - **WorkBuddy**：`scope === "project"` 寫入 `<projectRoot>/.workbuddy/skills/<name>`，`scope === "user"` 寫入 `~/.workbuddy/skills/<name>`，且預設 `--mode copy`（在確認其對 Junction 相容前不強推連結）。
   - **Gemini Desktop（消費版 App）**：歸類為「不支援 CLI 自動落地」，`siltloop` 可提供匯出 zip／單檔清單輔助，而非直接寫入檔案系統；**Gemini CLI** 則獨立作為 CLI adapter（走 `.agents/skills/`）。
4. **預設連結模式與 Windows 退路**
   - `siltloop` 目前對技能預設採 **目錄級 Junction**（`mode: "junction"`）且保留 `--mode copy` 退路，與本機實測結果（Antigravity、OpenCode、Codex 皆通過目錄 Junction）完全吻合。
   - **永遠只連結技能目錄，絕不對單檔 `SKILL.md` 建符號連結**；若針對 Codex 沙箱環境出現重解析點受限，於 `doctor` 提示改用 `--mode copy`。
5. **Adapter 能力欄位擴充建議**
   - 在各 adapter 的 `capabilities` 新增宣告式欄位，讓 `planner` 與 `doctor` 能統一驅動而不是硬編碼：
     - `projectSkillsDir`: `".agents/skills"` | `".workbuddy/skills"` | `null`
     - `userSkillsDir`: `"~/.agents/skills"` | `"~/.gemini/config/skills"` | ...
     - `nativeVsAgentsPrecedence`: `"agents_first"` | `"native_first"` | `"same"` | `"native_only"`
     - `supportsJunction`: `true` | `false` | `"unverified"`
     - `maxSkillDepth`: `1`（對齊 DeepSeek Harness 的單層約束）
