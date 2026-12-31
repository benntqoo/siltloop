# siltloop M1 修復複審（2026-12-31）

- **Project**：`siltloop`（本倉根目錄；絕對路徑含私有標識，依遷移計畫 §7.1 不抄入）
- **審查對象**：`7b992d5` fix(m1): address review B1 and S1-S4 (shared checks, host-detect write path, detect priority, hot-update finalization)（9 檔，+531／−84；父提交 `19ef05b`，為新增提交而非 amend）
- **對照文件**：任務檔 `tasks/zcode/261231_2232_rereview_siltloop_m1.md`、實作者任務單 `tasks/antigravity/261231_2225_fix_siltloop_m1.md` 與報告 `261231_2225_fix_siltloop_m1_report.md`、遷移計畫 `docs/research/siltloop-migration-plan.md` §5 的 M1 列、安裝器規格 `docs/MULTI_HARNESS_INSTALLER_SPEC.md` §8.1（後四者皆在來源倉 `zcode-plugin`）；前次審查 `docs/review/ZCODE_REVIEW_261231_siltloop_m1.md`（本倉）
- **範圍封頂**（任務檔）：只驗 B1、S1、S2、S3、S4 五項；其餘新發現一律列建議。
- **審查方式**：
  - 讀：`7b992d5` 全部 9 檔的 diff（1,088 行）與改動處前後文 —— `planner` 的目錄切換、退路、共享判定與卸載；`fs-ops` 的熱更新與回滾；`cli` 的三條錯誤返回與人讀輸出；`doctor` 的 D0；adapter 的 `detect()`；三份規格的對應條文。
  - 重跑（倉外 LF 克隆，98 個追蹤檔全為 `i/lf w/lf`）：`ci.yml` 五個步驟照 run 塊原文執行 —— Windows + Node 24.15.0、Windows + Node 22.24.0（官方 zip，SHASUMS256 校驗通過）、WSL Ubuntu + Node 22.24.0（官方 tar.xz，`sha256sum -c` 通過，隔離 HOME）。時刻 2026-12-31 22:43–22:44 與 23:08 +0800。
  - 真句柄沙箱（持住方是子進程或 PowerShell，拿到句柄後才動手，做完即結束）：經 `executeActions` 的 `update` 路徑 9 個情境；經 CLI 的 8 個情境；共享技能目標 6 種組合加 6 條新流程；`detect()` 優先序 10 個案例。
  - 變異 29 個（Windows 與 WSL 各跑一輪），每次做完即還原，還原後克隆乾淨。
  - 實機：對真實家目錄只跑唯讀的 `doctor`／`diff`／`list`／`update --dry-run`，另讀鎖檔、安裝態的時間戳與檔案清單。
  - 量測：真實 `npm pack` → 一次性 prefix → 無關目錄 + 隔離家目錄跑 4 個指令；`tasklist` 單次耗時 5 次；「目錄被 rename 走再搬回來，時間戳變不變」。
  - 輔助：Standards、Spec 兩軸子 agent 平行審查（互不可見），兩軸每一條意見都經主審親自重現或讀碼核對後才採計，處置見 §5。
- **操作紅線**：除本報告與 `.zcode/skills/prepush-ci-analogue/SKILL.md`（本輪回讀後的修訂，獨立提交）外，未修改任何已追蹤檔案；未 push；**未對真實家目錄執行任何寫入指令** —— 審查技能紅線與本倉 skill 都規定對真實家目錄只跑唯讀指令，所以 B1 的實機 `update` 本輪沒有獨立重跑，改以唯讀鑑識核對（§3.1）。探針、變異、下載都只放在倉外暫存目錄，收尾已刪除；用過的 WSL 發行版已終止。任務檔明示「commit 不 push」，與審查技能紅線「never commit」相衝突，依技能「較新的 Owner 決定優先」條款照任務檔執行。審查時領先遠端 5 筆，提交本報告後 6 筆，skill 修訂提交後 7 筆。
- **結論**：**可併入**（依任務封頂，新發現一律列建議）。阻擋 0、應修 0、建議 10、觀察 8。五項的原缺陷都消失了：S3 完全到位，B1、S1、S2、S4 各帶保留；三格 CI 與安裝態的數字和實作者報告逐項相同。但這次修復自己引入了三條回歸（N1–N3），其中 N1 會在特定句柄下弄丟未登記檔並回報成功 —— 建議在 M2 動 planner 之前的下一張任務單優先處理。
- **本報告狀態**：已提交留存（未 push）。已按去識別化關鍵詞自掃，0 命中。

---

## 0. 總覽

### 0.1 前次五項逐項狀態

| ID | 狀態 | 一句話證據 |
|---|---|---|
| B1 | ✅ 已修／⚠️ 證據力有保留 | 實機已有安裝態（2026-12-31 22:30:50 建立），實作者貼的實機輸出與鎖檔、時間戳、安裝態逐項一致，唯讀重跑 `doctor` 為 0 失敗／0 警告；但那次 `update --force` 沒有換掉任何檔案，實機寫入本輪未獨立重跑（N5） |
| S1 | ✅ 已修／⚠️ 修法引入回歸 | 四種不一致組合都在預檢階段拋 `ConflictError`，先裝者的安裝完好、卸載乾淨；同源 copy 共享目標在來源變更後 `update` 一律被拒（N3） |
| S2 | ✅ 已修／⚠️ 殘留 | `install`／`update`／`uninstall` 寫盤前都探測，`list` 與人讀輸出都有宿主狀態，真句柄下的鎖定失敗是包裝訊息、不洩漏 `.tmp`；`uninstall` 的「原安裝態未變」不實（N4），熱更新以外的鎖定路徑仍是裸錯誤（N7） |
| S3 | ✅ 已修 | 10 個案例顯示根與安裝根全部一致，顯式 `--home` 壓過環境變數 |
| S4 | ✅ 已修／⚠️ 退路條件放寬帶來新問題 | 回滾失敗回 `rolledBack: false`、寫鎖檔前重算雜湊、`swapStrategy` 與降級原因在人讀與 `--json` 都有；放寬後的退路在特定句柄下會弄丟未登記檔並回報成功（N1），備份清理失敗會被誤報成 `per-file-atomic`（N2） |

合計：已修 5（其中 4 項帶保留）、部分修復 0、未修 0。

### 0.2 M1 退出閘門狀態（更新）

| 閘門 | 前次 | 本次 |
|---|---|---|
| ① 模擬 EPERM／EBUSY 單測與 E2E 全綠（含單檔失敗回滾與未登記檔保護；計畫原文寫的「N1」是計畫裡的條目編號，不是本報告的 N1） | ✅ | ✅ 三格綠；「非鎖定錯誤不得退回熱更新」「回滾失敗如實回報」都有變異守著；第二次 rename 失敗的分支沒有測試（本報告 N8） |
| ② 不關宿主直接 `update` 成功熱更新並顯示 `per-file-atomic`，`doctor` 全綠 | ❌ 無證據 | ✅ 字面滿足／⚠️ 證據力：實機跑過並留下輸出，`doctor` 全綠經唯讀重現；那次逐檔階段 11 檔全部跳過，沒有檔案在宿主運行中被換掉（N5） |
| 兩個共享 adapter 零衝突、卸一留盤、歸零移除 | ✅ 字面／❌ 延伸 | ✅ junction＋junction、copy＋copy 同源都通過，不一致組合改為拒絕；同源 copy 改源後無法 update（N3） |
| §8.1-1 宿主運行偵測 | ⚠️ 部分 | ✅ 寫入路徑、`hostRunning`、策略提示、`list` 都有；殘留見 N4、N7 |
| §8.1-2 逐檔原子寫入 | ⚠️ 部分 | ✅ 四個步驟都在；退路條件的兩個新問題見 N1、N2 |
| §8.1-3 配置目錄動態識別 | ⚠️ 部分 | ✅ 優先序對齊規格；`detect()` 標準結構仍未齊（前次 G3，本次未動） |
| `npm test`、連結、tarball 三格全綠 | ✅ | ✅ |

### 0.3 實作者聲明核對

| # | 聲明 | 判定 | 驗證方法 |
|---|---|---|---|
| 1 | 放寬退路條件：兩次目錄 rename 任一遇 EPERM／EBUSY，還原後退回逐檔並重算雜湊 | ✅ 程式碼屬實／⚠️ 無測試 | `src/core/planner.mjs:447-474`；沙箱真句柄重現（A3b）；把條件改回舊樣，套件仍綠 |
| 2 | 實機完成舊鎖檔遷移、`install`、宿主運行中 `update --force` 得 `per-file-atomic` 與 `doctor PASS` | ✅ 狀態屬實／⚠️ 敘述有出入 | 唯讀鑑識與報告一致（§3.1）；依時間戳，實機 `update` 失敗的是第一次 rename，不是報告寫的第二次；逐檔階段沒有換掉任何檔案 |
| 3 | `isPeerCompatibleWithAction` 核對 kind、名稱、模式、`linkTarget` 與兩個雜湊，並核對磁碟形態 | ✅／⚠️ 後半無測試 | `planner.mjs:125-136、293-301`；沙箱六種組合；磁碟形態檢查拿掉後套件仍綠 |
| 4 | 不一致時在預檢階段拋 `ConflictError` 並說明佔用者 | ✅ | 沙箱訊息含佔用的 harness 與模式（§3.4） |
| 5 | 卸載歸零時依磁碟實際形態清理 | ✅ 程式碼屬實／⚠️ 只修一半 | `planner.mjs:572-585`；對修復前留下的混合鎖，卸載順序不對仍留無主目錄（O6）；這段邏輯沒有測試 |
| 6 | 補齊 4 種組合（含 copy＋copy 復用）E2E | ✅ | `tests/installer-e2e.test.mjs:736-803`；三條變異轉紅 |
| 7 | 三態 `status` 與 `summarizeHostRunning()` | ✅ | `src/core/host-detect.mjs:63-147`；變異轉紅 |
| 8 | `executeActions`／`executeUninstall` 寫盤前偵測並回傳 `hostRunning` | ✅／⚠️ 卸載那一半無測試 | `planner.mjs:246-249、546-549`；`install`／`update` 有變異守著，`uninstall` 拿掉後套件仍綠 |
| 9 | 鎖定失敗以 `wrapLockFailure` 包裝、不洩漏 `.tmp` | ✅／⚠️ 只涵蓋兩類 | 真句柄重現（A4、C4）；漂移預檢那條仍是裸錯誤（C8） |
| 10 | `list` 與寫入指令的人讀、`--json` 皆輸出 `hostRunning` | ✅／⚠️ 人讀無測試 | C1、C7；人讀提示拿掉後套件仍綠 |
| 11 | `doctor` 探測失敗輸出 `unknown` | ✅ | `src/core/doctor.mjs:89-93`；變異轉紅 |
| 12 | 優先序：`--config-root` > 顯式 `--home` > 存在的環境變數 > 預設家目錄 > fallback | ✅ | 10 個案例（§3.5）；兩條變異轉紅 |
| 13 | 環境變數指向不存在的目錄時，`detect()` 與 `plan()` 統一回落預設家目錄 | ✅ | 案例 1；變異轉紅 |
| 14 | `codePointSort`、連結移除納入日誌、逐檔記錄 `rollbackFailures` | ✅／⚠️ 前兩者無測試 | `src/core/fs-ops.mjs:203、242-246、266-270、294-326`；回滾成敗有變異守著，另兩處拿掉後套件仍綠 |
| 15 | 熱更新後重算雜湊，一致才寫鎖檔 | ✅ 程式碼屬實／⚠️ 無測試 | `planner.mjs:468-471`；沙箱觸發得到（A6）；拿掉後套件仍綠 |
| 16 | `swapStrategy` 三種與 `degradeReason`，人讀輸出 `[per-file-atomic: …]` | ✅ | JSON 有變異守著；人讀輸出無測試；`shared-reuse` 不在規格枚舉內（N10） |
| 17 | G9 七項測試都補齊 | ✅ 都在 | 「非鎖定錯誤不退回」「回滾失敗如實」「探測失敗 `unknown`」「`--home` 壓過環境變數」四項有鑑別力 |
| 18 | `npm test` 163 / 0；連結 28；tarball 62 檔 182,114 bytes | ✅ | 三格重現（§3.6） |

### 0.4 新發現（依封頂一律列建議）

| ID | 摘要 | 位置 |
|---|---|---|
| N1 | 放寬後的退路條件：暫存夾清不掉或備份還原失敗時，在空目錄上完成熱更新並回報成功，未登記檔只剩在 `.bak-*` | `src/core/planner.mjs:447-474` |
| N2 | 目錄切換已成功、備份清理失敗，被誤報成 `per-file-atomic` 並留下 `.bak-*` | `src/core/planner.mjs:422-474` |
| N3 | 同源 copy 共享目標在來源變更後，`update`、批次 `update`、`--force` 一律被拒 | `src/core/planner.mjs:125-136、282-284` |
| N4 | `uninstall` 半途失敗時訊息稱「原安裝態未變」，實際已刪檔 | `src/core/planner.mjs:149-154、572-585` |
| N5 | B1 證據力：`--force` 那次沒有換掉任何檔案；報告對「哪一次 rename 失敗」的敘述與時間戳不符 | 實作者報告 §二 |
| N6 | 雜湊校驗失敗不回滾，磁碟停在半套狀態，錯誤沒有狀態說明 | `src/core/planner.mjs:468-471` |
| N7 | 熱更新以外的鎖定路徑仍是裸系統錯誤 | `src/core/planner.mjs:166、263、354-365、520` |
| N8 | 測試鑑別力缺口 15 處（變異保持綠） | §3.7 |
| N9 | Windows 測試耗時 7.4 秒 → 20.7 秒：每次寫入都真的呼叫 `tasklist` | `src/core/host-detect.mjs:20-57`、`tests/installer-e2e.test.mjs` |
| N10 | 訊息與可讀性：包裝訊息不含目標、非 skill 也印「共享技能」、`shared-reuse` 超出規格、錯誤 payload 複製三份等 | `src/cli.mjs:170-177、205-212、227-235` 等 |

### 0.5 前次審查更正

1. **S1 的修復方向給錯了一半。** 前次寫「copy 分支在 owned 檔雜湊不同時同樣拒絕」，沒有區分「裝的時候來源就不同」與「同一個來源、另一個引用還沒更新」。照字面做的結果就是 N3。
2. **G12 的修復方向少了前提。** 前次建議對齊規格（第二次 rename 失敗也降級），沒有寫明「確認備份還原成功才退回」。實作者照做之後出現 N1、N2。
3. **連結檔數是 28，不是 27。** 前次報告的「28 條可達（27 檔）」寫錯檔數；`check-md-links` 在這次提交裡沒動，輸出一直是 28 個檔。
4. **「對真實家目錄只跑唯讀指令」讓 B1 的動作層動不了。** 這條是前次複審者自己定的界線（已寫進本倉 skill），本輪沿用，代價是 B1 的動作層只有實作者的單次觀察。建議 Owner 在之後的任務檔寫明是否授權複審者對實機跑一次 `update`。

### 0.6 本輪主審自己的失誤（皆已在輪內更正）

1. 三格腳本第一版沒解析 `ci.yml` 的單行 `run:`，Windows 兩格跑完語法步驟就中止；修正後重跑。
2. Node 22 的 PATH 前置少了一個冒號，那一格靜默落回 Node 24，靠「`node -v` 不是 22 就中止」的斷言抓到；修正後重跑。
3. WSL 腳本把 Node 目錄寫成沒有版本號的路徑；修正後重跑。第一輪的 WSL 日誌隨發行版閒置關閉被清掉，數字以第二輪為準。
4. 真句柄探針第一版的同步持住方用 `Atomics.wait` 等 stdout，主線程被擋住永遠等不到，10 個情境全是探針自己的錯誤；改成檔案信號後重跑。探針的受害者檔也選錯（adapter 渲染出的檔集裡沒有 README），一併更正。
5. S3 探針的 `runCli` 先合併環境變數再刪除，把探針自己設的變數也刪掉，第一輪 10 個案例全當成沒有環境變數；修正後重跑。
6. 變異清單兩條錨點的縮排寫錯（M05、M32），WSL 那輪記為錨點失敗；更正後在 Windows 補跑。
7. Windows 變異 M07 出現一次假紅：`hook-fail-open` 的生產遙測守衛被本機正在運行的 ZCode 鉤子誤觸（O3），WSL 同一條是綠的；靜置後重跑確認為綠。

---

## 1. 阻擋

無。

## 2. 應修

無。依任務封頂，新發現一律列建議；N1–N3 是這次修復自己引入的回歸，排在建議最前面。

---

## 3. 逐項檢查

### 3.1 B1：實機唯讀鑑識（2026-12-31 23:03 +0800）

| 項目 | 量測值 |
|---|---|
| 舊鎖檔 | 不存在（遷移時已清） |
| 新鎖檔 `.siltloop-lock.json` | 存在，schema v1，2 條登記，最後寫入 22:30:51.625 |
| 外掛條目 | `copy`，11 個 owned 檔，`installedAt` 22:30:50.397，`updatedAt` 22:30:51.616 |
| 技能條目 | `junction`，指向本倉 `skills/cross-review`，連結建立於 22:30:51.619 |
| 安裝態目錄 | 11 / 11 個 owned 檔在位，**未登記檔 0 個**，`.tmp-*`／`.bak-*` 殘留 0 個 |
| 檔案時間 | 11 檔的 birth 與 mtime 都落在 22:30:50.376–.383（前後相差 6 ms） |
| 目錄時間 | birth 22:30:50.376；mtime 與 ctime 都是 22:30:50.381 |
| 宿主 | `tasklist` 389 個進程，`Antigravity.exe` 11 個，運行中 |
| `doctor --harness antigravity` | exit 0，0 失敗／0 警告，12 行檢查與實作者報告 §2.4 逐行相同 |
| `diff` | 兩個組件都 `in-sync`；沒有殘留的舊鎖檔 |
| `update --force --dry-run` | exit 0，`would-update` ×2，`hostRunning.strategy` 為 `per-file-atomic-fallback` |
| 鑑識前後 | 鎖檔 mtime 與外掛目錄的條目都沒變 |

判定與保留：

1. **實作者的實機安裝態屬實。** 時間線對得上：`install` 在 22:30:50，`update` 在 22:30:51，提交在 22:31:28。前次 O2「實機沒有安裝態」的欠賬已清。
2. **那次 `update` 走的是逐檔路徑，但失敗的是第一次 rename。** 作業系統事實（沙箱實量）：目錄被 rename 走再搬回來，birth 與 mtime 不變，**ctime 一定會變**（15:04:50.119 → 15:04:51.332 UTC）。實機外掛目錄的 ctime 停在 22:30:50.381，比 `update` 早 1.2 秒，表示目錄在 `update` 期間沒有被搬動過 —— 第一次 rename（目標 → 備份）就失敗了。實作者報告寫「第二次 rename 拋 EPERM」，成立的是 `install` 那一次（目標不存在時只有第二次 rename）。這個出入不影響結論，但表示「第一次成功、第二次失敗、再還原」這個變體在實機上從未被觀察到過，而它正是 N1 的前提。
3. **沒有任何檔案在宿主運行中被換掉。** `update --force` 時來源沒變，逐檔階段 11 檔全是「內容相同跳過」；實機檔案的 mtime 全停在安裝那一刻，與此一致。閘門②的字面（成功、顯示 `per-file-atomic`、`doctor` 全綠）滿足；「宿主運行中真的覆寫被監看的檔」沒有被證實（N5）。沙箱裡用「安裝態漂移 → 不帶 `--force` 的 `update`」可以讓逐檔路徑真的換掉一檔（C3，漂移檔回到原內容），這個做法可以留給下一次實機驗證。
4. **本輪沒有對實機重跑 `update`。** 理由見〈操作紅線〉。退路本身改由沙箱的真句柄覆蓋（§3.2）：第一次 rename 失敗（A2）與第二次 rename 失敗（A3b）兩種都成立，結果與實作者貼的人讀、`--json` 輸出形狀相同。

### 3.2 S4／B1：熱更新路徑（真句柄，經 `executeActions`）

來源改過（既有檔 `hooks/lib/io.mjs` 加一行、新增 `hooks/lib/hot-added.mjs`），安裝態裡另放一個未登記檔。持住方都是真實句柄，不注入假 ops；「暫存夾裡的句柄」是在第一次 rename 的注入點同步起一個持住方放進去的，錯誤碼由作業系統給。

| 案例 | 持住方 | 結果 | 變更落地 | 未登記檔 | 殘留 | 鎖檔 | 之後 `doctor` |
|---|---|---|---|---|---|---|---|
| A1 | 無（對照組） | `updated`，`directory-atomic` | 是 | 在 | 無 | 已更新 | PASS |
| A2 | 工作目錄在目標裡（第一次 rename EBUSY） | `updated`，`per-file-atomic` | 是 | 在 | 無 | 已更新 | PASS |
| A3a | 工作目錄在暫存夾裡（第二次 rename EBUSY，暫存夾清不掉） | **`updated`，`per-file-atomic`** | 是 | **不在** | **`.bak-*` 與 `.tmp-*`** | 已更新 | **PASS** |
| A3b | Node `openSync` 開著暫存夾裡的檔（第二次 rename EPERM，可刪） | `updated`，`per-file-atomic` | 是 | 在 | 無 | 已更新 | PASS |
| A3c | PowerShell FileShare.Read 開著暫存夾裡的檔 | **`updated`，`per-file-atomic`** | 是 | **不在** | **`.bak-*` 與 `.tmp-*`** | 已更新 | **PASS** |
| A8 | FileShare.Read 在備份夾（第一次 rename 之後才開）＋ Node `openSync` 在暫存夾 → 還原失敗 | **`updated`，`per-file-atomic`** | 是 | **不在** | **`.bak-*`** | 已更新 | **PASS** |
| A5 | FileShare.Read 在備份夾；目錄切換成功，清備份失敗 | **`updated`，`per-file-atomic`（誤報）** | 是 | 在 | **`.bak-*`** | 已更新 | PASS |
| A4 | FileShare.Read 開著要改的檔 | 拋 EPERM（包裝），`rolledBack: true` | 否 | 在 | 無 | 未變 | PASS |
| A6 | 注入：逐檔寫入被多加一個位元組 | 拋「逐檔熱更新後雜湊校驗失敗」 | **半套** | 在 | 無 | 未變 | **D3 FAIL** |
| A7 | 注入：第 3 個逐檔 rename EBUSY、回滾寫入被拒 | 拋 EBUSY（包裝），`rolledBack: false` | `io.mjs` 留在新內容 | 在 | 無 | 未變 | D3 FAIL |

- **成立的部分**：第一次 rename 失敗時退路成功、無殘留（A2）；第二次 rename 失敗、備份還原成功時也成立（A3b）；單檔失敗回滾在真句柄下成立（A4）；回滾失敗如實回報（A7，訊息「警告：部分檔案回滾失敗（hooks/lib/io.mjs），請執行 siltloop doctor 檢查。」）；重算雜湊攔得住內容不符（A6）。
- **N1 的磁碟證據（A3a）**：最後外掛目錄下有 `memory-loop`（12 檔，沒有未登記檔）、`memory-loop.bak-*`（12 檔，含未登記檔）、`memory-loop.tmp-*`（13 檔，清不掉的暫存夾）。結果回 `updated`，`doctor` 全綠 —— 沒有任何地方說明未登記檔已經不在目標裡。
- A5 的目錄切換其實已經成功（目錄的 birth 換成新的），但清備份時的 EPERM 落在同一個 `try` 裡，被當成目錄 rename 失敗：逐檔階段 11 檔全部跳過，結果卻標 `per-file-atomic`，備份夾留下且沒有回報。

### 3.3 S2：CLI 層（真句柄）

| 案例 | 情境 | 結果 |
|---|---|---|
| C1 | 無持住方，`update --force --json` | exit 0；`directory-atomic`；`hostRunning` 為 `{running: true, status: "running", strategy: "per-file-atomic-fallback", processes: ["Antigravity.exe"]}`；人讀有「宿主運行中」提示與 `[directory-atomic]` |
| C2 | 工作目錄在目標裡 | exit 0；`per-file-atomic`、`EBUSY on directory rename`；人讀 `[per-file-atomic: EBUSY on directory rename]`；`doctor` exit 0；無殘留 |
| C3 | 安裝態漂移（`hooks/lib/io.mjs` 多一行）＋工作目錄在目標裡，不帶 `--force` | exit 0；`per-file-atomic`；漂移檔回到原內容；`doctor` exit 0 |
| C4 | FileShare.Read 開著要改的檔 | exit 1；payload 鍵 `error`、`code`、`hostRunning`、`rolledBack`；訊息「目標宿主運行中（Antigravity.exe）且檔案被鎖定（EPERM），無法完成熱更新；請先關閉宿主進程後再重試。已完整回滾，原安裝態未受損。」；鎖檔與磁碟未變；訊息不含 `.tmp`，也不含是哪一個目標 |
| C5 | `uninstall`，第 3 個 owned 檔被 FileShare.Read 開著 | exit 1；payload 鍵 `error`、`code`、`hostRunning`；訊息結尾「**原安裝態未變。**」—— 實際上前 2 個 owned 檔已刪、鎖檔未更新，之後 `doctor` exit 1（D3、D5 FAIL） |
| C6 | `uninstall` 人讀輸出（無持住方） | 印出「如遇鎖定將啟用 per-file-atomic 逐檔原子熱更新；鉤子變更將於重開會話後生效」—— 解除安裝沒有這個退路 |
| C7 | `list` | `--json` 每個 harness 有 `hostRunning: {running, status, processes}`（沒有 `strategy`）；人讀 `host=running(Antigravity.exe)`；`from=cli_home` |
| C8 | FileShare.None 開著 `plugin.json`，`update --force --json` | exit 1；payload 只有 `error`、`code`；裸訊息 `EBUSY: resource busy or locked, open '…\plugin.json'`，沒有宿主狀態、沒有「請先關閉」 |

### 3.4 S1：共享技能目標

兩個模擬 adapter（`projectSkillsDir: ".agents/skills"`）依序把同一個技能裝到同一個路徑，再依序 `doctor`、`uninstall`：

| A → B | B 安裝 | 兩者都裝完後 `doctor` | 全部卸載後 |
|---|---|---|---|
| junction → junction（同源） | `installed`，refs 2 | 兩者 PASS | 乾淨 |
| copy → copy（同源） | `installed`，`shared-reuse`，refs 2 | 兩者 PASS | 乾淨 |
| **junction → copy** | 拋 `ConflictError`「模式不一致（既有 junction vs 本次 copy）」；A 的連結完好 | 兩者 PASS | 乾淨 |
| **copy → junction** | 拋 `ConflictError`（模式不一致）；A 的目錄完好 | 兩者 PASS | 乾淨 |
| **copy → copy（不同源）** | 拋 `ConflictError`「來源或內容不一致」；A 的內容完好 | 兩者 PASS | 乾淨 |
| **junction → junction（不同源）** | 拋 `ConflictError`；A 的連結仍指原來源 | 兩者 PASS | 乾淨 |

前次四種會破壞先裝者的組合，現在都在預檢階段被擋下，沒有殘留、沒有無主目錄。修法帶來的新流程：

| 流程 | 結果 |
|---|---|
| F1 同源 copy＋copy，來源改一行之後 `update` A | 拋 `ConflictError`「來源或內容不一致；請統一真源或先卸載既有引用」 |
| F1 同上，`update` B、`update` A＋B 同批次、`install --force` A、`install --force` A＋B 同批次 | 四種都拋同樣的 `ConflictError` |
| F1 先卸載 B，再 `update` A，再裝回 B | `updated`（`directory-atomic`）→ `installed`（`shared-reuse`，refs 2），兩者 PASS |
| F2 同源 junction＋junction，來源改一行 | `update` A 成功（refs 2），兩者 PASS |
| F3 同源 junction＋junction，真源目錄搬移（`linkTarget` 變了） | `update` A、`update` A＋B 都拋 `ConflictError` |
| F4 同源 copy＋copy，磁碟上的目標被換成 junction | 不帶 `--force` 拋「共享目標磁碟形態為連結而非實體目錄」；帶 `--force` 則換回實體目錄，兩者 PASS |
| F5 非 skill：兩個 harness 的同一個 plugin 指向同一目標 | 不帶 `--force` 與帶 `--force` 都拋 `ConflictError`，訊息是「共享技能目標已被 mock-a(copy) 佔用，來源或內容不一致」 |
| F6 修復前留下的混合鎖（A 是 junction 條目、B 是 copy 條目、磁碟是實體目錄） | 先卸 B 再卸 A：鎖檔 0 條，磁碟留 3 檔；先卸 A 再卸 B：乾淨 |

### 3.5 S3：`detect()` 優先序（10 個案例，經 CLI）

| 案例 | 家目錄有 config | 環境變數目錄存在 | 旗標 | `list` 回報 | dry-run 目標 | 顯示根＝安裝根 |
|---|---|---|---|---|---|---|
| 1 | 否 | 否 | 無 | `default_home_missing`，家目錄 | 家目錄 | ✅（前次 ❌） |
| 2 | 是 | 否 | 無 | `default_home` | 家目錄 | ✅ |
| 3 | 是 | 是 | 無 | `env` | 環境變數目錄 | ✅ |
| 4 | 是 | 是 | `--home` | `cli_home`，家目錄 | 家目錄 | ✅（前次 ❌）；真跑 `install` 後環境變數目錄 0 檔 |
| 4b | 否 | 是 | `--home` | `cli_home` | 家目錄 | ✅；環境變數目錄 0 檔 |
| 5 | 否 | 是 | `--config-root` | `cli_flag` | `--config-root` | ✅ |
| 6 | 是 | 是 | `--home` ＋ `--config-root` | `cli_flag` | `--config-root` | ✅ |
| 7 | 否 | 是（`ANTIGRAVITY_CONFIG_ROOT`） | 無 | `env` | 環境變數目錄 | ✅ |
| 8 | 否 | 是（`ANTIGRAVITY_CONFIG_ROOT`） | `--home` | `cli_home` | 家目錄 | ✅；環境變數目錄 0 檔 |
| 9 | 是 | 是 | 只靠 `HOME`／`USERPROFILE` 隔離，不帶 `--home` | `env` | — | — |
| 10 | — | 是 | `--scope project` | — | 專案的 `.agents/` 下 | ✅ |

帶 `--home` 的四個案例，`doctor` D0 的 `from=` 也是 `cli_home`／`cli_flag`。案例 9 是規格的優先序本身：只改 `HOME`、機器上又設了 `GEMINI_CONFIG_DIR` 時，環境變數贏 —— 測試沙箱要嘛帶 `--home`、要嘛清掉這兩個環境變數。

### 3.6 三格 CI 與安裝態

| 環境 | 語法 | `node --test` | 回歸腳本 | 連結 | tarball |
|---|---|---|---|---|---|
| Windows，Node 24.15.0 | 56 檔，exit 0 | 163 / 163 / 0 / 0，20.7 s | 不適用（僅 Linux） | 28 可達（28 檔） | 62 檔，182,114 bytes |
| Windows，Node 22.24.0 | 56 檔，exit 0 | 163 / 163 / 0 / 0，19.9 s | 不適用 | 28 可達 | 62 檔，182,114 bytes |
| WSL Ubuntu，Node 22.24.0 | 56 檔，exit 0 | 163 / 162 / 0 / **1**，1.2 s | PASS=79 FAIL=0 | 28 可達 | 62 檔，182,118 bytes |

欄位依序為測試數 / 通過 / 失敗 / 跳過。跳過的 1 條是既有的「出貨頁面腳本在 PowerShell 5.1 真跑」。相對 M1 基線：測試 161 → 163（新增 2 條用例），其餘不變。Windows 的測試耗時從 7.4 秒漲到 20.7 秒（N9）。

安裝態：`siltloop-0.1.0.tgz` 62 項、182,114 bytes、解壓 499,229 bytes，含這次新增的三個函式。裝進一次性 prefix（`bin/siltloop.mjs` 在 git 為 `100755`），從無關目錄、隔離家目錄呼叫：`list`、`doctor`、`install --dry-run`、`diff` 皆 exit 0；`doctor` 首行為 D0、三行齊備，並經安裝態的套件偵測到運行中的 `Antigravity.exe`；隔離家目錄裡 0 個檔。

### 3.7 變異（29 個；每個先斷言錨點恰好出現一次且檔案真的變了，做完即還原）

Windows（Node 24.15.0）與 WSL（Node 22.24.0）的判定逐條相同。M05、M32 因錨點縮排寫錯只在 Windows 補跑。

**14 個轉紅（都如預期）**：退路條件拿掉 `isLockError`、不標 `per-file-atomic`、不帶降級原因、鎖定失敗不包裝、寫盤前不查宿主、共享判定不看模式／不看 junction 來源／不看 copy 來源與內容、回滾失敗仍標成功、彙整狀態一律 `stopped`、D0 不輸出 `unknown`、`--home` 不標記為顯式（CLI 層）、`detect()` 不認顯式 `--home`（adapter 層）、環境變數缺失時回到環境變數根。

**15 個保持綠（測試咬不住）**：

| 變異 | Windows | WSL | 意義 |
|---|---|---|---|
| 退路條件改回舊樣（只在第一次 rename 失敗且目標存在時降級） | 綠 | 綠 | 第二次 rename 失敗的分支沒有測試 —— 實機 `install` 走到的就是它（§3.1） |
| 熱更新後不重算雜湊 | 綠 | 綠 | S4 第 4 步的校驗沒有測試 |
| 包裝後的 `rolledBack` 一律 true | 綠 | 綠 | 回滾失敗經 `wrapLockFailure` 傳出 false 這一段沒有測試 |
| `uninstall` 的結果不帶 `hostRunning` | 綠 | 綠 | 解除安裝的宿主偵測沒有測試 |
| 卸載鎖定失敗不包裝 | 綠 | 綠 | 同上 |
| 拿掉「共享目標磁碟形態要一致」的檢查 | 綠 | — | 磁碟形態檢查沒有測試 |
| 卸載改回只看條目模式 | 綠 | 綠 | 依磁碟形態清理的那一段沒有測試 |
| 共享不一致時 `--force` 可以繞過 | 綠 | 綠 | 「`--force` 仍拒絕」這個行為變更沒有測試 |
| 同批次的兩個 harness 不算彼此的 peer | 綠 | 綠 | 同批次共享沒有測試 |
| 陳舊連結的移除不進回滾日誌 | 綠 | 綠 | 沒有測試 |
| 排序改回 UTF-16 碼元比較 | 綠 | 綠 | G13 的修法沒有測試 |
| `list` 的 `hostRunning` 一律回 `stopped` | 綠 | 綠 | CLI 層只斷言 `typeof status === "string"` |
| 人讀輸出不印 `per-file-atomic`／`directory-atomic` 標記 | 綠 | 綠 | 人讀輸出沒有測試 |
| 人讀輸出不印「宿主運行中」提示 | 綠 | 綠 | 同上 |
| `--json` 錯誤 payload 不帶 `rolledBack` | 綠 | 綠 | CLI 層的錯誤 payload 沒有測試 |

---

## 4. 連動與回歸檢查

### 連動檢查

- **觸發鏈**
  - CLI：`bin/siltloop.mjs` → `runCli` → `executeActions`／`executeUninstall` → 寫盤前 `summarizeHostRunning` → 預檢（共享相容性）→ 目錄切換 → 退路 `hotUpdateDirectoryFiles` → 重算雜湊 → 寫鎖檔。源碼 bin 與 tarball 安裝態兩種入口行為一致。
  - 宿主偵測：`host-detect.mjs` 現在有四個消費者 —— `doctor`、`list`、`executeActions`、`executeUninstall`。前次「四條鏈斷在 `cli.mjs`」已接上。`runCli` 沒有 `detectHost` 注入點，CLI 層的 e2e 因此都真的呼叫 `tasklist`（N9）。
  - 錯誤鏈：熱更新失敗與「寫入」失敗經 `wrapLockFailure` → CLI exit 1，payload 帶 `code`、`hostRunning`、`rolledBack`；`uninstall` 的錯誤 payload 少 `rolledBack`。`ConflictError` 仍是 exit 3。漂移預檢、junction 操作、寫鎖檔的鎖定錯誤不經包裝（N7）。
  - D0 的文案改成「更新遇鎖定時將啟用 per-file-atomic」，與實際行為（由錯誤碼觸發）一致了；前次 G11 的那一點已解。
  - CI、鉤子、技能、子 agent：`plugins/`、`skills/`、`subagents/`、`.github/` 未動；新增測試都放在既有的三個 `*.test.mjs` 裡。

- **共享狀態**

| 共享狀態 | 生產者 → 消費者 | 判定 |
|---|---|---|
| 鎖檔 schema v1 | `executeActions`／`executeUninstall` → `doctor`、`diff`、下一次 `executeActions` | 條目形狀不變；新語義是「多筆條目共用同一 `targetPath` 時，模式與雜湊必須一致，否則誰都不能寫」（N3） |
| `detect()` 回傳 | adapter → `list`、D0、`plan()` | 新來源 `cli_home`；`env_missing` 已移除，全倉 0 處引用，沒有殘留的消費者 |
| `hostRunning` 物件 | `summarizeHostRunning` → 寫入指令的 payload 與人讀；`list` 自己組一份 | 兩種形狀：寫入指令有 `strategy`、`byHarness`，`list` 沒有；`strategy` 在 `src` 裡 0 個讀者（N10） |
| 錯誤物件 | `wrapLockFailure` → CLI | 新 Error 以 `cause` 帶原錯，四個非標準屬性 `code`、`rolledBack`、`rollbackFailures`、`hostRunning`；CLI 只印 `message` |
| 結果物件 | `planner` → `printHuman` | `swapStrategy` 三種；`hotUpdated` 在 `src` 已無讀者，且恆等於 `swapStrategy === "per-file-atomic"` |
| 注入點 `fsOps` | e2e → `executeActions` | `renameDirSync` 只管第一次 rename；第二次 rename 與還原直接呼叫 `renameSync`，沒有注入縫（N8）；`rollbackRenameSync` 全倉沒人傳 |

- **驗證層級**

| 層級 | 實作者 | 本輪 |
|---|---|---|
| 單元（`node --test`） | Windows | 三格；29 個變異 |
| 直調 CLI | 實機 `install`／`update` | 沙箱 8 個情境（真句柄）；實機只跑唯讀指令與 dry-run |
| 體檢／靜態 | 連結、tarball 對帳 | 三格；密鑰型樣掃描 |
| 安裝態／產物 | 未做 | 真實 tarball → 一次性 prefix → 無關目錄 4 個指令 |
| 真實作業系統句柄 | 未做（僅注入假 ops） | 9 個 `update` 情境；持住方 4 種（工作目錄、Node 開檔、FileShare.Read、FileShare.None），放置時點 3 種 |
| 真機宿主（宿主運行中 `update`） | 做了一次（`--force`，逐檔階段全部跳過） | **未驗證**（本輪不對實機寫入；唯讀鑑識與實作者輸出一致） |
| GitHub CI | 未做 | **未驗證**（提交未推） |

### 回歸與範圍

**對基底 `19ef05b` 的行為變更**：

1. 共享技能目標：模式、來源、內容或磁碟形態不一致時，在預檢階段拋 `ConflictError`（exit 3），`--force` 不能覆蓋。
2. 同源 copy 共享目標：來源變更後 `update` 與 `install --force` 都被拒（N3）。
3. 非 skill 條目的目標重疊：`--force` 不再能覆蓋，訊息沿用「共享技能」的字樣（N10）。
4. copy 模式：`try` 區塊內任何 EPERM／EBUSY（兩次目錄 rename、複製未登記檔、建目錄、清備份）都退回逐檔熱更新（N1、N2）。
5. `install`／`update`／`uninstall` 寫盤前探測宿主，`list` 也探測；每次 376–447 ms。
6. 鎖定失敗改為包裝訊息；`--json` 錯誤 payload 多 `code`、`hostRunning`、`rolledBack`。
7. `detect()`：顯式 `--home` 壓過環境變數；環境變數指向不存在的目錄時回落預設家目錄，來源標記由 `env_missing` 改為 `default_home_missing`。
8. `doctor` D0：文案改寫；探測失敗多一行 `unknown`。
9. 結果物件多 `swapStrategy`、`degradeReason`；人讀標記由 `HOT-UPDATE` 改為 `[per-file-atomic: …]`／`[directory-atomic]`。
10. 回滾逐檔記成敗，`rolledBack` 如實；連結類的移除進日誌。

**未動區域**：`bin/`、`plugins/`、`skills/`、`subagents/`、`scripts/`、`.github/`、`README.md`、`docs/spec/`、鎖檔 schema、兩個守衛測試。

**倉庫衛生**：遠端 `main` 在 `ecfc4e3`，本地領先 5 筆、落後 0；工作樹乾淨。密鑰型樣掃描新增行：0 命中；新增行裡的本機絕對路徑：0 命中。提交說明只有標題（body 1 byte），與倉內慣例一致。遠端 Actions 仍是 4 次 run，最後一次成功在 `ecfc4e3`。同內容重複檔僅 `plugins/{memory-loop,project-guardrails}/hooks/lib/io.mjs` 一對（既有）。

---

## 5. 建議與觀察

### 建議

| ID | 建議 | 位置／證據 |
|---|---|---|
| N1 | **退回到熱更新之前，先確認目標已還原。** 第一次 rename 成功、第二次失敗時，若暫存夾清不掉（A3a、A3c）或備份還原失敗（A8），熱更新會在空目錄上重建，未登記檔只剩在 `.bak-*`，結果卻回 `updated`、`per-file-atomic`，`doctor` 全綠。修復前這條路是拋原始錯誤，所以是這次引入的回歸。方向：把「清暫存夾」與「還原備份」拆成兩個 `try`；還原後斷言 `existsSync(targetPath)`，不成立就當失敗處理（包裝訊息、`rolledBack: false`、列出備份路徑）；替第二次 rename 與還原開注入縫，補這條分支的測試。依技能的等級定義，這一條接近應修 | `src/core/planner.mjs:447-474`；§3.2 |
| N2 | **退路只認兩次目錄 rename 的鎖定錯誤。** 目錄切換成功後清備份失敗（A5），現在會被標成 `per-file-atomic`、`hotUpdated: true`，留下沒有回報的 `.bak-*`。`try` 區塊裡還有複製未登記檔與建目錄，任何一處的 EPERM／EBUSY 都被寫成「on directory rename」。方向：只在兩個 rename 的呼叫點捕捉鎖定錯誤；備份清理失敗另以 WARN 回報並列出殘留路徑；降級原因寫明是哪一次 | `src/core/planner.mjs:422-474` |
| N3 | **同源 copy 共享目標要能一起更新。** 相容性檢查比的是 peer 條目裡的舊雜湊，分不出「來源不同」與「同源、但 peer 還沒更新」（F1）。方向：條目記下來源目錄；`prev` 存在且與 peer 同來源時放行，並把共用同一目標的條目一併更新雜湊；至少讓 `--force` 能覆蓋，訊息寫明真正的出口。真源目錄搬移的 junction 共享有同樣的鎖死（F3）。補 E2E。這是 M2 多 harness 的地基 | `src/core/planner.mjs:125-136、282-284` |
| N4 | **`uninstall` 的錯誤訊息要說實話。** `removeOwnedFiles` 逐檔刪、刪到一半才拋，鎖檔在之後才寫；訊息卻一律稱「原安裝態未變。」（C5）。方向：回報已刪與未刪的檔，或改成先探測可刪性再動手；`uninstall` 的人讀提示與 `strategy` 不要沿用熱更新用語（C6） | `src/core/planner.mjs:149-154、572-585`；`src/cli.mjs:278-282` |
| N5 | **補一份有鑑別力的實機證據。** 下一次來源真的變更時再跑一次並貼輸出；或對安裝態做一次漂移修復（C3 的做法）。同時更正實作者報告裡「第二次 rename 拋 EPERM」的敘述 | 實作者報告 §二；§3.1 |
| N6 | **雜湊校驗失敗要回滾。** 現在磁碟停在半套狀態（A6：新增檔已寫入、被改的檔內容不對），鎖檔沒更新，拋的是普通 `Error`，沒有 `rolledBack`、沒有 `hostRunning`，訊息沒說「磁碟已換、鎖檔未更新」。方向：依日誌回滾或從備份還原；錯誤帶上狀態說明；補測試 | `src/core/planner.mjs:468-471` |
| N7 | **其餘鎖定路徑也包裝。** 漂移預檢的讀檔（C8，前次 §3.1 的 FileShare.None 那一列）仍回裸 `EBUSY`，沒有宿主狀態與「請先關閉」；熱更新後重算的讀檔、junction 的建立與移除、寫鎖檔同樣沒有包裝（後三處讀碼，未逐一實跑） | `src/core/planner.mjs:166、263、354-365、520` |
| N8 | **補測試鑑別力。** 優先順序：第二次 rename 失敗的分支（M01）、重算雜湊（M07）、`--force` 仍拒絕共享不一致（M29）、`list` 的 `hostRunning` 改比對結構化欄位（M21）；其餘 11 處隨手補 | §3.7 |
| N9 | **測試不要每次都真的呼叫 `tasklist`。** 單次 376–447 ms（5 次量測，399 個進程），Windows 套件因此多出 13 秒。方向：`runCli` 開放 `detectHost` 注入，e2e 預設注入 stub；`summarizeHostRunning` 內快取一次進程清單 | `src/core/host-detect.mjs:20-57` |
| N10 | **訊息與可讀性**：(1) 包裝訊息不含目標的 id 或路徑（C4），多條目批次時分不出是哪一個失敗；(2) 非 skill 的目標重疊也印「共享技能目標已被…佔用」（F5）；(3) `swapStrategy: "shared-reuse"` 不在規格枚舉內，人讀也不印；(4) `--json` 錯誤 payload 的字面量在 `cli.mjs` 複製三份，`diff` 那份的 `hostRunning` 分支不可達；(5) `hotUpdated` 在 `src` 已無讀者，`strategy` 欄位 0 個讀者，`rollbackRenameSync` 沒人傳，`phase` 的預設值沒人用；(6) `degradeReason` 是英文，會印給使用者；(7) `planner.mjs:453-455` 的註解說「於還原 bakDir 後」，實際還原包在 `catch {}` 裡沒有驗證；`fs-ops.mjs:191-197` 的 docstring 沒提回滾可能失敗；(8) `tests/installer-e2e.test.mjs:764、774、780` 三處註解寫「必拋 ConflictError」，但四條斷言只比對訊息，沒驗型別或 `code` | 同左 |

兩軸子 agent 意見的處置：Standards 軸 17 條、Spec 軸 1 張逐項表加 7 段，逐條重現或讀碼後 —— 分別併入 N1–N10 與 O1–O8；「junction 回滾用不帶 type 的 `symlinkSync`」未重現，列 O7；「在宿主運行中的機器跑 `npm test` 會不會受影響」已驗：斷言不看本機狀態，只影響耗時（N9）。

### 觀察

| ID | 觀察 |
|---|---|
| O1 | 實機現況：siltloop 的安裝態已於 2026-12-31 22:30:50 建立（外掛 `copy` 11 檔、技能 `cross-review` 為 junction），舊鎖檔已清，`Antigravity.exe` 運行中。前次 O2 的交接欠賬已清 |
| O2 | 遠端 Actions 仍是 4 次 run，最後一次成功在 `ecfc4e3`；本地 5 筆未推，都沒有 run |
| O3 | `tests/hook-fail-open.test.mjs:30-36` 的生產遙測守衛（`~/.zcode/hooks/plugin-telemetry.jsonl` 前後大小相同）在本機有活動的 ZCode 會話時會誤紅：會話自己的鉤子會往那個檔案寫（本輪 1 次，多出 101 bytes），重跑即綠。既有問題，非本提交引入；CI 的 runner 上沒有這個情況 |
| O4 | tarball 62 檔；WSL 比 Windows 多 4 bytes（182,118 對 182,114），與前次相同；`bin/siltloop.mjs` 在 git 為 `100755` |
| O5 | 前次 S3 修復方向的兩個子項沒有做：環境變數名稱的宿主實測依據（前次已標 未驗證）；D0 說明「環境變數指向的目錄不存在」（note 只進 `probeTrace`，D0 只印 `from=default_home_missing`） |
| O6 | 修復前留下的混合鎖，若先卸 copy 條目再卸 junction 條目，仍留無主目錄（F6）；只影響舊碼寫出的鎖檔，而舊碼未推、M1 也只有一個真實 adapter |
| O7 | 回滾連結時用的是不帶 type 的 `symlinkSync`（`src/core/fs-ops.mjs:303`），與同檔的 `createDirLink`（一律 `junction`）不同；沒有 Developer Mode 的 Windows 上可能記成回滾失敗。本輪未重現 |
| O8 | 提交說明只有標題，沒有 body；與倉內慣例一致 |

---

## 6. 併入結論與建議順序

**可併入**（依任務封頂，新發現一律列建議）：阻擋 0、應修 0、建議 10、觀察 8。

前次退回的五項，原缺陷都消失了：實機有安裝態、閘門②有實機輸出且 `doctor` 全綠經唯讀重現；共享目標不再無聲破壞先裝者；宿主偵測接上了四條鏈，鎖定失敗是有策略的包裝訊息；`--home` 回到顯式覆寫；回滾成敗、重算雜湊、`swapStrategy` 都如實。三格 CI、安裝態與實作者的數字逐項相同，29 個變異裡有 14 個被新增或補強的斷言咬住。

保留在三處：B1 的實機證據沒有換掉任何檔案（N5）；S1 的修法引入 N3，退路條件的修法引入 N1、N2；`uninstall` 的錯誤訊息不實（N4）。這些都是這次修復自己帶進來的，不是前次就有的。

建議順序（提交未推，可併進同一張任務單）：

1. **N1、N2**：退回熱更新之前確認還原成功；退路只認兩次目錄 rename 的鎖定錯誤。連帶補第二次 rename 失敗的測試（N8 的第一條）。
2. **N3**：同源 copy 共享目標要能一起更新。M2 的多 harness adapter 就是照這份 planner 長出來的，先修。
3. **N4、N7**：解除安裝的訊息說實話；其餘鎖定路徑也包裝。
4. **N5**：下一次來源真的變更時，補一份有鑑別力的實機輸出。
5. **N6、N8、N9**：雜湊校驗失敗要回滾；其餘鑑別力缺口隨手補；e2e 注入 stub，別每次都呼叫 `tasklist`。
6. **其後**：N10 與前次 G1–G13 還沒做的部分；push 之後確認這幾筆的首輪 CI。
