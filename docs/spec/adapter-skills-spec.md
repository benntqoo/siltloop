# Adapter 技能落點、`capabilities` 與 M1/M2 範圍規格

- **狀態**：定案規格（本文件僅定案規格與契約，不含程式碼實作）
- **日期**：2026-12-31
- **依據調研**：[project-agents-skills-support.md](../research/project-agents-skills-support.md)
- **現行實作參照**：[antigravity.mjs](../../src/adapters/antigravity.mjs)、[index.mjs](../../src/adapters/index.mjs)

---

## 1. 定案決議（Decisions）

| 編號 | 決議主題 | 定案內容 | 依據／理由 |
|---|---|---|---|
| **D-SK1** | **沉澱技能主／輔落點** | 沉澱技能（`kind: "skill"`）以**專案級 `<projectRoot>/.agents/skills/<skill-name>/`**為主落點，全局 **`~/.agents/skills/<skill-name>/`** 為輔（跨專案共用時選用；Antigravity 用戶級另對應 `~/.gemini/config/skills/`）。目錄結構統一為**單層扁平**（`<skills-root>/<skill-name>/SKILL.md`），且 `SKILL.md` 必為實體檔案。 | 調研 9 家中有 7 家＋Gemini CLI 支援專案級 `.agents/skills/`；專案級可隨倉版控共享、優先於全局，單層結構兼容 DeepSeek Harness 的一層限制。 |
| **D-SK2** | **Gemini Desktop 排除兼容** | 消費版 **Gemini Desktop App**（網頁／桌面端 UI 上傳模式）屬非專案導向、無本地專案目錄自動探索機制，**明確排除於 `siltloop` 兼容清單之外**，不提供 adapter 亦不納入 M1/M2/後續排程。專案導向的 **Gemini CLI** 獨立建模、仍屬支援對象。 | 避免為無本地檔案系統契約的消費端 UI 維護脆弱包裝。 |
| **D-SK3** | **WorkBuddy 原生目錄 `copy`** | **WorkBuddy** 不走 `.agents/skills/`，其技能落點固定為原生目錄：專案 `<projectRoot>/.workbuddy/skills/<skill-name>/`、全局 `~/.workbuddy/skills/<skill-name>/`，且預設安裝模式強制為 **`mode: "copy"`**（不預設 junction）。 | 官方文件僅保證 `.workbuddy/skills/`，且尚未完成運行時 Junction 相容實測，採原生目錄＋實體複製最穩健。 |
| **D-SK4** | **跨 Harness 共享層與鎖檔去重** | 共用 `.agents/skills/` 的多個 harness（Antigravity、Codex、OpenCode、ZCode、Pi、DeepSeek Harness、MiniMax Code、Gemini CLI）在 `--scope project` 下共享同一目標路徑 `<projectRoot>/.agents/skills/<skill-name>/`。專案級鎖檔 `.agents/.siltloop-lock.json` 對共享技能採**目標路徑參考計數**：多 harness 引用同一技能不觸發 `ConflictError`，卸載時僅於引用歸零後才刪除磁碟目標。 | 避免同專案並用多個相容 harness 時在 `.opencode/skills/`、`.zcode/skills/`、`.dsh/skills/` 製造重複副本與同層優先級衝突。 |
| **D-SK5** | **Windows 連結與退路策略** | 已驗證支援 NTFS Directory Junction 的 harness（Antigravity、OpenCode、Codex）對技能預設採 **目錄級 Junction**（`defaultSkillMode: "junction"`）；**嚴禁對單檔 `SKILL.md` 建符號連結**。所有 adapter 一律保留 `--mode copy` 退路（因應 Codex 嚴格沙箱重解析點限制或特殊檔案系統）。 | 本機實測 Antigravity、OpenCode `1.15.5`、Codex `0.137.0` 皆通過目錄級 Junction；Codex 與 MiniMax Code 均明示單檔 symlink 不可用。 |

---

## 2. Adapter `capabilities` 欄位規格

### 2.1 欄位定義

在既有 `adapter.capabilities` 基礎上（`plugins`、`hookEvents`、`hookHandlerType`、`hookProtocol`、`skills`、`rulesUser`、`rulesProject`、`subagents`、`commands`、`mcp`、`skillPrecedence`），新增以下宣告式欄位，由 `planner` 與 `doctor` 統一讀取、避免各 adapter 散落硬編碼：

| 欄位名 | 型別 | 允許值／範例 | 語意與契約 |
|---|---|---|---|
| `projectSkillsDir` | `string \| null` | `".agents/skills"`、`".workbuddy/skills"`、`null` | 專案級（`--scope project`）技能落點相對路徑（相對於 `<projectRoot>`）；`null` 表示不支援專案級技能。 |
| `userSkillsDir` | `string \| null` | `"~/.agents/skills"`、`"~/.gemini/config/skills"`、`"~/.workbuddy/skills"` | 全局（`--scope user`）技能落點；作為跨專案輔助落點。 |
| `defaultSkillScope` | `"project" \| "user"` | `"project"`（預設） | 沉澱技能未顯式指定 `--scope` 時的建議預設層級；依 D-SK1 統一為 `"project"`，全局為輔。 |
| `nativeVsAgentsPrecedence` | `"same" \| "agents_first" \| "native_first" \| "native_only"` | 見下表 | 專案同層同時存在原生目錄與 `.agents/skills/` 時的覆寫順序，供 `doctor` 偵測潛在遮蔽衝突。 |
| `defaultSkillMode` | `"junction" \| "copy"` | `"junction"`（多數）／`"copy"`（WorkBuddy） | `--mode auto` 時安裝技能採用的預設落盤方式；呼叫端顯式傳 `--mode copy` 時永遠覆寫。 |
| `supportsJunction` | `boolean \| "unverified"` | `true`、`false`、`"unverified"` | Windows 目錄級 NTFS Junction 是否已驗證相容；`"unverified"` 時 `doctor` 可提示風險或改用 `copy`。 |
| `maxSkillDepth` | `number` | `1` | 允許的最大技能目錄深度（1 = `<skills-root>/<skill-name>/SKILL.md`）；全 adapter 統一守住 `1` 以相容 DeepSeek Harness。 |
| `requiresProjectTrust` | `boolean` | `false`（多數）／`true`（Pi） | 專案級技能是否須先經宿主信任專案才會載入；為 `true` 時 `install`／`doctor` 需輸出提醒。 |

### 2.2 各 Harness Adapter 規格矩陣

| Harness ID | 兼容狀態 | `projectSkillsDir` | `userSkillsDir` | `nativeVsAgentsPrecedence` | `defaultSkillMode` | `supportsJunction` | `maxSkillDepth` | `requiresProjectTrust` |
|---|---|---|---|---|---|---|---|---|
| `antigravity` | **已實作（M0）**；M1 補欄位、M2 補全組件 | `".agents/skills"` | `"~/.gemini/config/skills"`（亦讀 `~/.agents/skills`） | `"same"` | `"junction"` | `true`（實測） | `1` | `false` |
| `codex` | **納入 M2（技能層優先）** | `".agents/skills"` | `"~/.agents/skills"` | `"same"` | `"junction"` | `true`（實測；沙箱受限時退 `copy`） | `1` | `false` |
| `opencode` | **納入 M2（技能層優先）** | `".agents/skills"` | `"~/.agents/skills"` | `"agents_first"`（實測） | `"junction"` | `true`（實測） | `1` | `false` |
| `gemini-cli` | **納入 M2（技能層）** | `".agents/skills"` | `"~/.agents/skills"` | `"agents_first"` | `"junction"` | `"unverified"` | `1` | `false` |
| `workbuddy` | **納入 M2（特例：`copy`）** | `".workbuddy/skills"` | `"~/.workbuddy/skills"` | `"native_only"` | `"copy"` | `"unverified"` | `1` | `false` |
| `zcode` | **M3（完整插件＋技能）** | `".agents/skills"`（原生 `.zcode/skills` 併存） | `"~/.agents/skills"`（原生 `~/.zcode/skills`） | `"native_first"`（待實測確認） | `"junction"` | `"unverified"` | `1` | `false` |
| `minimax` | **M4（完整插件＋技能）** | `".agents/skills"`（原生 `.minimax/skills` 併存） | `"~/.agents/skills"`（原生 `~/.minimax/skills`） | `"native_first"`（待實測確認） | `"junction"` | `"unverified"` | `1` | `false` |
| `pi` | **後續規劃（M3+）** | `".agents/skills"` | `"~/.agents/skills"` | `"native_first"`（待實測確認） | `"junction"` | `"unverified"` | `1` | `true` |
| `deepseek` (`dsh`) | **後續規劃（M3+）** | `".agents/skills"`（Rank 200；`.dsh/skills` Rank 100） | `"~/.agents/skills"`（Rank 500） | `"native_first"` | `"junction"` | `"unverified"` | `1` | `false` |
| **Gemini Desktop**（消費版 App） | **明確排除（D-SK2）** | `null`（不適用） | `null`（UI 上傳） | — | — | — | — | — |

---

## 3. M1 / M2 範圍更新

> 本節依據定案 D-SK1 至 D-SK5，更新 `siltloop` 的 M1 與 M2 交付範圍與退出閘門。

### 3.1 M1：核心安裝器硬要求＋專案級共享技能契約

**保留既有 M1 核心範圍**：
- 宿主進程／句柄偵測（`src/core/host-detect.mjs`）
- `fs-ops.mjs`／`planner.mjs` 的 `EPERM`/`EBUSY` 逐檔原子熱更新與單檔失敗回滾
- Adapter 多源動態探測＋`doctor` 先報告＋`cwd` 無關 `bin` 入口回歸

**本定案新增之 M1 範圍**：
1. **`capabilities` 契約擴充**：於 `src/adapters/antigravity.mjs` 補齊 §2.1 全部新欄位，並在 `tests/installer-adapters.test.mjs` 建立契約斷言（所有註冊 adapter 必宣告 `projectSkillsDir`、`userSkillsDir`、`defaultSkillScope`、`nativeVsAgentsPrecedence`、`defaultSkillMode`、`supportsJunction`、`maxSkillDepth`、`requiresProjectTrust`）。
2. **鎖檔共享目標參考計數**：擴充 `src/core/lockfile.mjs` 與 `src/core/planner.mjs`，使專案級 `.agents/.siltloop-lock.json` 允許不同 harness 共用同一 `<projectRoot>/.agents/skills/<name>/` 目標路徑（不報 `ConflictError`），卸載單一 harness 時僅移除其引用，待無任何 harness 引用該路徑時才移除實體目錄或 Junction。
3. **`planner` 驅動落點與預設模式**：`planner` 依 `adapter.capabilities`（`projectSkillsDir`、`userSkillsDir`、`defaultSkillMode`）決定技能安裝路徑與 `--mode auto` 行為，保留 `--scope project|user` 與 `--mode copy|junction` 顯式覆寫。
4. **`doctor` 技能結構守衛**：新增檢查項——確認已安裝技能符合 `maxSkillDepth === 1`、`SKILL.md` 為實體檔案（非單檔 symlink）；當 `nativeVsAgentsPrecedence === "native_first"` 且原生目錄存在同名技能時輸出遮蔽警告；當 `requiresProjectTrust === true` 時輸出專案信任提醒。

**M1 退出閘門（增補）**：
- 既有 M1 閘門（`EPERM`/`EBUSY` 單測＋E2E＋不關 Antigravity 實機熱更新）全數通過。
- 新增沙箱 E2E 驗證：兩個共享 `.agents/skills/` 的模擬 adapter 依序安裝同一技能零衝突；卸載其一後磁碟目標保留；卸載第二個後磁碟目標乾淨移除。

### 3.2 M2：Antigravity 全組件補齊＋首批多 Harness 技能 Adapter 落地

**保留既有 M2 範圍**：
- `antigravity` adapter 補齊全部自研組件：`project-guardrails`、`skill-forge`、`doc-protocol`、`cross-review` 與 4 個 `subagents`。

**本定案新增／調整之 M2 範圍**：
1. **沉澱技能主／輔落點落地**：`skill-forge` 相關文件與 `siltloop` 技能安裝說明對齊 D-SK1——專案沉澱技能預設落於 `<projectRoot>/.agents/skills/`，跨專案通用技能輔助落於 `~/.agents/skills/`。
2. **首批跨 Harness 技能 Adapter（純技能／共享層）**：
   - 優先新增 **`codex`**、**`opencode`**（兩者皆已完成本機 CLI 與 NTFS Junction 實測）與 **`gemini-cli`**，共享 `.agents/skills/`（專案）與 `~/.agents/skills/`（全局），預設 `junction`、保留 `--mode copy`。
   - 新增 **`workbuddy`** adapter（依 D-SK3 走 `.workbuddy/skills/` / `~/.workbuddy/skills/`，預設強制 `mode: "copy"`）。
3. **明確排除項**：不實作消費版 **Gemini Desktop App** adapter（依 D-SK2）。
4. **後續銜接（M3 / M4）**：`zcode`（M3）與 `minimax`（M4）完整插件／鉤子 adapter 的技能層直接復用本規格的 `.agents/skills/` 共享契約與 §2.1 `capabilities` 欄位；`pi` 與 `deepseek` (`dsh`) 列入 M3+ 技能 adapter 候選。

**M2 退出閘門（增補）**：
- Antigravity 實機新會話驗收全組件（既有閘門）。
- 本機實機以 `siltloop install --scope project` 同時安裝至 `antigravity`、`codex`、`opencode`：`<projectRoot>/.agents/skills/` 僅存單份技能目錄（Junction），`codex debug prompt-input` 與 `opencode debug skill --pure` 皆可發現；`workbuddy` 以 `copy` 獨立落盤於 `.workbuddy/skills/` 且不污染 `.agents/skills/`。
- `npm test`（含 `tests/deident-guard.test.mjs`、`tests/docs-install-claims.test.mjs`）、`npm run check:links`、`npm run check:tarball` 全綠。
