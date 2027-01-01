# siltloop M3 修復複審（B1 + S1–S5，2027-01-01）

- **專案**：`siltloop`（本倉根目錄；依遷移計畫 §7.1 不抄入含私有標識之本機絕對路徑）
- **任務卡**：#227（複審範圍限 #225 修復提交對照 #223 審查報告之 B1 + S1–S5，以及改動範圍之回歸與連動；不全量重審）
- **審查對象**：`5f1bda6` `fix(m3): address ZCode review B1+S1-S5 (host D5, builtin budget, byte-level reconciliation, link detect, cliDir)`（9 檔，+508／−85）
- **對照文件**：前次審查報告 `docs/review/ZCODE_REVIEW_270101_t223_siltloop_m3.md`、#225 修復報告（歷史位置之遷移前任務單報告）
- **操作紅線**：不修改任何程式碼，僅新增本報告並 commit（不 push）。不讀取亦不引用其他平行審查者報告。
- **結論**：**可併入**。B1 + S1–S5 六項修復均判定**屬實**；無阻擋級新發現，應修 0 條，建議 3 條，觀察 2 條。

---

## 0. 驗證層級總覽（分層明標）

| 層級 | 執行內容 | 結果 | 未驗項目與原因 |
|---|---|---|---|
| **源碼與 Diff** | 逐行核對 `5f1bda6` 全部 9 檔（+508/−85）及周邊連動模組（`doctor.mjs`、`zcode.mjs`、`antigravity.mjs`、`skills-adapter.mjs`、`fs-ops.mjs`、`cli.mjs`、`hash.mjs`、`skill-budget.mjs`） | 邏輯完整、連動一致；發現 3 條邊界建議（R1–R3） | 無 |
| **自動化測試與沙箱探針** | 離線重跑 `npm test`（Node v24.15.0）、`npm run check:links`、`npm run check:tarball`；另於倉外工作區執行 9 項無 symlink 依賴的獨立沙箱探針 | `check:links` PASS（28/28，32 檔）；`check:tarball` PASS（68 檔，201,729 bytes）；`npm test` 156/171 PASS（15 FAIL 全為執行環境沙箱限制，詳 §4）；獨立探針 8/9 PASS（1 FAIL 驗出 R1 邊界） | Windows AppContainer 沙箱阻擋 `symlinkSync`/`mklink`（`EPERM`/`Access is denied`），本輪未實跑 `createDirLink` 相關 junction 測試分支（僅完成源碼核對） |
| **實機證據（B1）** | 交叉核對 #225 修復報告 §3 的實機 `doctor` 輸出、跑前／跑後指紋、A／B／F 對照，與 #223 主審實機基準及本倉實算邊際字符數 | 數學與邏輯完全自洽（詳 §1 B1） | 本輪執行環境未授權存取真實家目錄，**未獨立重跑**實機 `doctor` 與 `cli/plugins` 指紋，僅核對報告證據自洽性 |

---

## 1. B1 + S1–S5 逐項判定

| 編號 | 原問題摘要（#223） | 判定 | 驗證依據（分層） |
|---|---|---|---|
| **B1** | M3 退出閘門在實機上未全數成立，實作者報告零實機證據 | **修復屬實**（實機未重跑，自洽性驗證通過；N8 接管策略仍待 Owner 拍板） | **實機證據核對**：#225 報告補齊三項退出閘門實機唯讀證據：(1) 跑前／跑後三組 SHA-256 指紋完全一致，檔案數（2,991／4／1）與 #223 實機量測相同；(2) `doctor --harness zcode` 人讀輸出在無 `--app-dir`（WARN，8,355 / 30,000，28%，26 條）與帶 `--app-dir`（PASS，18,963 / 30,000，63%，可確定 26 條＋內建 26 條）下，與 #223 基線（8,002／18,610，25 條）皆精確相差 **353 字符**，實算本倉 `.zcode/skills/prepush-ci-analogue` 的 `costOf` 為 352 字符加換行 1 字符 = 353 字符，完全吻合；(3) 市場對帳 `skill-forge` 由 #223 的「內容不同 4、僅換行不同 6」變為「內容不同 5、僅換行不同 5」，精確對應 `5f1bda6` 修改 `skill-budget.mjs` 1 檔；(4) 附上舊倉體檢 A／B／F 並列對照，現況零衝突並明確標示 N8 交 Owner 拍板。 |
| **S1** | `doctor` 的兩項唯讀核查綁在鎖檔條目上，未安裝前不執行 | **修復屬實** | **源碼**：`src/core/doctor.mjs:114-126` 於無鎖檔路徑對已安裝之 `targetAdapters` 執行 `checkContract({ repoRoot, ...envOpts }, [])`，並由實際 `FAIL` 數推導 `ok`/`hardFails`；`:345-356` 於有鎖檔路徑改以 `seenHarnesses ∪ installed targetAdapters` 執行 D5。<br>**測試／探針**：獨立沙箱探針實跑「無鎖檔＋字串預算 → exit 1、D5 FAIL」「異家鎖檔（僅 antigravity 條目）＋負數預算 → exit 1、D5 FAIL」「無鎖檔＋zcode 未安裝 → exit 0、0 筆 D5」全數通過。 |
| **S2** | 預算核查把 `appDir` 寫死空字串，漏算應用自帶技能並假綠 PASS | **修復屬實** | **源碼**：`src/adapters/zcode.mjs:46,93-146` 改為優先採用 CLI `--app-dir`（`src/cli.mjs:24,82,119`），其次回退 `env.ZCODE_WINDOWS_APP_INSTALL_DIR`；找不到應用目錄時降為 `WARN` 並註明「內建技能未計入」，不再給 `PASS`；同時帶出內建條數、啟動日誌 `hostSkillRoots` 自檢與實際 `configJsonPath`（順修 #223 的 N6）。<br>**測試／探針**：`tests/installer-adapters.test.mjs` 的 `metadataBudget` 專測與獨立沙箱探針（缺 `appDir` 必回 `WARN`、內建技能推高至超限必翻 `WARN`）全數通過。 |
| **S3** | 市場對帳只比版本字串，版本同但內容不同仍報「一致」 | **修復屬實** | **源碼**：`src/adapters/zcode.mjs:152-182,270-291` 新增唯讀 `comparePluginTreesByteByByte()`，版本相同時與倉內 `plugins/<name>` 逐檔逐位元組比對，區分內容不同、僅換行不同、快取缺少、快取多出，有任何差異即報 `WARN`，完全一致才報 `PASS`；同時將版本落差提示改為「確認同步」（順修 N6）。<br>**測試**：`tests/installer-adapters.test.mjs` 的 GUI marketplace 對帳專測（含內容漂移、僅換行差異、空目錄缺檔、逐位元組全一致）直接 PASS。 |
| **S4** | `detect()` 缺 `resolvedConfigRoot`、`isLink`、`installState`；兩個環境變數名無依據且漏 `ZCODE_STORAGE_DIR` | **修復屬實** | **源碼**：`src/core/fs-ops.mjs:112-149` 新增共用 `inspectConfigRoot()`（`lstatSync` + `realpathSync`，覆蓋 `installed`／`not_installed`／`broken_link`）；`zcode`、`antigravity`、`skills-adapter` 全部 `detect()` 同步接入；`doctor.mjs:75-86` D0 與 `cli.mjs:262-263` `list` 均輸出 `[link → <real\|broken>]`、`state` 與 `agentsDir`；`zcode.mjs:350,385-403` 移除無依據的 `ZCODE_HOME`/`ZCODE_CONFIG_DIR`，改支援 `ZCODE_STORAGE_DIR` 覆寫 `storage.dir`；`fs-ops.mjs:27-34` 順修 `atomicWriteFile()` 於 `renameSync` 失敗時清理 `.tmp`（#223 N1）。<br>**測試／探針**：獨立探針驗過 `ZCODE_STORAGE_DIR` 覆寫、忽略 `ZCODE_HOME`/`ZCODE_CONFIG_DIR`、非連結 `installState` 與 `atomicWriteFile` 失敗零 `.tmp` 殘留；junction 連結分支因沙箱權限未實跑，已核源碼與 B1 實機 D0 輸出。 |
| **S5** | 預算清單固定讀 `<home>/.zcode/cli`，與 `--config-root` 不一致 | **修復屬實** | **源碼**：`plugins/skill-forge/scripts/skill-budget.mjs:191-192,232` 新增 `cliDir` 參數，將 `config.json`、`installed_plugins.json`、官方外掛快取、`log/` 啟動紀錄與 `userNativeSkillsDir`（`dirname(cli)/skills`）統一對齊傳入之 `cliDir`；`zcode.mjs:92,101,556` 由 `det.cliDir` 貫穿。<br>**測試／探針**：`metadataBudget` 專測與獨立沙箱探針（`--config-root` 指向獨立根且兩邊各有不同原生技能，僅計入 `--config-root` 根內技能）全數通過。 |

---

## 2. 改動範圍回歸與連動檢查

| 檢查面 | 觸發鏈與共享狀態 | 判定 |
|---|---|---|
| **S1 對其他 adapter 的連動** | `doctor.mjs` 無鎖檔／異家鎖檔呼叫 `checkContract(..., [])` → `antigravity.mjs:687-703` 與 `skills-adapter.mjs:225-243` 在 `entries=[]` 時僅檢核已存在的 `config.json` 合法性，不會對空條目誤報 FAIL/WARN | ✅ 無回歸 |
| **`--app-dir` 參數貫穿** | `cli.mjs` `parseCliArgs` → `envOpts.appDir` → `runDoctor` → `zcodeAdapter.checkContract` → `checkZcodeMetadataBudget` → `collectSkills`；未傳時 `opts.appDir=null`，正確回退讀取 `env.ZCODE_WINDOWS_APP_INSTALL_DIR` | ✅ 鏈路一致 |
| **`ZCODE_STORAGE_DIR` 連動** | `zcodeAdapter.detect()` 計算 `agentsDir` → `plan()`（user scope 寫入落點）與 `doctor.mjs` D0（顯示 `agentsDir`）共用同一結果 | ✅ 鏈路一致 |
| **`inspectConfigRoot` 跨 adapter 一致性** | `antigravity.mjs`、`skills-adapter.mjs`、`zcode.mjs` 三者皆補齊 `installState`、`resolvedConfigRoot`、`isLink`，D0 與 `list` 皆能消費 `broken_link` 狀態 | ✅ 鏈路一致（`antigravity` fallback 細節見 O2） |
| **`skill-budget.mjs` 既有呼叫方相容性** | `collectSkills` 新增可選參數 `cliDir = null`，省略時維持原 `join(home, ".zcode", "cli")` 與 `join(home, ".zcode", "skills")`，不破壞獨立腳本與既有測試 | ✅ 向後相容 |
| **單檔原子寫入 `.tmp` 清理** | `fs-ops.mjs` `atomicWriteFile()` 於 `renameSync` 拋錯時清理暫存檔再原樣重拋，不影響呼叫端錯誤包裝與回滾邏輯 | ✅ 無回歸 |

---

## 3. 新發現分級（阻擋／應修／建議／觀察）

### 阻擋（0 條）

無。

### 應修（0 條）

無。

### 建議（3 條）

- **R1（S3 防禦性邊界：`installPath` 為一般檔案時未捕獲 `ENOTDIR`）**：`src/adapters/zcode.mjs:244` 僅以 `existsSync(row.installPath)` 檢查，未確認其為目錄；若 `installed_plugins.json` 的 `installPath` 指向一般檔案，`comparePluginTreesByteByByte()` 呼叫 `walkRelativeFiles()` 會拋出未捕獲的 `ENOTDIR`，導致整支 `doctor` 異常中止（本輪獨立沙箱探針已重現）。建議先檢核 `statSync(row.installPath).isDirectory()` 或以 `try/catch` 轉為 `WARN`。
- **R2（S2 邊界：誤傳不含 `resources/glm/packages` 的 `--app-dir` 仍計 0 條給 `PASS`）**：`src/adapters/zcode.mjs:95` 僅以 `existsSync(effectiveAppDir)` 判定 `appDirFound`。若使用者誤傳上層目錄（目錄存在但無 ZCode 內建套件結構），`collectSkills` 會回傳 `builtin.count === 0` 且仍給 `PASS`。建議至少於 `builtin.count === 0` 且 `resources/glm/packages` 不存在時附加提醒或降為 `WARN`（測試夾具相應調整）。
- **R3（`atomicWriteFile` 寫入階段異常清理）**：`src/core/fs-ops.mjs:26-34` 目前 `try/catch` 只包住 `renameSync`，未包住 `writeFileSync(tmp, ...)`；若磁碟空間不足等情境在寫入中途失敗，仍可能殘留半截 `.tmp`。將 `try` 提前至 `writeFileSync` 前即可一併覆蓋。

### 觀察（2 條）

- **O1**：`plugins/skill-forge/scripts/skill-budget.mjs` 的 `collectSkills()` 已支援 `cliDir`，但其獨立 CLI `main()`（`:413-426`）尚未暴露 `--cli-dir` 參數；目前不影響 `siltloop` 呼叫鏈，日後若需手動對齊非預設根可順手補上。
- **O2**：`src/adapters/antigravity.mjs:539-542` 當預設 `configRoot` 不存在但 `fallbackExists` 為真時，`installed` 為 `true`、`installState` 為 `"installed"`，而 `resolvedConfigRoot` 為 `null`（反映 `selectedRoot` 尚未建立）。屬既有 fallback 語意，對 `zcode` 無影響。

---

## 4. 離線重跑測試結果

環境：Windows + Node `v24.15.0`（於 Windows AppContainer 沙箱內離線執行）。

| 命令 | 結果 | 備註 |
|---|---|---|
| `npm run check:links` | **PASS**（28 條相對連結全部可達，32 檔） | 與 #225 報告一致 |
| `npm run check:tarball` | **PASS**（68 檔，201,729 bytes） | 與 #225 報告一致 |
| `npm test`（`node --test tests/*.test.mjs`） | **156 / 171 PASS，15 FAIL，0 skipped** | 15 筆失敗皆屬執行環境沙箱限制，非 `5f1bda6` 缺陷：11 筆為沙箱阻擋 `symlinkSync(..., "junction")`（`EPERM`）與 `mklink`（`Access is denied`）；1 筆為 Git Bash 沙箱無法建立 `NtCreateDirectoryObject`（`0xC0000022`）；2 筆為沙箱隔離 `homedir()` 影響既有路徑測試（`CLI 失败必须显式`、`resolveSkillTarget`）；1 筆為連鎖於 junction `EPERM` 的 E2E 斷言。`deident-guard`、`M3 zcodeAdapter metadataBudget`（S2/S5）與 `M3 zcodeAdapter GUI marketplace 對帳`（S3）皆直接 PASS。 |
| 獨立無 symlink 沙箱探針（9 案） | **8 / 9 PASS，1 FAIL** | 覆蓋 S1（3 案）、S2（2 案）、S4/N1（2 案）、S5（1 案）全數通過；1 FAIL 驗證出 R1（`installPath` 為檔案時 `ENOTDIR`）。 |
