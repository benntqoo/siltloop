# siltloop M1 提交審查（2026-12-31）

- **Project**：`siltloop`（本倉根目錄；絕對路徑含私有標識，依遷移計畫 §7.1 不抄入）
- **審查對象**：`5666ab0` feat(m1): host detect, EPERM/EBUSY hot-update, dynamic probe, shared skill refcount, and doctor D0/D7（10 檔，+1,386／−101；父提交 `c439b45`）
- **對照文件**：任務檔 `tasks/zcode/261231_2137_review_siltloop_m1.md`、實作者任務單 `tasks/antigravity/261231_2122_siltloop_m1.md` 與報告 `tasks/antigravity/261231_2122_siltloop_m1_report.md`、遷移計畫 `docs/research/siltloop-migration-plan.md` §5 的 M1 列、安裝器規格 `docs/MULTI_HARNESS_INSTALLER_SPEC.md` §8.1（後五者都在來源倉 `zcode-plugin`）；本倉規格 `docs/spec/adapter-skills-spec.md` §1–§3.1；前次審查 `docs/review/ZCODE_REREVIEW_261231_siltloop_m0_final.md`
- **審查方式**：
  - 讀：提交全部 10 檔的 diff 與改動處前後文；三份規格原文。M1 列寫的是「落地 §8.1 三項工程硬要求」，細則在來源倉的安裝器規格 §8.1，比本倉規格 §3.1 的摘要具體得多（寫入路徑接入宿主偵測、`hostRunning`、`swapStrategy`、`detect()` 標準結構、收尾重算雜湊），本報告以三份並列為準。
  - 重跑（倉外 LF 克隆，97 個追蹤檔全為 `i/lf w/lf`）：`ci.yml` 五個步驟照 run 塊原文、以 `bash --noprofile --norc -eo pipefail` 執行 —— Windows + Node 24.15.0、Windows + Node 22.24.0（官方 zip，SHASUMS256 校驗通過）、WSL Ubuntu + Node 22.24.0（官方 tar.xz，`sha256sum -c` 通過，隔離 HOME）。時刻 2026-12-31 21:45–21:46 +0800。
  - 量測：作業系統層的句柄事實 5 種；經 siltloop 的 `update` 路徑、以**真實句柄**（不注入假 ops）跑 9 個情境；共享技能目標 6 種模式與來源組合；`detect()` 優先序 8 個案例；`doctor` D0／D7 邊界 6 個案例；變異 33 個（Windows 全跑，其中 8 個另在 WSL 複核），每次做完即還原，還原後克隆乾淨；真實 `npm pack` → 一次性 prefix → 無關目錄 + 隔離家目錄實跑 3 個指令；對本機真實家目錄與本倉只跑唯讀的 `doctor`／`diff`／`list`。
  - 輔助：Standards、Spec 兩軸子 agent 平行審查（互不可見），兩軸每一條意見都經主審親自重現或讀碼核對後才採計，處置見 §5。
- **操作紅線**：除本報告與 `.zcode/skills/prepush-ci-analogue/SKILL.md`（本輪回讀後的修訂，獨立提交）外，未修改任何已追蹤檔案；未 push、未 force push；對遠端只做唯讀查詢（`git ls-remote` 與 GitHub API）；**未對真實家目錄執行 `install`／`update`**。探針、變異與下載都只放在倉外暫存目錄，收尾已刪除；用過的 WSL 發行版已終止。任務檔明示「commit 不 push」，與審查技能紅線「never commit」相衝突，依技能「較新的 Owner 決定優先」條款照任務檔執行。審查時領先遠端 2 筆（`c439b45`、`5666ab0`），提交本報告後 3 筆，skill 修訂提交後 4 筆。
- **結論**：**退回**。阻擋 1、應修 4、建議 13、觀察 8。熱更新機制本身在沙箱以真實句柄驗證可行、回滾成立，三格 CI 與安裝態數字和實作者報告逐項相同；退回的原因是 M1 退出閘門②沒有任何證據、而且在目前的實機上跑不起來，共享目標在模式或來源不一致時會無聲破壞既有安裝，§8.1 點名的「宿主偵測接入寫入路徑」沒有做。
- **本報告狀態**：已提交留存（未 push）。已按守衛的禁用詞清單、整詞人名與磁碟機絕對路徑自掃，0 命中。

---

## 0. 總覽

### 0.1 逐項結論

| 面向 | 判定 | 一句話 |
|---|---|---|
| 三格 CI 與安裝態 | ✅ 成立 | 161 / 161 / 0 失敗；連結 28 條可達；tarball 62 檔 179,311 bytes；安裝態 3 個指令 exit 0 |
| EPERM／EBUSY 逐檔熱更新 | ✅ 機制成立／⚠️ 收尾未齊 | 真句柄下退路成功、回滾成立、無殘留；缺 §8.1-2 第 4 步的雜湊複核與 `swapStrategy`（S4） |
| M1 退出閘門② | ❌ 無證據 | 實機沒有 siltloop 安裝態，`update` 只會回 `skipped`；規格點名的 `fs.watch` 句柄在沙箱裡重現不出 EPERM（B1） |
| 宿主偵測 | ⚠️ 只接到 `doctor` | 模組與 D0 可用；`install`／`update`／`uninstall`／`list` 都沒接，失敗時回裸系統錯誤（S2） |
| 共享參考計數 | ⚠️ 同模式同源才成立 | junction→copy 無聲破壞並留下無主目錄；不同來源互相覆蓋（S1） |
| 配置根動態探測 | ⚠️ 優先序偏離 | 環境變數壓過 `--home`；`env_missing` 時顯示與安裝根不一致（S3） |
| `capabilities` 契約 | ✅ 欄位齊／⚠️ 一欄無消費者 | 8 欄到位並有斷言；`defaultSkillScope` 在 CLI 路徑不可達（G1） |
| `doctor` D0／D7 | ✅ 四項都在／⚠️ 鑑別力 | 探測失敗靜默、深度檢查在環境變數配置根下被略過（G2、G4） |
| `cwd` 無關 `bin` 回歸 | ✅ | 跨目錄與經目錄連結呼叫皆有測試，三格通過 |

### 0.2 M1 退出閘門狀態

| 閘門 | 出處 | 狀態 | 說明 |
|---|---|---|---|
| ① 模擬 EPERM／EBUSY 單測與 E2E 全綠（含單檔失敗回滾與 N1 保護） | 計畫 §5 | ✅ | 三格綠；回滾、`.tmp` 清理、陳舊檔清理、越界預檢都有變異守護。「非鎖定錯誤不得退回熱更新」沒有測試（G9） |
| ② 不關 Antigravity 直接 `siltloop update` 成功熱更新並顯示 `per-file-atomic`，`doctor` 全綠 | 計畫 §5、規格 §3.1 | ❌ | **B1** |
| 兩個共享 adapter 零衝突、卸一留盤、歸零移除 | 規格 §3.1 | ✅ 字面／❌ 延伸 | 既有 E2E（junction＋junction、同源）通過；混合模式與不同來源違反 D-SK4（S1）；copy＋copy 沒有測試（G9） |
| §8.1-1 宿主運行偵測 | 安裝器規格 | ⚠️ 部分 | 模組、fail-open、`doctor` D0 有；寫入路徑、`hostRunning`、策略提示、`list` INFO 沒有（S2） |
| §8.1-2 逐檔原子寫入 | 安裝器規格 | ⚠️ 部分 | 步驟 1–3 有；步驟 4 的重算雜湊與 `swapStrategy` 沒有（S4） |
| §8.1-3 配置目錄動態識別＋`cwd` 無關 `bin` | 安裝器規格 | ⚠️ 部分 | `cwd` 無關成立；優先序、`detect()` 結構、真實落點解析未齊（S3、G3） |
| `npm test`、連結、tarball 三格全綠 | 規格 §3.2 | ✅ | §4 |

### 0.3 實作者聲明核對

| # | 聲明 | 判定 | 驗證方法 |
|---|---|---|---|
| 1 | `detectRunningHost()`、`listRunningProcessNames()`（`tasklist`／`ps`、逾時與失敗退化）、`isLockError()` | ✅ | 讀檔；單元測試三格綠；本機實跑 `tasklist` 回 388 個進程、比對到 `Antigravity.exe`；注入失敗時 `checked: false`、不拋錯 |
| 2 | 本機實測 `doctor` 偵測到運行中的 `Antigravity.exe` | ✅ | 本機唯讀重跑，D0 三行逐字相同 |
| 3 | `hotUpdateDirectoryFiles()`：包含性預檢、未變跳過、逐檔 `.tmp`＋rename、清陳舊 owned 檔並保留未登記檔、單檔失敗回滾 | ✅ | 讀檔；變異 M10、M12、M13、M14、M11 皆轉紅；真句柄沙箱未登記檔完好。`rolledBack` 旗標的可靠性見 S4 |
| 4 | 整目錄 `renameSync` 遇 EPERM／EBUSY 自動退回熱更新並標 `hotUpdated: true` | ✅ 沙箱／⚠️ 真機 | 真句柄下 3 種情境觸發成功（§3.1）；真實宿主層**未驗證**（B1） |
| 5 | `detect()` 依 `cli_flag` > `env` > `default_home` > `fallback_home` 探測，輸出 `resolvedFrom` 與 `probeTrace` | ✅ 如實／⚠️ 偏離規格 | 變異 M27、M28、M30 轉紅；8 個案例重現（§3.3）；與 §8.1-3 的出入見 S3、G3 |
| 6 | 補齊 §2.1 全部 8 個 `capabilities` 欄位並對所有已註冊 adapter 建立契約斷言 | ✅ | 讀檔；8 欄到位；斷言驗的是欄位形狀 |
| 7 | 不同 harness 共用目標不報 `ConflictError`；卸載僅於參考計數歸零才刪除磁碟目標（回報 `retainedByRefs`） | ⚠️ 同模式同源成立 | 6 種組合實跑（§3.2）；混合模式與不同來源不成立（S1） |
| 8 | `planner` 依 `capabilities` 決定技能路徑與 `--mode auto`，保留 `--scope`、`--mode`、`--config-root` 覆寫 | ✅ | 變異 M05、M06 轉紅；`--config-root` 壓過環境變數。`--home` 的覆寫見 S3 |
| 9 | `D0` 固定在 `D1` 之前回報，即使無鎖檔或鎖檔損毀 | ✅ | 讀檔（三條返回路徑都帶 `paths`、`hostStatus`）；無鎖檔時首行為 D0 |
| 10 | `D7`：深度、`SKILL.md` 實體、`native_first` 遮蔽、`requiresProjectTrust` | ✅ 四項都在 | 變異 M21、M22、M24、M26 轉紅；M25 在 WSL 轉紅、在 Windows 綠（G9） |
| 11 | `cwd` 無關 `bin` 回歸測試 | ✅ | 測試存在，三格綠 |
| 12 | `npm test` 161 pass / 0 fail（151 + 新增 10） | ✅ | 三格重現；新增 4 + 2 + 4 = 10 |
| 13 | `check:links` 28 條全部可達（27 檔） | ✅ | 三格相同 |
| 14 | `check:tarball` 62 檔 179,311 bytes | ✅ | Windows 兩格相同；WSL 179,315 bytes |
| 15 | 測試全綠後 commit、未 push | ✅ | 提交存在；遠端 `main` 在 `ecfc4e3` |

未聲明的閘門②不是 ✅：實作者報告對它一字未提。

### 0.4 新發現

| ID | 等級 | 摘要 | 位置 |
|---|---|---|---|
| B1 | 阻擋 | M1 退出閘門②沒有證據，且在目前的實機上跑不起來；觸發前提未經實機證實 | 計畫 §5、規格 §3.1；`src/core/planner.mjs:211-215` |
| S1 | 應修 | 共享技能目標在模式或來源不一致時，後裝者無聲破壞先裝者的安裝，卸載後留下無主目錄 | `src/core/planner.mjs:121-123、278-300、336-395、464-475` |
| S2 | 應修 | 宿主偵測沒有接入寫入路徑；無法熱更新時只回裸系統錯誤 | `src/cli.mjs:110-203`、`src/core/doctor.mjs:57、89` |
| S3 | 應修 | 環境變數壓過顯式 `--home`；`env_missing` 時顯示的根與安裝的根不一致 | `src/adapters/antigravity.mjs:148-188、225-228` |
| S4 | 應修 | 熱更新收尾：回滾失敗仍標成功、未重算雜湊就寫鎖檔、沒有 `swapStrategy` 與降級原因 | `src/core/fs-ops.mjs:276-306`、`src/core/planner.mjs:383-415`、`src/cli.mjs:240-243` |

建議 G1–G13、觀察 O1–O8 見 §5。

### 0.5 本輪主審自己的失誤（皆已在輪內更正，相關數字以重跑後為準）

1. 三格執行腳本第一版把空的步驟篩選當成已設定，第一格全部步驟被跳過卻顯示正常結束；修正後重跑。
2. 探針的真源副本函式把字串展開成單字元，第一次真句柄探針 7 個情境全數讀不到檔；修正後重跑，並替每支探針加了對照組。
3. 變異腳本第一版的選用參數讀錯位置，33 個變異全被略過，只印出 `final clean=true`；這種「空結果看起來像成功」的輸出本身是個坑，已補「結果筆數必須等於輸入筆數」的斷言後重跑。
4. 變異 M11 第一版無效（只讓回滾迴圈多跑一輪空迭代），改成迴圈永不執行後重做，Windows 與 WSL 都轉紅。

---

## 1. 阻擋

### B1【退出閘門】M1 閘門②沒有證據，而且在目前的實機上跑不起來

- **位置**：遷移計畫 §5 的 M1 列閘門②、本倉規格 §3.1「既有 M1 閘門」；實作者報告 §二（沒有這一項）；`src/core/planner.mjs:211-215`（`update` 對未安裝項回 `skipped`）；`src/cli.mjs:238-248`（輸出只有 `HOT-UPDATE` 標記）。
- **證據**：
  1. 實作者報告的四項驗證是單元／E2E、連結、tarball、唯讀 `doctor`，沒有實機 `update`。全倉 `grep` `swapStrategy`、`per-file-atomic`：0 命中 —— 即使跑成功，輸出也顯示不出閘門字面要求的東西。
  2. 本機唯讀核對：`doctor --scope user` 回 D1 WARN「尚未建立鎖檔」與舊版鎖檔提示；`diff` 對兩個組件都報 `not-installed`；在本倉根跑 `--scope project` 同樣 `not-installed`。siltloop 在這臺機器上還沒有任何安裝態，家目錄仍由舊 harness 管理；現在跑 `siltloop update` 只會得到兩個 `skipped`。
  3. 沙箱以真句柄量觸發前提（§3.1）：Node 的 `fs.watch`（遞迴）盯著插件目錄或其上層時，整目錄 rename **成功**，走的是一般目錄原子切換，熱更新根本沒被觸發。規格 §8.1-2 點名的事實原因是「運行中 IDE 對插件目錄開 `fs.watch` 監聽句柄」—— 純 Node 的 `fs.watch` 在這個 Windows 版本上重現不出 EPERM。真實宿主持的是哪一種句柄、會不會走到退路，只有實機能回答。
  4. 會擋住整目錄 rename 的句柄（工作目錄、開著的檔案），在沙箱裡都讓退路成功並正確回滾。缺的是「真實宿主」這一層，不是機制。
- **情境**：Antigravity 運行中改了插件來源，使用者跑 `siltloop update`。結果可能是 (a) 目錄切換直接成功、沒走到熱更新；(b) 走到熱更新並成功；(c) 被持住的檔案正好要改，exit 1 加一個裸系統錯誤（S2）。三種目前都沒有實機紀錄，而閘門寫的是「成功熱更新並顯示 `per-file-atomic`」。
- **修復方向**（不必照做）：
  1. 先讓實機有 siltloop 的安裝態：依 README 的舊 harness 遷移步驟交接到 siltloop（M0 審查 S4 的那一條）。
  2. 不關 Antigravity，改一個插件來源檔，跑 `siltloop update --harness antigravity` 與 `doctor`，把人讀與 `--json` 輸出原樣貼進實作者報告。
  3. 輸出補上 `swapStrategy` 與降級原因（S4），否則目錄切換與逐檔熱更新只能靠一個標記區分。
  4. 若 Owner 決定把閘門②併到 M2 的實機驗收一起做，在規格 §3.1 與計畫 §5 寫明，不要留白。
- **附註**：實作者的任務單本身沒有列閘門②，實作者照任務單交付；下一張任務單請把它列進去。

---

## 2. 應修

### S1【共享參考計數】模式或來源不一致時，後裝者無聲破壞先裝者的安裝，卸載後留下無主目錄

- **位置**：`src/core/planner.mjs:121-123`（`isSharedSkillCompatible` 只比對 kind 與名稱）、`:278-300`（junction 分支）、`:336-395`（copy 分支，`:367-369` 對共享目標直接 `removeLinkOnly`）、`:464-475`（卸載只看參考計數，不看磁碟上的實際形態）。
- **證據**（沙箱，兩個模擬 adapter 共用 `<專案>/.agents/skills/cross-review`，完整表見 §3.2）：
  - **junction → copy**：B 以 `installed`、`sharedRefCount: 2` 完成，磁碟上 A 的 junction 已被換成實體目錄。`doctor` 對 A 報 **D4 FAIL**「預期為目錄連結但缺失或非連結」；照提示 `update` A 拋 `ConflictError`「目標位置仍有殘留檔案，無法建立連結」，修不回來。先後卸載 B、A 之後鎖檔 0 條，磁碟上仍留 3 個檔（`SKILL.md` 與 `references/` 下 2 檔）—— 已經沒有任何條目能清它，下次安裝會撞「目標位置已存在且未登記於鎖檔」。
  - **copy → junction**：B 拋 `ConflictError`。沒有破壞，但與 D-SK4「多 harness 引用同一技能不觸發 `ConflictError`」相反，錯誤訊息也沒提到共享。
  - **同為 junction 或同為 copy、但來源不同**：B 安裝時無聲改寫共享目標（連結改指 B 的來源，或內容換成 B 的）；`doctor` 對 A 報 FAIL；之後 `update` A 把磁碟翻回 A、`update` B 再翻回去 —— 每一次都讓另一個 harness 變紅。
  - **同模式同源**：junction＋junction、copy＋copy 都正常，卸載乾淨。既有 E2E 只測了第一種。
- **情境**：D-SK5 保留了 `--mode copy` 退路（Codex 沙箱受限時）。先用預設 junction 裝了 A，再對 B 指定 `--mode copy`，就落入第一種。M1 目前只有一個真實 adapter，這條路要到 M2 接上 codex／opencode 才走得到 —— 但 M2 就是照這份 planner 長出來的。
- **修復方向**：共享判定加上「既存目標的形態與本次動作一致」—— junction 分支只在既存連結健康且指向同一來源時復用，否則拋 `ConflictError` 並寫明是哪個 harness 以哪種模式佔用；copy 分支在 `isShared` 而既存為連結、或 owned 檔雜湊不同時同樣拒絕；卸載在參考歸零時依磁碟實際形態清理。三種組合各補一條 E2E。

### S2【§8.1-1】宿主偵測沒有接入寫入路徑：無法熱更新時只回裸系統錯誤

- **位置**：`src/core/host-detect.mjs:63-106`（模組本身完成）；呼叫端只有 `src/core/doctor.mjs:57、89`；`src/cli.mjs:110-203` 的 `list`、`install`、`update`、`uninstall` 都沒有呼叫；`src/core/planner.mjs:376-394`（退路失敗時原樣拋出）。
- **規格原文**（§8.1-1）：「`install`、`update`、`uninstall` 進入寫盤階段前，先跨平台查詢目標 IDE 進程是否正在運行」；「不得靜默失敗或直接拋出裸系統錯誤，必須在人讀輸出與 `--json`（`hostRunning: { running, processes[], strategy }`）明確告知宿主運行狀態與處置策略」；「若本次動作無法安全熱更新……明確提示使用者先關閉指定 IDE 進程後再重試，並保證原安裝態零損毀」；「`doctor` 與 `list` 亦以唯讀 INFO 回報各宿主當前運行狀態」。
- **證據**（真句柄沙箱，§3.1 末兩列）：被持住的正是要改的檔案時，退路正確回滾 —— 磁碟與鎖檔都未變、無殘留、`rolledBack: true`，「零損毀」成立；但經 CLI 跑 `update` 得到 **exit 1**，payload 只有 `error` 一個鍵，內容是 `EPERM: operation not permitted, rename '…\hooks\lib\io.mjs.tmp.<pid>.<時間戳>.2' -> '…\io.mjs'`：沒有宿主狀態、沒有策略、沒有「請先關閉 IDE」，還把內部暫存檔名印給使用者。`list` 的 payload 鍵（12 個）裡沒有任何宿主運行狀態。
- **情境**：這正是 §8.1 開頭記載的原始事故（IDE 運行中更新撞 EPERM）。目前的輸出和 M0 時沒有差別。
- **修復方向**：`executeActions`／`executeUninstall` 進寫盤前呼叫 `detectRunningHost`（可注入，離線測試 fail-open），結果放進 payload 的 `hostRunning`；運行中且可熱更新時提示「將啟用逐檔原子寫入降級模式」並提醒鉤子變更需重開會話才生效；退路失敗時把裸錯誤包成「目標 IDE 運行中且檔案被鎖定，請先關閉〈進程名〉再重試；原安裝態未變」；`list` 加唯讀 INFO；探測失敗輸出 `unknown`（G2）。

### S3【§8.1-3】配置根探測：環境變數壓過顯式 `--home`；`env_missing` 時顯示的根與安裝的根不一致

- **位置**：`src/adapters/antigravity.mjs:148-164`（環境變數）、`:166-173`（預設家目錄）、`:185-188`（`env_missing`）、`:225-228`（`plan()` 的 `effectiveConfigRoot` 只在 `resolvedFrom === "env"` 時採用）。
- **規格原文**（§8.1-3）：優先序「1. 顯式 CLI 參數覆寫（`--config-root` / `--home` / `--root`）；2. 宿主對應環境變數或官方設定指標（依各宿主實測契約宣告）」。
- **證據**（§3.3）：
  - 顯式給 `--home`，該家目錄已有 `~/.gemini/config`；環境另有 `GEMINI_CONFIG_DIR` 且目錄存在 → `list` 報 `from=env`、`configRoot` 是環境變數那一邊，`install --dry-run` 的兩個目標都落在環境變數目錄下。`--config-root` 則正確壓過環境變數。
  - 環境變數指向不存在的目錄、預設家目錄也沒有 config → `list` 報 `from=env_missing`、`configRoot` 是環境變數路徑；`install --dry-run` 卻規劃到 `<home>/.gemini/config/` 下。同一組參數，顯示的根與安裝的根不同。
- **影響**：(1) `GEMINI_CONFIG_DIR` 是另一個產品（Gemini CLI）的環境變數。設了它的機器上，`siltloop --home X install` 會寫到 X 以外 —— M0 時 `--home` 單獨就能隔離全部，這是本提交帶來的回歸。(2) `ANTIGRAVITY_CONFIG_ROOT` 與 `GEMINI_CONFIG_DIR` 是否為 Antigravity 實際讀取的契約，實作者報告沒有量測，本輪無法獨立證實（**未驗證**）；若宿主不讀，裝進去的東西宿主看不到，而 `list` 顯示 `installed=true`。
- **現況的緩和**：現有 E2E 都另外帶 `--config-root` 或走專案級。帶著 `GEMINI_CONFIG_DIR` 跑 `installer-e2e`：9 / 9 過，環境變數目錄下 0 個檔 —— 測試本身沒有外洩。
- **修復方向**：`detect()` 把 `--home` 當顯式覆寫（給了就只探 `<home>/.gemini/…`，除非另有 `--config-root`）；`env_missing` 時 `list` 與 `plan` 取同一個根（建議都回落預設家目錄，並在 D0 說明「環境變數指向的目錄不存在」）；環境變數名補上宿主實測依據，或改成 adapter 可宣告的欄位。

### S4【§8.1-2 第 4 步】熱更新收尾：回滾失敗仍標成功、未重算雜湊就寫鎖檔、沒有 `swapStrategy` 與降級原因

- **位置**：`src/core/fs-ops.mjs:276-306`（回滾的每一步都包在 `catch {}`，`:305` 固定寫 `err.rolledBack = true`；`:257-259` 的陳舊連結與 `:237` 被覆蓋的連結不進日誌；`:296` 是非原子的直寫）、`src/core/planner.mjs:383-415`（退路成功後直接把條目寫進鎖檔）、`src/cli.mjs:240-243`（只有 `HOT-UPDATE` 標記）。
- **規格原文**（§8.1-2 第 4 步）：「重算目標 `ownedFiles` 樹雜湊確認與 `renderedSha256` 一致後，刪除暫存夾並原子寫入鎖檔；執行結果於人讀輸出與 `--json` 記錄 `swapStrategy: "directory-atomic" | "per-file-atomic"` 與降級原因（如 `EPERM on directory rename`）」；第 2 步：「絕不留下新舊混雜的半套狀態」。
- **證據**：讀碼 —— 回滾的任一步失敗都被吞掉，`rolledBack` 仍為 true；之後 `planner` 照常把來源端算出的 `renderedSha256` 寫進鎖檔，沒有對磁碟重算。真句柄沙箱裡的回滾都成功（§3.1），所以這是「規格的保證不成立」，不是「已觀察到回滾失敗」：本輪沒有做出回滾失敗的案例。全倉 `grep` `swapStrategy`、`per-file-atomic`：0 命中。
- **修復方向**：回滾逐檔記錄成敗，失敗時 `rolledBack = false` 並在錯誤上列出未能還原的檔；連結類的刪除也進日誌；退路成功後對目標重算 `hashDirectory(targetPath, ownedFiles)`，與 `renderedSha256` 不符就當失敗處理；結果物件加 `swapStrategy` 與 `degradeReason`，人讀與 `--json` 都有 —— 這也是閘門②能被驗證的前提。

---

## 3. 逐項檢查

### 3.1 熱更新：作業系統事實與真句柄實跑

**作業系統事實**（不經 siltloop；另一個程序持住句柄時，對同一個目錄做 rename）：

| 持住方 | 整目錄 rename | 同目錄其他檔案的 rename | 對被持住檔案的 rename 覆蓋 |
|---|---|---|---|
| 子程序的工作目錄在 `plugin/hooks/lib` | EPERM | 成功 | 成功 |
| 子程序的工作目錄在 `plugin` 本身 | **EBUSY** | 成功 | 成功 |
| Node `openSync(檔, "r")` | EPERM | 成功 | EPERM |
| PowerShell `FileShare.Read` | EPERM | 成功 | EPERM |
| PowerShell `FileShare.None` | EPERM | 成功 | EPERM |

EPERM 與 EBUSY 在現實中都會出現，`isLockError()` 兩個都認是必要的（變異 M16 轉紅）。

**經 siltloop 的 `update` 路徑**（隔離家目錄、copy 模式安裝 `memory-loop` 後改來源：既有檔加一行、另新增一檔；真實 fs ops，不注入）：

| 持住方 | 結果 | 變更落地 | 殘留 | 鎖檔 | 之後 `doctor` |
|---|---|---|---|---|---|
| 無（對照組） | `updated`，目錄原子切換 | 是 | 無 | 已更新 | PASS |
| Node `fs.watch` 遞迴，盯插件目錄 | `updated`，**目錄原子切換**（未觸發熱更新） | 是 | 無 | 已更新 | PASS |
| Node `fs.watch` 遞迴，盯上層目錄 | 同上 | 是 | 無 | 已更新 | PASS |
| 工作目錄在 `hooks/lib` | `updated`，`hotUpdated: true` | 是 | 無 | 已更新 | PASS |
| `openSync` 開著不會改的檔 | `updated`，`hotUpdated: true` | 是 | 無 | 已更新 | PASS |
| `FileShare.Read` 開著不會改的檔 | `updated`，`hotUpdated: true` | 是 | 無 | 已更新 | PASS |
| `FileShare.None` 開著不會改的檔 | 拋 EBUSY（寫入前的漂移預檢讀檔失敗） | 否 | 無 | 未變 | PASS |
| `FileShare.Read` 開著**要改的檔** | 拋 EPERM（單檔 rename），`rolledBack: true` | 否 | 無 | 未變 | PASS |
| 同上，改走 CLI `update --json` | **exit 1**，payload 只有 `error` | 否 | 無 | 未變 | PASS |

- 退路在真實句柄下成立：觸發、逐檔寫入、陳舊檔清理、未登記檔保留都對，父目錄與目標內都沒有 `.tmp`／`.bak` 殘留。
- 回滾在真實句柄下成立：失敗後磁碟與鎖檔逐位元組回到原狀。
- `fs.watch` 那兩列是 B1 的依據：規格點名的句柄在純 Node 下不擋目錄 rename。
- 最後一列是 S2 的依據。

### 3.2 共享技能目標：6 種模式與來源組合

兩個模擬 adapter（`projectSkillsDir: ".agents/skills"`）依序安裝同一個技能到同一個路徑，再依序 `doctor`、`update`、`uninstall`：

| A → B | B 安裝 | 兩者都裝完後 `doctor` | `update` 來回 | 全部卸載後 |
|---|---|---|---|---|
| junction → junction（同源） | `installed`，refs 2 | 兩者 PASS | 都 `unchanged` | 乾淨 |
| copy → copy（同源） | `installed`，refs 2 | 兩者 PASS | 都 `unchanged` | 乾淨 |
| **junction → copy** | `installed`，refs 2；**A 的連結已被換成實體目錄** | A **D4 FAIL**；B PASS | A 拋 `ConflictError` | 鎖檔 0 條，**磁碟留 3 個檔** |
| copy → junction | B 拋 `ConflictError`（未破壞） | 兩者 PASS | — | 乾淨 |
| copy → copy（不同源） | `installed`，refs 2；**磁碟已是 B 的內容** | A **D3 FAIL**；B PASS | A、B 各把磁碟翻回自己那邊 | 乾淨 |
| junction → junction（不同源） | `installed`，refs 2；**連結已改指 B 的來源** | A **D4 FAIL**；B PASS | 同上 | 乾淨 |

根因在 `isSharedSkillCompatible`：只比對 kind 與名稱，沒有核對既存目標的模式、來源與內容（S1）。同源的三種才是 D-SK4 描述的情境，行為正確。

### 3.3 `detect()` 多源探測：8 個案例

| 案例 | `list` 回報 | `install --dry-run` 目標 | 判定 |
|---|---|---|---|
| 環境變數指向不存在的目錄，家目錄無 config | `env_missing`，根＝環境變數路徑 | `<home>/.gemini/config/` | ❌ 顯示與安裝不一致（S3） |
| 同上，家目錄有 config | `default_home` | 家目錄的 config | ✅ |
| 環境變數目錄存在，家目錄也有 config | `env` | 環境變數目錄 | ✅ 一致 |
| **顯式 `--home`（有 config）＋ 環境變數（存在）** | `env`，根＝環境變數目錄 | 環境變數目錄 | ❌ 環境壓過 `--home`（S3） |
| `--config-root` ＋ 環境變數 | `cli_flag` | — | ✅ |
| 不帶 `--scope` | — | 技能落在**使用者級** | ⚠️ 宣告 `defaultSkillScope: "project"` 卻不生效（G1） |
| `detect()` 回傳鍵 | 缺 `resolvedConfigRoot`、`isLink`、`agentsDir`、`installState` | — | ⚠️ §8.1-3 標準結構未齊（G3） |
| 配置根本身是 junction | 無 `isLink`、無真實落點；D0 照印連結路徑 | — | ⚠️ 未解析真實落點（G3） |

### 3.4 `doctor` D0／D7 邊界

| 案例 | 結果 |
|---|---|
| 進程探測失敗（注入 `checked: false`、`error`） | D0 沒有任何宿主那一行；人讀輸出完全看不到「不知道」；錯誤只在 `--json` 的 `hostStatus` 裡（G2） |
| 本機實跑 `tasklist` | 成功，388 個進程，比對到 `Antigravity.exe`，`running: true` |
| 注入失敗的探測器到 `detectRunningHost` | `checked: false`、`running: false`、帶 `error`，不拋錯（fail-open 成立） |
| 同一個深層技能路徑（技能根下兩層） | 在預設配置根下：D7 **FAIL**「技能路徑深度（2）超過 maxSkillDepth=1」；在環境變數配置根下：D7 **PASS** —— 深度檢查被略過（G4） |
| 技能目錄沒有 `SKILL.md` | D7 FAIL（硬失敗）。§3.1 第 4 點只要求「`SKILL.md` 為實體檔案」，這是合理的延伸，列入觀察 |
| 沒有鎖檔 | 首行為 D0；依序報 `repoRoot`、`lockPath`、配置根、宿主狀態；`ok: true` |

### 3.5 §8.1 三項硬要求對照

| 條文 | 實作 | 判定 |
|---|---|---|
| 各 adapter 宣告宿主進程特徵（`hostProcesses`） | `src/core/host-detect.mjs:5-11` 在核心層一張表，鍵是 harness id | ⚠️ 結構不同，功能等價（G7） |
| `install`／`update`／`uninstall` 寫盤前先查 | 只有 `doctor` 查 | ❌ S2 |
| 查詢失敗 fail-open 標 `unknown` | fail-open 有；`unknown` 沒有輸出 | ⚠️ G2 |
| 運行中：人讀與 `--json` 的 `hostRunning` 與策略提示 | 都沒有 | ❌ S2 |
| 無法熱更新時提示先關閉 IDE，保證零損毀 | 零損毀成立；提示沒有 | ❌ S2 |
| `doctor` 與 `list` 以唯讀 INFO 回報 | `doctor` 有；`list` 無 | ⚠️ S2 |
| 第 1 步 先驗後寫 | 暫存目錄完整渲染、JSON 驗證、算 `renderedSha256` 後才碰目標 | ✅ |
| 第 2 步 逐檔原子覆寫、快照、單檔失敗回滾 | 有；回滾失敗被吞 | ✅／⚠️ S4 |
| 第 3 步 owned-only 清理、清空目錄、未登記檔零觸碰 | 有（變異 M13 轉紅；沙箱未登記檔完好） | ✅ |
| 第 4 步 重算雜湊、`swapStrategy`、降級原因、無殘留 | 無殘留成立；其餘沒有 | ❌ S4 |
| 觸發條件：`renameSync(stageDir, targetPath)` 遇 EPERM／EBUSY | 只在第一個 rename（目標 → 備份）失敗且尚未搬走時降級；第二個 rename 失敗會還原後原樣拋錯 | ⚠️ 實測的句柄都擋第一個 rename，影響小（G12） |
| 依 `codePointSort` 遍歷 | `src/core/fs-ops.mjs:202` 用 UTF-16 碼元比較 | ⚠️ 只在星體字元檔名上有別（G13） |
| 配置根優先序：CLI 參數 > 環境變數 > 預設 | `--home` 被環境變數壓過 | ❌ S3 |
| 以 `lstatSync` ＋ `realpathSync` 解析真實落點、辨識 junction | 沒有 | ⚠️ G3 |
| `detect()` 標準結構九欄 | 缺四欄 | ⚠️ G3 |
| `doctor` 先報告，`--json` 頂層 `detected[]` | D0 有；JSON 是 `paths.harnesses`，沒有真實路徑與安裝態摘要 | ⚠️ G3 |
| 真源定位經 `realpathSync`、`--scope user` 與 cwd 無關 | M0 已有，本提交補了回歸測試 | ✅ |

### 3.6 測試重跑

| 環境 | 語法 | `node --test` | 回歸腳本 | 連結 | tarball |
|---|---|---|---|---|---|
| Windows，Node 24.15.0 | 56 檔，exit 0 | 161 / 161 / 0 / 0，7.4 s | 不適用（僅 Linux） | 28 可達（27 檔） | 62 檔，179,311 bytes |
| Windows，Node 22.24.0 | 56 檔，exit 0 | 161 / 161 / 0 / 0，7.9 s | 不適用 | 28 可達 | 62 檔，179,311 bytes |
| WSL Ubuntu，Node 22.24.0 | 56 檔，exit 0 | 161 / 160 / 0 / **1**，0.9 s | PASS=79 FAIL=0 | 28 可達 | 62 檔，179,315 bytes |

欄位依序為測試數 / 通過 / 失敗 / 跳過。WSL 跳過的 1 條是既有的「出貨頁面腳本在 PowerShell 5.1 真跑」，按平台跳過。三格數字與實作者報告逐項相同；相對 M0 終審的基線：測試 151 → 161、連結 19 → 28、語法 55 → 56 檔、tarball 61 → 62 檔。

### 3.7 變異（每個變異先斷言錨點恰好出現一次且檔案真的變了）

20 個轉紅：退路永不觸發、卸載不看參考計數、共享判定一律 false、`defaultSkillMode` 與 `projectSkillsDir` 被忽略、不做「內容未變跳過」、不做回滾、不清 `.tmp`、不清陳舊檔、越界預檢拿掉、`isLockError` 不認 EBUSY、進程名比對改全等、`countTargetRefs` 忽略 `excludeId`、`native_first` 與 `requiresProjectTrust` 提醒拿掉、巢狀 `SKILL.md` 與 `SKILL.md` 存在性檢查拿掉、`detect` 不採環境變數、`installed` 不看 fallback、優先序反轉。

11 個保持綠（測試咬不住）：

| 變異 | Windows | WSL | 意義 |
|---|---|---|---|
| 退路條件拿掉 `isLockError`（任何錯誤都退回熱更新） | 綠 | 綠 | 「非鎖定錯誤不得退回」沒有測試 |
| 內容相同的共享 copy 不復用 | 綠 | 綠 | copy＋copy 共享沒有測試 |
| dry-run 的 `shared` 標記拿掉 | 綠 | — | 未測，人讀也不印 |
| 連結根目錄的拒絕拿掉 | 綠 | 綠 | `fs-ops.mjs:198-200` 無測試 |
| D0 第一行（`repoRoot`、`lockPath`）拿掉 | 綠 | — | 測試只斷言第一個檢查的代號 |
| D0 不報「宿主運行中」 | 綠 | 綠 | 斷言 `includes("運行中")` 被否定文案「未偵測到宿主運行中」滿足 |
| D7 路徑深度檢查拿掉 | 綠 | 綠 | 只測了巢狀 `SKILL.md` |
| D7 單檔 `SKILL.md` 連結檢查拿掉 | 綠 | **紅** | Windows 無 symlink 權限時測試退化為「缺少 SKILL.md」分支 |
| `plan` 不吃環境變數配置根 | 綠 | — | 環境變數對安裝目標的作用沒有測試 |
| 人讀輸出不印 `HOT-UPDATE`／`SHARED`／`RETAINED` | 綠 | 綠 | 人讀輸出無測試 |
| `list` 不印 `resolvedFrom` | 綠 | — | 同上 |

另有 2 個綠不算缺口：既存健康共享連結一律重建（行為等價）；契約斷言刪兩欄（改的是測試自己，只說明那兩欄沒有第二道守衛）。

### 3.8 安裝態

`siltloop-0.1.0.tgz`：62 項，179,311 bytes，解壓 489,707 bytes，含 `src/core/host-detect.mjs`。裝進一次性 prefix，從無關目錄、隔離家目錄呼叫：`list`、`doctor`、`install --dry-run` 皆 exit 0；`doctor` 的 D0 三行齊備，並經安裝態的套件偵測到運行中的 `Antigravity.exe`。Windows 打出的 `bin/siltloop.mjs` 仍為 0644（沿用 M0 的觀察）。

---

## 4. 連動與回歸檢查

### 連動檢查

- **觸發鏈**
  - CLI：`bin/siltloop.mjs` → `src/cli.mjs` → adapter `plan()` → `planSkillAction()`（新）→ `executeActions()` → 退路 `hotUpdateDirectoryFiles()`（新）。源碼 bin、tarball 安裝態兩種入口行為一致。
  - 宿主偵測：`host-detect.mjs` → 只有 `doctor.mjs` 一個消費者。`install`／`update`／`uninstall`／`list` 這四條鏈斷在 `cli.mjs`，是 S2。D0 的文案「更新將自動啟用 EPERM/EBUSY 逐檔原子熱更新」讀起來像由宿主狀態驅動，實際只由 rename 的錯誤碼觸發，兩者沒有連線（G11）。
  - `doctor`：D0 先於 D1，三條返回路徑都帶 `paths` 與 `hostStatus`；D7 掛在逐條目迴圈裡。D0 依逗號拆 `--harness`，既有的條目過濾卻是整串相等 —— `--harness a,b` 時 D0 報兩個、D2–D7 靜默不查（既有行為，本提交讓兩邊口徑出現差異，G6）。
  - CI：`push: main` 與 `pull_request` 觸發 3 格；新增測試都放在既有的三個 `*.test.mjs` 裡，`tests/*.test.mjs` 的萬用字元接得到；兩個守衛測試（去識別化、文件聲明）未動。遠端現有 4 次 run（O1），本提交未推、沒有 run。
  - 鉤子、技能、子 agent：`plugins/`、`skills/`、`subagents/` 未動。
- **共享狀態**

| 共享狀態 | 生產者 → 消費者 | 判定 |
|---|---|---|
| 鎖檔 schema v1 | `executeActions`／`executeUninstall` → `doctor`、`diff`、`computeDiff` | 條目形狀不變、向後相容；新語義是「多筆條目可共用同一 `targetPath`」，只有 `executeUninstall` 認得這件事，`doctor` 與 `diff` 仍逐條目看（S1 的 doctor FAIL 就是這樣來的） |
| `capabilities` 8 個新欄位 | adapter → `resolveSkillTargetDir`、`resolveSkillMode`、`planSkillAction`、D7、契約測試 | 同步；`defaultSkillScope` 沒有 CLI 消費者（G1）；D7 另讀了規格外的 `nativeProjectSkillsDir`（G4） |
| `detect()` 回傳 | adapter → `list`（印 `from=`）、D0 | 既有欄位保留，新增 `resolvedFrom`、`probeTrace`、`projectSkillsDir`；與 §8.1-3 的結構有出入（G3） |
| `doctor` 回傳 | `runDoctor` → CLI `--json` | 三條返回路徑同步新增 `paths`、`hostStatus` ✓ |
| 指令結果物件 | `planner` → `printHuman` | 新欄位 `hotUpdated`、`sharedRefCount`、`retainedByRefs` 有印；dry-run 的 `shared` 沒印（G8） |
| 錯誤物件 | `hotUpdateDirectoryFiles` → `executeActions` → CLI | 新增非標準屬性 `rolledBack`，值不可靠（S4） |
| 宿主進程特徵表 | `host-detect.mjs` → `doctor` | 5 條裡 4 條對應尚未註冊的 harness（G7） |

- **驗證層級**

| 層級 | 實作者 | 本輪 |
|---|---|---|
| 單元（`node --test`） | Windows | Windows Node 24／22、WSL Ubuntu Node 22；33 個變異 |
| 直調 CLI | 唯讀 `doctor` | 真句柄下 `update`（API 與 CLI 兩種）；`detect` 優先序 8 案例；D0／D7 邊界 6 案例 |
| 體檢／靜態 | 連結、tarball 對帳 | 三格；密鑰型樣掃描 |
| 安裝態／產物 | 未做 | 真實 tarball → 一次性 prefix → 無關目錄 3 個指令 |
| 真實作業系統句柄 | 未做（僅注入假 ops） | 5 種句柄事實 + 9 個情境 |
| 真機宿主（Antigravity 運行中 `update`） | **未做、未聲明** | **未驗證**（實機沒有安裝態；B1） |
| GitHub CI | 未做 | **未驗證**（本提交未推） |

### 回歸與範圍

**對基底 `c439b45` 的行為變更**：

1. copy 模式更新：第一個整目錄 rename 遇 EPERM／EBUSY 時退回逐檔熱更新。
2. 共享技能目標：同 kind 同名且同路徑時不再拋「已存在且未登記」；卸載依參考計數保留。
3. `detect()`：新增兩個環境變數來源；`installed` 在只有應用資料目錄時也為 true；多了 `env_missing`、`default_home_missing` 兩種來源標記。
4. `plan()`：`resolvedFrom === "env"` 時以環境變數目錄為配置根。
5. `doctor`：新增 D0（INFO）與 D7（PASS／FAIL／WARN）；payload 多 `paths`、`hostStatus`。
6. CLI：`list` 多印 `from=`；結果行多三種標記。

**範圍外的新增**：核心層的宿主進程特徵表含 4 個未註冊 harness；D7 讀規格外的 `nativeProjectSkillsDir`；技能目錄缺 `SKILL.md` 判 FAIL。

**未動區域**：`bin/`、`skills/`、`plugins/`、`subagents/`、`scripts/`、`.github/`、`README.md`、`.gitignore`、鎖檔 schema、兩個守衛測試。

**倉庫衛生**：遠端 `main` 在 `ecfc4e3`（M0 的 12 筆歷史與 `.agents/skills` 規格已於 2026-12-31 21:08 推出），本地領先 2 筆、落後 0；工作樹乾淨，無暫存、無未追蹤檔。同內容重複檔僅 `plugins/{memory-loop,project-guardrails}/hooks/lib/io.mjs` 一對（既有）。密鑰型樣掃描新增行：0 命中。提交說明只有標題（body 1 byte），與倉內慣例一致。遠端 Actions 共 4 次 run：`f3850c6` 成功、`75d1bd1` 與 `00866d1` **失敗**、`ecfc4e3` 成功（O1）。

---

## 5. 建議與觀察

### 建議

| ID | 建議 | 位置／證據 |
|---|---|---|
| G1 | `defaultSkillScope` 宣告了卻沒有消費者：CLI 的 `--scope` 預設 `user` 並一律透傳，`planSkillAction` 的 `scope ?? defaultSkillScope` 在 CLI 路徑不可達；不帶 `--scope` 時技能仍裝到使用者級，與 D-SK1「專案級為主」相左。M2 落「沉澱技能主／輔落點」前決定：由 adapter 的預設值驅動，或拿掉這一欄 | `src/cli.mjs:31`、`src/core/planner.mjs:84`、`src/adapters/antigravity.mjs:216` |
| G2 | 進程探測失敗時 D0 輸出一行 `unknown`（規格用語），別只放在 `hostStatus`；`running`＋`checked` 兩個布林編三態，收成一個狀態欄位 | `src/core/doctor.mjs:89-100` |
| G3 | §8.1-3 的 `detect()` 結構補齊 `resolvedConfigRoot`、`isLink`、`agentsDir`、`installState`，以 `lstatSync`＋`realpathSync` 解析真實落點；D0 標示配置根是否為 junction；`--json` 提供頂層 `detected[]`。`requiresProjectTrust` 在 `install` 路徑也要提醒（§2.1 寫的是 install／doctor） | `src/adapters/antigravity.mjs:201-211`、`src/core/doctor.mjs:74-102` |
| G4 | D7 的遮蔽檢查讀 `nativeProjectSkillsDir`，這不是 §2.1 的欄位、沒有 adapter 宣告、契約測試也不管；回退值 `.<id>/skills` 對 id 與目錄名不同的宿主會漏報。要嘛寫進規格與契約，要委任由 adapter 提供。深度檢查以重新推導的技能根為準，安裝時的根與推導的根不同就被略過 —— 改以條目自身路徑判斷 | `src/core/doctor.mjs:226-244、270-282` |
| G5 | 重複實作：路徑相等有四份（`doctor.mjs:10` 與 `planner.mjs:38` 的 `samePath`、`lockfile.mjs:88-97`、`doctor.mjs:237` 的手寫 `toLowerCase()`，最後一份在 POSIX 上也忽略大小寫）；`doctor.mjs:13` 的 `SKIP_NESTED_DIRS` 與 `hash.mjs:7` 的 `SKIP_DIRS` 四項相同；`fs-ops.mjs:202` 重寫了 `codePointSort`；`pruneEmptyParents` 與 `removeOwnedFiles` 的空目錄清理重複 | 同左 |
| G6 | `runDoctor` 263 行、返回字面量三份（本提交是替三份各補兩個欄位，沒有合併）；`executeActions` 240 行；D7 區塊可抽成函式，`isSharedSkillCompatible` 與 `sharedWithBatch` 是同一段邏輯兩種寫法 | `src/core/doctor.mjs:50-312`、`src/core/planner.mjs:196-435` |
| G7 | adapter 專有的字面量散在 `capabilities` 之外：`planner.mjs:56` 認得 `"~/.gemini/config/skills"`；`antigravity.mjs:191` 重寫了自己的 `projectSkillsDir`；`host-detect.mjs:5-11` 在核心層硬編碼未註冊 harness 的進程名。規格 §2.1 的方向是「避免各 adapter 散落硬編碼」 | 同左 |
| G8 | 死碼與未用參數：`sameTargetPath`（`lockfile.mjs:94`）零呼叫；`HOST_PROCESS_SIGNATURES` 導出後沒有外部使用者；`signatures`、`platform`、`timeoutMs` 沒人傳；`hotUpdateDirectoryFiles` 的回傳值被唯一呼叫方丟掉；`batchTargets` 存的 `id` 沒人讀；dry-run 的 `shared` 人讀不印 | 同左 |
| G9 | 測試鑑別力缺口（§3.7 的 11 條），優先順序：退路條件的 `isLockError`、D0 宿主運行中的斷言（改比對完整文案或 `subject`＋`running`）、共享 copy＋copy、D7 路徑深度、環境變數對 `plan` 的作用。另：`installer-core.test.mjs:307` 註解說測了「連結根目錄拒絕」但沒有；`:283` 標題含「失敗全量回滾」但失敗路徑在另一條用例 | `tests/installer-core.test.mjs`、`tests/installer-e2e.test.mjs` |
| G10 | 殘留與日誌：程序在寫 `.tmp` 與 rename 之間崩潰，暫存檔之後會被當成「未登記使用者檔」永久保留；陳舊的連結與被覆蓋的連結不進回滾日誌；回滾的第二道路徑是非原子直寫 | `src/core/fs-ops.mjs:237、257-259、296` |
| G11 | 註解與標頭：`planner.mjs:334-335` 的新註解只留流程，刪掉了「為什麼要把未登記檔複製進暫存夾」；`tests/installer-core.test.mjs:1` 與 `tests/installer-e2e.test.mjs:1` 的檔頭列舉涵蓋範圍卻沒加 M1；`fs-ops.mjs:1`、`lockfile.mjs:1` 的檔頭沒續寫熱更新與引用計數 | 同左 |
| G12 | 觸發條件與 §8.1-2 的字面不同：規格寫 `renameSync(stageDir, targetPath)` 失敗時降級，實作只在第一個 rename 失敗時降級。實測的句柄都擋第一個 rename，現況影響小；若日後遇到第二個 rename 才失敗的句柄，會還原後原樣拋錯 | `src/core/planner.mjs:367-394` |
| G13 | 排序口徑：`hotUpdateDirectoryFiles` 用 UTF-16 碼元比較，規格與同一提交裡的 `planner.mjs:139` 都用 `codePointSort`；只在星體字元的檔名上有別 | `src/core/fs-ops.mjs:202` |

兩軸子 agent 意見的處置：Spec 軸 10 條與 4 條存疑、Standards 軸 11 條與 3 條存疑，逐條重現或讀碼後 —— 分別併入 B1、S1–S4、G1–G13；「`normalizeTargetPath` 不做 realpath」未重現，列 O4；其餘皆有對應欄位。

### 觀察

| ID | 觀察 |
|---|---|
| O1 | 遠端已有 4 次 Actions run，其中 `75d1bd1`、`00866d1` 兩次失敗，其後的 `ecfc4e3` 成功。本提交未推，沒有 run；M0 觀察的「CI 從未實跑」自此不再成立 |
| O2 | 實機現況：siltloop 在兩個 scope 都沒有安裝態，家目錄仍由舊 harness 管理（舊鎖檔在）；`Antigravity.exe` 正在運行。M0 審查 S4 的交接路徑還沒走 |
| O3 | tarball 內 `bin/siltloop.mjs` 在 Windows 為 0644（沿用 M0 的觀察）；tarball 62 檔，WSL 比 Windows 多 4 bytes |
| O4 | `normalizeTargetPath` 只做 `resolve`，經 junction 或 `subst` 到達的同一個目錄會算成不同目標，引用計數可能少算 —— 本輪未重現，列觀察 |
| O5 | 技能目錄缺 `SKILL.md` 判 FAIL，超出 §3.1 第 4 點的字面，但可由 D-SK1 推出，合理 |
| O6 | D-SK3 寫 WorkBuddy「強制」`copy`，`resolveSkillMode` 卻允許任何 harness 以顯式 `--mode junction` 覆蓋；§2.1 只說顯式 `copy` 永遠覆蓋。M2 接 workbuddy adapter 前要拍板 |
| O7 | 提交說明只有標題，沒有 body；與倉內慣例一致 |
| O8 | `.agents/`、`.mimosa/`、`.workbuddy/`、`.codegraph/` 未追蹤且已忽略（既有）；本輪的探針、變異腳本、下載的 Node 執行檔都只放在倉外，收尾已刪除 |

---

## 6. 併入結論與建議順序

**退回**：阻擋 1、應修 4、建議 13、觀察 8。

熱更新機制本身經得起真句柄的檢驗：目錄被持住時退路成功、單檔失敗時回滾成立、無殘留、未登記檔完好；三格 CI 與安裝態的數字和實作者報告逐項相同；8 個 `capabilities` 欄位、D0／D7 四項檢查、`cwd` 無關回歸測試都在。退回不是因為這些不成立，而是因為 —— M1 的兩份規範文件都把「不關宿主直接 `update` 成功熱更新」列為退出閘門，它沒有任何證據、實機目前也跑不起來，而且規格點名的觸發句柄在沙箱裡重現不出來；共享目標在混合模式下會無聲破壞既有安裝並留下清不掉的目錄；§8.1 花最多篇幅規定的「宿主偵測接入寫入路徑」只做到了 `doctor` 那一半。

建議順序（提交未推，前兩步可併進同一次修復）：

1. **S1**：共享判定核對既存目標的模式與來源；三種組合各補一條 E2E。這是 M2 多 harness adapter 的地基，先修。
2. **S2、S4**：宿主偵測接入 `install`／`update`／`uninstall`／`list`，退路失敗改成有策略的提示；熱更新收尾補重算雜湊、回滾成敗、`swapStrategy`。
3. **B1**：實機家目錄先交接到 siltloop，再於 Antigravity 運行中跑一次 `update` 並留下輸出；或由 Owner 明文把閘門②移到 M2。下一張任務單把閘門列進去。
4. **S3**：`--home` 回到顯式覆寫的地位；`env_missing` 對齊顯示與安裝根；環境變數名補實測依據。
5. **G9**：先補 `isLockError` 條件與 D0 宿主運行中那兩條斷言，其餘缺口隨手補。
6. **其後**：G1–G8、G10–G13；push 後確認本提交的首輪 CI，並回頭看 O1 那兩次失敗的 run 是否已被 `87c5e9b` 修淨。
