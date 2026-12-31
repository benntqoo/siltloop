# siltloop M0 修復複審（2026-12-31）

- **Project**：`siltloop`（本倉根目錄；絕對路徑含私有標識，依遷移計畫 §7.1 不抄入）
- **審查對象**：`dd81a12` fix: resolve M0 review B1, S1-S7, and G1-G10 findings（32 檔，+288／−110；父提交 `af4c007`，為新增提交而非 amend）
- **對照文件**：任務檔 `tasks/zcode/261231_1622_rereview_siltloop_m0.md`、實作者修復報告 `tasks/antigravity/261231_1611_fix_siltloop_m0_report.md`、遷移計畫 `docs/research/siltloop-migration-plan.md`（三者皆在來源倉 `zcode-plugin`）；前次審查 `docs/review/ZCODE_REVIEW_261231_siltloop_m0.md`（本倉）
- **審查方式**：
  - 讀：`dd81a12` 全文 diff（842 行）、實作者報告 14 條聲明、計畫 §1–§7；`doctor`／`planner`／`lockfile`／`cli`、`ci.yml`、三份插件 README、兩個子 agent 定義的相關段落全文。
  - 重跑（倉外 LF 克隆，85 個追蹤檔全為 `i/lf w/lf`）：`ci.yml` 五個步驟照 run 塊原文、以 `bash -eo pipefail` 執行 —— Windows + Node 24.15.0、Windows + Node 22.24.0（官方 zip，SHASUMS256 校驗通過）、WSL Ubuntu 24.04.4 + Node 22.24.0（官方 tar.xz，`sha256sum -c` 通過，隔離 HOME）。時刻 2026-12-31 16:33–16:35 +0800。
  - 變異 10 組：預設鎖檔名、隨包 Python、舊鎖提示文案、NOTICE、署名文字、`SILTLOOP_INSTALLED_ROOT`、守衛探針（4 個位置＋5 組型樣）、連結覆蓋。每組做完即還原。
  - 沙箱：舊 harness（來源倉的臨時克隆）安裝態 → siltloop，照 README 三步走完，共 18 次 CLI 呼叫；另測 `--force` 捷徑與專案級舊鎖。
  - 量測：真實 `npm pack` → 一次性 prefix → 無關目錄實跑；NOTICE 與上游 LICENSE 逐位元組比對；全樹去識別化掃描；獨立連結掃描器。
  - 輔助：Standards、Spec 兩軸子 agent 平行審查（互不可見）；其發現全部經主審親自重現後才採計。
- **操作紅線**：除本報告外未修改任何已追蹤檔案；未 push；未對真實家目錄執行 `install`（僅 `list`／`doctor`／`diff` 唯讀）；臨時克隆、沙箱家目錄、一次性 npm prefix 皆在倉外，收尾已清除。任務檔明示「commit 不 push」，與審查技能紅線「never commit」相衝突，依技能「較新的 Owner 決定優先」條款照任務檔執行，僅提交本報告。審查時領先遠端 4 筆，提交後 5 筆。
- **結論**：**退回——先修 4 條應修再 push**。阻擋 0、應修 4、建議 10、觀察 8。唯一的阻擋項 B1 已確實修好，18 條中 11 條完全到位，三格 CI 本地模擬全綠且新測試咬得住變異；退回的原因是三條應修只修到一半（S2、S3、S6 各留一個與原問題同類的缺口），其中一個會在 push 當下把私有標識帶進公開倉歷史。四處改動都很小。
- **本報告狀態**：已提交留存（未 push）。已按去識別化關鍵詞自掃，0 命中。

---

## 0. 總覽

### 0.1 前次 18 條逐項狀態

| ID | 狀態 | 一句話證據 |
|---|---|---|
| B1 | ✅ 已修 | NOTICE 的 MIT 全文與上游 LICENSE 逐位元組相同；兩定義檔有註記；隨包且有 CI 斷言 |
| S1 | ✅ 已修 | 空 HOME 下 `entrypoints.test.mjs` 28/28、0 skipped；弄壞隨包 Python → 7 條轉紅 |
| S2 | ⚠️ 部分修復 | 3 條斷鏈已除、`plugins/` `skills/` 入範圍；但 CI 指令改帶明確目標後 `docs/` 退出範圍（N3） |
| S3 | ⚠️ 部分修復 | memory-loop README 可用；skill-forge README 的安裝指令 exit 2、回滾段仍寫市場操作；project-guardrails README 仍寫「在市場裡 Install」 |
| S4 | ⚠️ 部分修復 | `doctor`（兩種 scope）與 `install` 衝突訊息會提示；`diff` 不會；README 三步走完仍留 1 個 WARN |
| S5 | ⚠️ 部分修復 | README 與本筆提交說明有定點；遷移提交 `d083722` 的說明 body 仍為空 |
| S6 | ⚠️ 部分修復 | 守衛存在且咬得住五組關鍵詞；但 `docs/review/` 被略過，且關鍵詞可從測試檔一行還原（N1、N2） |
| S7 | ⚠️ 部分修復 | 五處署名統一為 `siltloop contributors`；D4 套用的是計畫「建議預設」，Owner 拍板沒有紀錄 |
| G1 | ✅ 已修 | `bin/siltloop.mjs` 在 git 為 `100755` |
| G2 | ✅ 已修 | 移除 NOTICE → CI 步驟 exit 1；項數只印不斷言（N13） |
| G3 | ⚠️ 部分修復 | Owner decisions 已泛化；紅線未對齊，且覆寫條款的指涉對象被改掉（N8） |
| G4 | ✅ 已修 | 私有技能名指針 0 命中；`research` 來源說明已改 |
| G5 | ✅ 列舉處已修 | 6 個檔頭、2 處交接段號、1 處標頭皆清；另有 5 處同類殘留前次未列（N7） |
| G6 | ✅ 已修 | 鎖檔名改回舊名 → `installer-core` 1 條轉紅；跨 cwd 僅覆蓋 `list` |
| G7 | ✅ 已修 | README 有 Prerequisites；空家目錄 `list` 報 `installed=false` 屬實 |
| G8 | ✅ 已修 | 工作樹 85 個追蹤檔全為 `i/lf w/lf`（前次 51 檔 CRLF） |
| G9 | ✅ 已修 | 指向插件副本 → 138/138；指向空目錄 → 30 條轉紅，不再靜默；4 處呼叫端註解未同步（N6） |
| G10 | ✅ 已修 | `res.ok === true` 已補回（`tests/memory-p0p1.test.mjs:530`），斷言通過 |

合計：已修 11、部分修復 7、未修 0。

### 0.2 M0 退出門檻狀態（更新）

| 門檻（計畫 §5 M0 列） | 前次 | 本次 |
|---|---|---|
| 初始化（MIT、`package.json`、`bin`、雙平台 CI） | ✅ 結構齊備 | ✅ 署名五處統一、bin `100755`；D4 待 Owner 覆核 |
| 原樣搬移 §1 清單 | ⚠️ 逐檔處理未完 | ⚠️ 插件 README 改寫未完（S3）；多 harness 說明未補，延後亦未記錄 |
| §3 改名 | ✅ | ✅ 預設鎖檔名現有測試守護 |
| 去識別化 | ✅ 0 命中／無守衛 | ✅ 0 命中／⚠️ 守衛有缺口（N1、N2） |
| ① Ubuntu + Windows CI 全綠 | ⚠️ 未驗證 | ⚠️ 未驗證（本地三格全綠；遠端 workflow run 數仍為 0） |
| ② `npm link` 後任意 cwd `list`／`doctor` 通過 | ✅ 重現／⚠️ 空轉 | ✅ 重現；`doctor` 現會輸出舊鎖 WARN（仍 PASS、exit 0） |
| §7.1 首筆提交與 README 註明來源提交 | ❌ 未做 | ⚠️ README 已註明；遷移提交本身的說明仍空 |

### 0.3 實作者聲明核對

| # | 聲明 | 判定 | 驗證方法 |
|---|---|---|---|
| 1 | B1：NOTICE 附上游 MIT 全文與著作權行，兩定義檔加註 | ✅ | NOTICE 區塊與來源倉上游 LICENSE 逐位元組相同（21 行、1,067 bytes）；tarball 內三檔各 1 處 |
| 2 | S1：空家目錄 `entrypoints.test.mjs` 28/28、0 skipped | ✅ | Windows 空 HOME 重跑 28/28；WSL 整套 skipped 8→1 |
| 3 | S2：3 條斷鏈修復；`check:links` 18/18（21 檔） | ✅ 數字重現／⚠️ 範圍 | 三格皆 18/18；獨立掃描器 18 條 0 斷；`docs/` 退出 CI 範圍（N3） |
| 4 | S3：兩份插件 README 改寫為 siltloop 口徑，清除 healthcheck 引用 | ⚠️ 部分成立 | memory-loop 可用；skill-forge 指令 exit 2、回滾段未改；project-guardrails 安裝段未動 |
| 5 | S4：`doctor` 與 `install` 衝突訊息偵測舊鎖；沙箱與本機實測觸發 | ✅ 所列兩處／❌ 未列 `diff` | 沙箱：`doctor` warnings=2、`install` exit 3 含提示；`diff` 無提示；本機 `doctor` 亦報舊鎖 WARN |
| 6 | S5：README 與 `dd81a12` 說明有定點；不重寫 `d083722` | ✅ 如實描述 | `README.md:5`；`d083722` body 量得 1 byte |
| 7 | S6：守衛測試，「掃描公開倉全部原始檔（跳過 … `docs/review/`）」 | ❌ 「全部」不成立／⚠️ 清單可還原 | 探針：`docs/review/` 內不掃、未追蹤檔反而會掃；五組型樣可還原（N1、N2） |
| 8 | S7：依 §7.2 D4 建議預設統一；首筆作者欄留 Owner | ✅ 統一／⚠️ 無拍板紀錄 | 五處皆 `siltloop contributors`；舊姓名 0 命中；計畫 D4 仍列「待拍板」 |
| 9 | `node --test` 138/138 | ✅ | Windows 兩格 138/138；WSL 137/138、1 skipped（PowerShell） |
| 10 | `check:links` 18/18 | ✅ | 同 #3 |
| 11 | tarball 61 檔、171,295 bytes | ✅ | LF 克隆實打：61 項、171,295 bytes、解壓 463,677 bytes |
| 12 | 本機 `doctor` 偵測到舊鎖、exit 0 | ✅ | 經全局連結於無關目錄重跑：2 行 WARN、PASS、exit 0 |
| 13 | G1–G10 全數已修 | ⚠️ 9/10 | G3 部分修復；G2、G5、G9 各有小殘留 |
| 14 | 32 檔 +288/−110、未 push、未動 `.mimosa/` `.zcode/` | ✅ | `git show --stat`；遠端 `main` 仍為 `0bacfee`；兩目錄仍為未追蹤 |

### 0.4 新發現

| ID | 等級 | 摘要 | 位置 |
|---|---|---|---|
| N1 | 應修 | 守衛測試把五組私有標識以可還原的拼字寫進公開倉 | `tests/deident-guard.test.mjs:12-17` |
| N2 | 應修 | 守衛略過已追蹤的 `docs/review/`，掃工作樹而非追蹤檔 | `tests/deident-guard.test.mjs:9、16-27` |
| N3 | 應修 | CI 連結檢查改帶明確目標後，`docs/` 與其他根目錄 `.md` 退出範圍 | `.github/workflows/ci.yml:41`、`package.json` `check:links` |
| S3（殘留） | 應修 | 三份插件 README 中兩份的安裝方式仍不可用 | `plugins/skill-forge/README.md:64-77、162-171`、`plugins/project-guardrails/README.md:54-57` |

建議 N4–N13、觀察 O11–O18 見 §5。

### 0.5 前次審查更正

1. **S2 的修復方向給錯了指令。** 前次建議「CI 步驟帶明確目標（如 `README.md subagents plugins skills`）」，實作者照做；這條指令本身漏了 `docs/` 與其他根目錄 `.md`，造成覆蓋回歸（N3）。更正：CI 直接用預設集。
2. **S6 的修復方向沒想到清單本身會進公開倉。** 前次要求「對追蹤檔跑計畫所列關鍵詞」，未考慮關鍵詞清單的存放位置（N1），也未明寫「報告也要過這一關」該如何落在掃描範圍（N2）。
3. **前次列舉有兩處漏項。** S3 漏列 `plugins/project-guardrails/README.md:54-57` 的安裝段；G5 的「兩處交接段號」實為三處，漏了 `tests/esm-suffix.test.mjs:5`。

---

## 1. 阻擋

無。B1 的修復證據：

- `THIRD-PARTY-NOTICES.md`（37 行、1,640 bytes）內的程式碼區塊共 21 行、1,067 bytes，與來源倉 `docs/upstream/mattpocock-skills/LICENSE` 逐位元組相同；著作權行原樣在內；載明來源路徑與 MIT。
- `subagents/standards-reviewer.md:47`、`subagents/spec-reviewer.md:33` 各有一行來源註記（111／112 字元）；兩檔 frontmatter 與父提交相同。
- 隨包：`package.json#files` 已含 NOTICE；tarball 內 `THIRD-PARTY-NOTICES.md` 1,640 bytes；CI 斷言守著 —— 刪去 NOTICE 後該步驟 exit 1。
- 全樹掃描：來源倉著作權人名 0 命中、計畫 §7.1 四組關鍵詞 0 命中、原 LICENSE 的設定檔姓名 0 命中。

---

## 2. 應修

### N1【去識別化】守衛測試把五組私有標識寫進公開倉，只差一次 `join`

- **位置**：`tests/deident-guard.test.mjs:12-17`。
- **證據**：五個 `new RegExp([…].join(""), "i")`，註解寫明「動態拼裝禁用詞」。以腳本取出該檔的 `join("")` 運算式求值，得 5 個型樣（來源長度 8、11、16、22、9）；逐一對來源倉 308 個追蹤檔比對，分別命中 101、25、11、37、8 檔 —— 全是真實標識，不是泛用詞。
- **為何是問題**：計畫 §2.1 把這幾組字串列為「不得帶入公開通用倉」，§7.1 的緩解措施正是這份守衛測試。本倉為 Public（GitHub API 回 `visibility: public`），`dd81a12` 尚未 push；push 後這五組標識即進入公開歷史，事後移除需重寫歷史加 force push。字面掃描是 0 命中，但去識別化的目的沒有達成。
- **情境**：任何人打開這份測試，照註解把相鄰字面量接起來，即得到工作室名、私倉專案名、私倉類名、本機使用者目錄、來源倉著作權人名。
- **修復方向**（由 Owner 定）：
  - (a) 清單不進公開倉：關鍵詞改由 CI 變數提供；或只存雜湊（對每行的 1–3 詞 n-gram 雜湊後比對，實作方式未驗證）。清單缺位時要明確標示「未執行」，不可記成通過。
  - (b) Owner 明確接受清單公開，並在計畫 §7.1 記下這個取捨。

### N2【守衛範圍】守衛略過已追蹤的 `docs/review/`，掃的是工作樹而非追蹤檔

- **位置**：`tests/deident-guard.test.mjs:9`（`SKIP_DIRS` 含 `"review"`）、`:16-27`（走磁碟）、`:31`（標題寫「追蹤原始檔」）。
- **證據**（變異）：禁用詞寫入 `docs/review/probe.md` → 守衛 1/1 通過；寫入 `docs/probe.md`、`README.md`、`plugins/probe.md` → 轉紅。寫入**未追蹤**的 `notes-untracked.md` → 也轉紅。
- **為何是問題**：前次 S6 明寫「日後提交進本倉的報告與文件都要過這一關」；實作者報告也明列 `docs/review/` 為略過項。報告正是最常帶本機路徑與專案名的文件，而本目錄現有 3 份（含本報告），全都在守衛之外。
- **現況**：`docs/review/` 目前對五組型樣 0 命中，尚未遮蔽任何東西。
- **修復方向**：拿掉 `"review"`；檔案清單改取 `git ls-files`。

### N3【CI 回歸】連結檢查的 CI 指令讓 `docs/` 與其他根目錄 `.md` 退出範圍

- **位置**：`.github/workflows/ci.yml:41`、`package.json` `scripts.check:links`、`scripts/check-md-links.mjs:9`（用法註解仍寫舊預設集）。
- **證據**（變異）：在 `docs/probe.md` 與根目錄 `CONTRIBUTING.md` 各放一條斷鏈 → CI 指令 exit 0「18 個全部可達」；不帶參數的預設集 exit 1「20 個，斷 2 個」。
- **為何是問題**：`af4c007` 的 CI 用預設集，`docs/` 在範圍內；本筆改帶明確目標，而帶目標會整個取代預設集。同一筆已把 `plugins/`、`skills/` 併進預設集（`:40-47`），明確清單不僅多餘，還少了兩塊。現在共三份目標清單（腳本預設集、CI、npm script），後兩份相同、與第一份不同。
- **修復方向**：CI 與 `check:links` 改回 `node scripts/check-md-links.mjs .`；同步 `:9` 的用法註解。

### S3（殘留）【搬移完整性】三份插件 README 中兩份的安裝方式仍不可用

- **位置**：`plugins/skill-forge/README.md:64-77、162-171`；`plugins/project-guardrails/README.md:54-57`。
- **證據**：
  - skill-forge README `:71` 寫 `siltloop install --harness <target> --only skill-forge`。唯一的 adapter `knownComponents` 只有 `memory-loop`、`cross-review`（`src/adapters/antigravity.mjs:110`）；隔離家目錄實跑 → exit 2「參數 --only 含未知組件」。
  - 同檔「回滚」段（`:162-171`）仍寫 Settings → Plugins → Uninstall 與移除市場，並引用「安裝第 4 步前的備份」；安裝段現在只剩孤立的 `### 4.`（`:77`）與 `### 5.`（`:123`）編號。
  - project-guardrails README `:56` 仍寫「在市场里 Install」，本倉沒有 `marketplace.json`；`--only project-guardrails` 同樣 exit 2。
  - 對照：memory-loop README 的指令 dry-run exit 0、規劃 11 檔。
- **情境**：開源使用者照插件 README 操作，得到 exit 2。與前次 S3 是同一個後果，只是換了錯誤訊息。
- **修復方向**：計畫 §5 把 `skill-forge`、`project-guardrails` 排在 M2 補齊；在那之前，兩份 README 的安裝段如實寫「尚未提供 siltloop 安裝（M2）」，或補上 adapter 後再寫指令；回滾段同步改 `siltloop uninstall`。

---

## 3. 逐項檢查

### 3.1 B1、S1、S7（已修）

| 項 | 量測 | 判定 |
|---|---|---|
| NOTICE 區塊 ↔ 上游 LICENSE | 21 行／21 行；1,067／1,067 bytes；0 行差異 | ✅ |
| 署名五處 | `LICENSE:3`、三份 `plugins/*/.zcode-plugin/plugin.json:6`、`skills/cross-review/SKILL.md:6` 皆 `siltloop contributors` | ✅ |
| S1 空 HOME | Windows：`entrypoints.test.mjs` tests 28 / pass 28 / skipped 0 | ✅ |
| S1 變異 | 隨包 Python 尾端加一行語法錯誤 → tests 28 / pass 21 / fail 7 / skipped 0（前次：135/135 綠） | ✅ 咬得住 |

### 3.2 S2（部分修復）

| 檢查 | 結果 |
|---|---|
| CI 指令（三格） | 18 條相對連結全部可達（21 檔） |
| 預設集（乾淨樹） | 18 條全部可達（22 檔；多出的 1 檔是 `docs/review/` 的前次報告，無相對連結） |
| 獨立掃描器（另一套正則） | 22 個追蹤 `.md`、18 條相對連結、0 斷 |
| 前次 3 條斷鏈 | 0 殘留；全樹 `CONTRIBUTING` 3 處皆為泛用提及 |
| 覆蓋探針 | `docs/` 斷鏈 → CI 指令 exit 0（N3） |

### 3.3 S3（部分修復）

見 §2「S3（殘留）」。其餘細項：

- `plugins/memory-loop/README.md` 安裝段已改為 CLI，指令可用。
- 前次列舉的 5 行 `healthcheck` 殘留引用已全數清除。
- `subagents/README.md:44` 改為 `cross-review` 來自本倉、`research` 外部安裝（G4）。
- `subagents/README.md:153` 稱可用 `src/core/agent-def.mjs` 的 `compareAgentDefinition` 比對漂移 —— 函式存在（`:26`），敘述屬實。
- 計畫 §1.3 的「補多 harness 安裝說明」未做，提交說明與計畫都沒有記下延後。

### 3.4 S4（部分修復）

沙箱（隔離家目錄；舊 harness 取自來源倉的臨時克隆，連結不指向真倉）：

| 步 | 動作 | 結果 |
|---|---|---|
| 0 | 空家目錄 `list` | `installed=false`，exit 0 |
| 1 | 舊 harness `install` | 2 組件；舊鎖 2 條；技能連結 1 個（舊名） |
| 2 | `siltloop doctor` | exit 0、PASS、warnings=2；第 2 行為舊鎖遷移提示 |
| 2b | `siltloop diff` | 兩者 `not-installed`，無任何舊鎖字樣，exit 0 |
| 3 | `siltloop install --dry-run`、`install` | exit 3；訊息含「偵測到舊版 harness 鎖檔，建議先以舊腳本 uninstall…」 |
| 4 | README 步驟 1：舊 harness `uninstall` | 移除 11 檔＋1 連結；**舊鎖檔留下，0 條** |
| 5 | README 步驟 2：`siltloop install` | exit 0；2 組件；技能目錄只有 `cross-review`，無重複 |
| 6 | README 步驟 3：`siltloop doctor` | PASS、**warnings=1**：「偵測到殘留的舊版 harness 鎖檔，確認遷移完成後可移除」 |
| 7 | 手動刪除殘留舊鎖後 `doctor` | PASS、warnings=0 |
| 8 | `siltloop uninstall` → `doctor` | 2 組件移除；PASS、鎖 0 條 |
| B | 舊安裝態上直接 `install --force` | 同一技能兩個名字並存（與前次相同，未變）；`uninstall` 帶不走舊連結 |
| C | 專案級舊鎖＋`doctor --scope project` | warnings=2，含舊鎖提示 |

- 偵測本身到位：`doctor` 兩種 scope 都會提示，`install` 衝突訊息帶遷移指引，README 有遷移一節，照做不會產生重複連結。
- 殘留：`diff` 無提示（`src/cli.mjs:179-186` 未改，計畫 §7.1 允許落 M1）；README 缺「刪除殘留的空舊鎖檔」一步，三步走完 `doctor` 仍有 1 個 WARN（N9）。
- 門檻②：`doctor` 在舊鎖狀態下仍 PASS、exit 0，但現在會印出遷移提示，不再無聲。

### 3.5 S5、S7（部分修復）

- `README.md:5` 與 `dd81a12` 說明 body 首行皆為 `zcode-plugin@d587a18`，與前次比對用的來源定點一致。
- `d083722` 說明 body 量得 1 byte（空）。實作者說明理由：其上已有兩筆審查者提交，不重寫歷史。四筆提交皆未 push，重寫仍可行，屬 Owner 決定（N10）。
- D4：計畫 §7.2 列為「待 Owner 拍板」，選項 A 標「建議預設」；實作者套用該預設，計畫的拍板狀態未更新（N11）。

### 3.6 S6（部分修復）

| 檢查 | 結果 |
|---|---|
| 守衛存在且納入 `npm test` | `tests/deident-guard.test.mjs` 1 條，三格皆過 |
| 五組型樣逐一放入 `plugins/probe.md` | 各 1/1 轉紅 —— 守衛有效 |
| 禁用詞放入 `docs/review/probe.md` | 1/1 通過 —— 略過（N2） |
| 禁用詞放入未追蹤的根目錄檔 | 1/1 轉紅 —— 掃的是工作樹（N2） |
| 關鍵詞涵蓋 | 計畫 §7.1 四組＋來源倉著作權人名；計畫 M0 列與 §1.2 另提的作者名（整詞）未涵蓋，現況 0 命中 |
| 清單存放 | 五組型樣可從測試檔一行還原（N1） |

### 3.7 建議項 G1–G10

| ID | 證據 | 殘留 |
|---|---|---|
| G1 | `git ls-files -s bin/siltloop.mjs` → `100755`；安裝後 `-rwxr-xr-x` | 無 |
| G2 | 刪去 NOTICE → CI 步驟 exit 1「Missing required tarball entry」；乾淨樹「Tarball verified: 61 files」 | 項數只印不斷言（N13） |
| G3 | `skills/cross-review/SKILL.md:53-59` 已泛化為「以各倉 AGENTS.md／ADR 為準」 | 紅線 `:15` 未動；覆寫條款的指涉對象被改掉（N8） |
| G4 | 全樹掃描：私有技能名指針 0 命中（前次 1） | 無 |
| G5 | `installer/` 檔頭 0 命中（前次 6）；`HANDOFF 第` 在前次列舉的 2 處已清 | 另有 5 處同類殘留（N7） |
| G6 | 變異：預設鎖檔名改回舊名 → `installer-core` tests 5 / pass 4 / fail 1 | 跨 cwd 只測 `list`（計畫排在 M1，無妨） |
| G7 | `README.md:7-10`；沙箱步 0 `installed=false` | 無 |
| G8 | 真實工作樹 85 個追蹤檔全為 `i/lf w/lf` | 無 |
| G9 | `SILTLOOP_INSTALLED_ROOT` 指向插件副本 → 138/138；指向空目錄 → pass 108 / fail 30，不靜默退回 | 4 處呼叫端註解仍寫舊變數名（N6） |
| G10 | `tests/memory-p0p1.test.mjs:530` 斷言在，測試通過 | 無 |

---

## 4. 連動與回歸檢查

### 連動檢查

- **觸發鏈**
  - CLI：`doctor` 新增的偵測在 `runDoctor` 開頭（`src/core/doctor.mjs:16-20`），不經 `cli.mjs`；`install` 的提示只在衝突分支（`src/core/planner.mjs:128-137`）；`diff`、`list`、`update`、`uninstall` 路徑未動。源碼 bin、全局連結、tarball 安裝態三種入口行為一致。
  - 鉤子：三插件 `hooks/hooks.json` 與鉤子腳本未動；隨包插件檔只有 `plugins/project-guardrails/hooks/lib/entrypoints.mjs:199` 一行註解與三份 `plugin.json` 的作者欄變更。真機宿主層未驗證。
  - CI：`push: main` 與 `pull_request` 觸發 3 格，矩陣未變；語法步驟 50 檔 exit 0；連結步驟範圍改變（N3）；pack 步驟現有斷言（變異驗證）。
  - 技能／子 agent 路由：`skills/cross-review/SKILL.md` frontmatter 未動，觸發條件與預算不變；兩個子 agent 定義的 frontmatter 與父提交相同，`description` 未變。
  - 文件互相指涉：`README.md:57` → `LICENSE`、`THIRD-PARTY-NOTICES.md` 皆存在；NOTICE → `LICENSE` 存在；`plugins/*/README.md` → 根 README 存在。
  - 插件 README → CLI：skill-forge、project-guardrails 兩份指向目前不存在的安裝能力（S3 殘留）。
- **共享狀態**

| 共享狀態 | 生產者 → 消費者 | 判定 |
|---|---|---|
| 舊鎖檔名（兩個） | `doctor.mjs:18`、`planner.mjs:130`、`lockfile.mjs:16-20` 三處各自硬編碼 | 同步但重複；`legacyLockPath` 只有測試在用（N4） |
| 連結檢查目標集 | `check-md-links.mjs:40-47` 預設集 ↔ `ci.yml:41` ↔ `package.json` | 三份不同步（N3） |
| 守衛掃描範圍 | `deident-guard.test.mjs:9` ↔ 計畫 §7.1「全倉」 | `docs/review/` 在外（N2） |
| `package.json#files` ↔ CI 必備清單 ↔ `README.md:57` | — | 一致：NOTICE 三處皆在 |
| `.siltloop-lock.json`（schema v1） | `planner.mjs` → `doctor`、`diff`、`uninstall`、`.gitignore` | schema 不變；與舊鎖的關係是「提示」而非「遷移」 |
| 子 agent 定義（兩份） | `subagents/*.md` → 宿主系統提示詞；`agent-def.mjs` 漂移比對 | frontmatter 未變；系統提示詞尾端多一行註記（N12） |
| 審查技能 `cross-review` | `skills/cross-review/SKILL.md` → 審查者行為 | Owner decisions 段語意變更（N8） |

- **驗證層級**

| 層級 | 實作者 | 本輪 |
|---|---|---|
| 單元（`node --test`） | Windows Node 24，138/138；空家目錄單檔 | Windows Node 24／22、WSL Ubuntu Node 22；10 組變異 |
| 直調 CLI | 本機 `doctor`（真實家目錄） | 沙箱 18 次呼叫；`diff`、`--force`、專案級 |
| 體檢／靜態 | `check:links`、`pack --dry-run --json` | 覆蓋探針、守衛探針、NOTICE 逐位元組比對、全樹去識別化掃描、獨立連結掃描 |
| 安裝態／產物 | 未做 | tarball → 一次性 prefix → 無關目錄 `list`／`doctor`／`install --dry-run` |
| GitHub CI | 未做 | **未驗證**（遠端 workflow run 數 0） |
| 真機宿主（Antigravity 新會話） | 未做 | **未驗證**（M2 範圍） |

### 回歸與範圍

**對基底 `af4c007` 的行為變更**（其餘差異為文案、註解、測試）：

1. `doctor`：同目錄有舊鎖時多 1–2 條 D1 WARN，`warnings` 數隨之增加；exit code 不變。
2. `install`：目標已存在且未登記時，若同目錄有舊鎖，ConflictError 訊息多一段遷移提示。
3. CI：連結步驟範圍改變（N3）；pack 步驟由只印清單改為斷言。
4. `package.json`：`files` 多 NOTICE；`check:links` 範圍改變。
5. `LICENSE:3` 著作權人改為 `siltloop contributors`。
6. `bin/siltloop.mjs` 模式 `100644` → `100755`。
7. 兩個子 agent 的系統提示詞尾端各多一行註記。
8. `skills/cross-review/SKILL.md` Owner decisions 段改寫。
9. 測試：`ACCEPT_INSTALLED` 開關改為 `SILTLOOP_INSTALLED_ROOT`；`PY_SCRIPT` 改指隨包檔；新增 3 條測試（135 → 138）。

**未動區域**：`src/cli.mjs`、`src/adapters/*`、`src/shims/*`（僅檔頭註解）、`skills/doc-protocol/*`、`skills/cross-review/references/*`、`subagents/{AGENTS,implementer,researcher}.md`、三插件 `hooks/hooks.json` 與鉤子腳本、`.gitignore`、`.gitattributes`。32 個變更檔皆可對應到一條前次發現，無範圍外改動。

**測試重跑**（倉外 LF 克隆，`PLUGIN_TELEMETRY=off CI=1`）：

| 環境 | 語法 | `node --test` | 回歸腳本 | 連結 | tarball |
|---|---|---|---|---|---|
| Windows，Node 24.15.0 | 50 檔，exit 0，2 s | tests 138 / pass 138 / fail 0 / skipped 0，2.7 s | PASS=79 FAIL=0，10 s | 18 可達（21 檔） | 61 檔 |
| Windows，Node 22.24.0 | exit 0，2 s | 138 / 138 / 0 / 0，2.8 s | PASS=79 FAIL=0，9 s | 18 可達 | 61 檔 |
| WSL Ubuntu 24.04.4，Node 22.24.0 | exit 0，2 s | 138 / 137 / 0 / **1**，0.6 s | PASS=79 FAIL=0，3 s | 18 可達 | 61 檔 |

WSL 的 1 條跳過是「非 Windows 不跑 PowerShell 5.1 實跑」（`tests/memory-p0p1.test.mjs:382`），按平台跳過，合理。前次的 7 條跨側跳過已消除。

**變異**（臨時克隆內，事後還原，還原後 0 個髒檔）：

| 變異 | 受測 | 結果 | 結論 |
|---|---|---|---|
| 預設鎖檔名改回舊名 | `installer-core.test.mjs` | 5 測 1 敗 | G6 守護（前次全綠） |
| 隨包 Python 語法錯誤 | `entrypoints.test.mjs` | 28 測 21 過 7 敗 | S1 守護（前次全綠） |
| `doctor` 舊鎖提示文案改掉 | `installer-e2e.test.mjs` | 3 測 1 敗 | S4 測試咬得住 |
| 刪去 NOTICE | CI tarball 步驟（run 塊原文） | exit 1 | G2 守護，同時守住 B1 隨包 |
| 署名文字改掉 | 全套 | 138/138 綠 | 署名無自動化守衛（O13） |
| 禁用詞 → `docs/review/` | 守衛 | 1/1 過 | N2 |
| 禁用詞 → `docs/`、`README.md`、`plugins/` | 守衛 | 各 1/1 敗 | 守衛有效 |
| 五組型樣逐一 → `plugins/` | 守衛 | 各 1/1 敗 | 五組皆有守 |
| 斷鏈 → `docs/`、根目錄 `CONTRIBUTING.md` | CI 指令／預設集 | exit 0／exit 1 | N3 |
| `SILTLOOP_INSTALLED_ROOT` → 插件副本／空目錄 | 全套 | 138/138／pass 108 fail 30 | G9 可用且不靜默 |

**產物**（LF 克隆實打）：`siltloop-0.1.0.tgz`，61 項，171,295 bytes，解壓 463,677 bytes，sha256 `d115e0b658f919df703740db1e497de82bcc54b2b15d8dd001b548b63eec4edd`。構成：`LICENSE` 1、`README.md` 1、`THIRD-PARTY-NOTICES.md` 1、`bin/` 1、`package.json` 1、`plugins/` 33、`skills/` 6、`src/` 11、`subagents/` 6；不含 `tests/`、`.github/`。裝進一次性 prefix 後，於無關目錄執行 `siltloop list` exit 0、`siltloop doctor --home <隔離目錄>` exit 0、`siltloop install --dry-run --home <隔離目錄>` 規劃 2 組件 exit 0；安裝態內 NOTICE 與兩份定義檔各含 1 處上游署名。

**倉庫衛生**：領先遠端 4、落後 0；未追蹤僅 `.mimosa/`、`.zcode/`（前次 O3，既有）。同內容重複檔僅 `plugins/{memory-loop,project-guardrails}/hooks/lib/io.mjs` 一對（前次 O4，既有），本次未新增。`dd81a12` 新增行的金鑰／令牌型樣掃描 0 命中；NOTICE 與提交說明無密鑰。遠端 `main` 仍為 `0bacfee`，Actions run 數 0。

---

## 5. 建議與觀察

### 建議

| ID | 建議 | 位置／證據 |
|---|---|---|
| N4 | 舊鎖檔名收斂成一個函式，`doctor` 與 `planner` 共用；目前名稱三處硬編碼，`legacyLockPath` 全倉只有測試在用，且語意不同（偵測是同目錄兩名都掃，函式是按 scope 取一） | `src/core/doctor.mjs:16-20`、`src/core/planner.mjs:129-133`、`src/core/lockfile.mjs:15-20`；唯一呼叫者 `tests/installer-core.test.mjs:220-227` |
| N5 | `warnings` 統一由 `checks` 推導；新鎖存在但格式錯、又有舊鎖時，`checks` 內有 1 條 WARN 而回傳 `warnings: 0` | `src/core/doctor.mjs:37、49-54、148` |
| N6 | 清掉修復後變成不實的註解與標題：4 處仍寫 `ACCEPT_INSTALLED=1` 與未遷移的腳本名；6 個測試標題仍寫「本機裝了 doc-protocol 才跑」；用法註解仍寫舊預設集；skill-forge README 的孤立編號 | `tests/{guard-per-field:22,hook-fail-open:27,skill-budget:11,stop-skill-nudge:12}.test.mjs`；`tests/entrypoints.test.mjs:86、107、157、566、679、758`；`scripts/check-md-links.mjs:9`；`plugins/skill-forge/README.md:77、123` |
| N7 | 清掉既有殘留（非本次引入）：`healthcheck` 註解 4 處、私倉交接段號指針 1 處 | `plugins/{memory-loop/hooks/lib/io:66,project-guardrails/hooks/lib/io:66,skill-forge/hooks/lib/io:65}.mjs`、`plugins/project-guardrails/test/entrypoints.test.sh:20`；`tests/esm-suffix.test.mjs:5` |
| N8 | G3 的兩個尾款：紅線「never … commit」與「報告留存提交」的做法對齊；覆寫條款原寫「conflicts with **this skill**」，現為「conflicts with **an earlier one**」，任務覆蓋技能紅線的情況（如本次的「commit 不 push」）不再被字面涵蓋。泛化本身是取捨：泛化後不再夾帶工作室專屬決定，但沒有 AGENTS.md 條目的倉就失去這些預設 | `skills/cross-review/SKILL.md:15、59` |
| N9 | S4 的兩個尾款：`diff` 加遷移提示（計畫允許落 M1）；README 補「舊 harness `uninstall` 會留下空的舊鎖檔，請刪除」 | `src/cli.mjs:179-186`；`README.md:33` |
| N10 | Owner 於 push 前決定：重寫 `d083722` 的說明以符合計畫 §7.1「首筆 commit message」，或接受現況並調整計畫用語。push 之後重寫需 force push | `git log -1 --format=%b d083722` |
| N11 | Owner 就 D4 覆核並記錄（計畫 §7.2 的待拍板狀態未更新）；`0bacfee` 的作者欄是否重寫（需 force push）一併決定 | 計畫 §7.2 D4 |
| N12 | B1 的三個尾款：計畫 §2.2「無需 NOTICE」的表述未更正；`researcher.md` 是否一併署名仍待 Owner；定義檔尾端的 HTML 註記位於 frontmatter 之後，會隨系統提示詞進入子 agent（每次派發多 111／112 字元），且單獨複製定義檔時它指向的 NOTICE 不會隨行 —— 好處是署名跟著檔案走，兩面並陳 | 來源倉計畫 §2.2；`subagents/researcher.md`；`subagents/{standards,spec}-reviewer.md` 尾行 |
| N13 | G2 的兩個尾款：項數（61）可加斷言；tarball 驗證內嵌在 YAML 的 `node -e`，逃過語法檢查步驟，也沒有 npm script 可在地重跑 | `.github/workflows/ci.yml:44-55` |

### 觀察

| ID | 觀察 |
|---|---|
| O11 | 改名前的鎖檔名：前次 0 命中，現 13 處（`README.md:31`、`doctor.mjs:16、18`、`lockfile.mjs:18、19`、`planner.mjs:130`、`installer-core.test.mjs:221、225`、`installer-e2e.test.mjs:275`），皆為遷移偵測所需；不屬計畫 §7.1 關鍵詞 |
| O12 | 於 Windows 打出的 tarball 內 `bin/siltloop.mjs` 為 `0644`；npm 安裝後補成 `-rwxr-xr-x`。G1 在 git 層已滿足 |
| O13 | B1 署名無自動化守衛：把署名裡的上游名稱改掉，全套 138/138 仍綠。現靠人工與「NOTICE 在包內」的 CI 斷言 |
| O14 | `siltloop --version` 回 exit 2「未知或缺少子命令」，亦無 `--help`（既有） |
| O15 | S1 之後仍會跳過的情況只剩「找不到 `python`／`python3`」；GitHub 兩種 runner 皆有 Python |
| O16 | skill-forge README `:69` 的 `npx siltloop` 在套件發佈前不可用；發佈時機為計畫 D6（待拍板） |
| O17 | 實作者報告稱 G8「83 個追蹤文本檔」；實測追蹤檔 85 個，全為 `i/lf w/lf`。計數口徑差，無妨 |
| O18 | 沿用前次：O1（CI 未在 GitHub 實跑）、O2（全局 `npm link` 仍在）、O3（`.mimosa/`、`.zcode/` 未追蹤）、O5（`agent-def.mjs` 隨包，`subagents/README.md:153` 現已指向它） |

---

## 6. 併入結論與建議順序

**退回——先修 4 條應修再 push**。阻擋 0、應修 4、建議 10、觀察 8。B1 已確實修好，修復本身的三格 CI 本地模擬全綠，新增的測試對變異有反應；退回是因為 S2、S3、S6 各留一個與原問題同類的缺口，且其中 N1 一經 push 就難以挽回。

1. **push 前必修**：N1（修，或由 Owner 一句話接受並記錄於計畫 §7.1）、N2、N3、S3 殘留。四處合計只動一份測試檔、一行 CI 指令、兩段 README。
2. **Owner 三個決定**：D4 覆核（N11）、`d083722` 說明是否重寫（N10）、`0bacfee` 作者欄（N11）。趁尚未 push。
3. **順手清**：N4、N5、N6、N7。
4. **其後**：N8、N9、N12、N13；push 後確認首輪 GitHub CI（O1）。
