# siltloop M3 審查（2027-01-01）

- **Project**：`siltloop`（本倉根目錄；絕對路徑含私有標識，依遷移計畫 §7.1 不抄入）
- **審查對象**：`399d643` feat(m3): add ZCode adapter with skills/subagents sync, metadataBudget check, and marketplace reconciliation（10 檔，+1021／−11；父提交 `4a254b4`）
- **對照文件**：任務檔 `tasks/zcode/270101_1459_t223_review_siltloop_m3.md`、實作者任務單與報告 `tasks/antigravity/270101_1450_t222_siltloop_m3*.md`（三者皆在來源倉）；規格三份 —— 本倉 `docs/spec/adapter-skills-spec.md`、`docs/research/subagent-hook-support.md`，來源倉遷移計畫 §5 的 M3 列與安裝器規格 §3.2／§3.3／§4.1／§4.2／§5.2／§6／§7／§8.1；舊倉 9 面體檢腳本（來源倉 `scripts/healthcheck.mjs`）；前次審查 `ZCODE_REREVIEW_270101_t220_siltloop_m2_fix.md` 的延續建議
- **封頂**（任務檔）：應修上限 5 條，超出列建議。
- **審查方式**：
  - 讀：`399d643` 全部 10 檔的 diff 與改動處前後文（planner、doctor、fs-ops、lockfile、cli、skills-adapter、技能清單估算腳本）；三份規格的相關段落；舊體檢腳本全文。
  - 重跑：`ci.yml` 五個步驟照 run 塊原文、以 `bash --noprofile --norc -eo pipefail` 執行 —— Windows + Node 24.15.0、Windows + Node 22.24.0（官方 zip，SHASUMS256 校驗通過）、WSL Ubuntu + Node 22.24.0（官方 tar.xz，`sha256sum -c` 通過，隔離 HOME）。倉外 LF 克隆，107 個追蹤檔全為 LF。時刻 2027-01-01 15:23–15:26 +0800。
  - 實機唯讀：對真實家目錄只跑 `list`、`doctor --harness zcode`、`diff`、`install --dry-run`，並直接呼叫兩個檢查函式；跑前跑後對 `cli/plugins` 全樹（2,991 檔）、`agents`、`config.json`、`~/.agents` 各取一次指紋。另讀註冊表與設定的鍵名形狀，以及在宿主程式包裡查設定鍵與環境變數名（只記名稱）。
  - 舊倉 9 面體檢：以來源倉的 LF 淺克隆與原腳本程式碼，只跑與 `zcode` doctor 重疊的 A／B／F 三面；其餘六面與本提交無關，未跑。
  - 沙箱（倉外；`--home`、`--root`、`--lock` 全指向沙箱）：未安裝態的 doctor、預算翻轉、`--config-root` 與環境變數兩種根、`~/.zcode` 為 junction、單檔目標 14 個情境（含以真實句柄持住檔案）。
  - 變異 20 個（單獨克隆；逐個先斷言錨點找得到、檔案真的變了，做完還原，還原後克隆乾淨；結果筆數等於輸入筆數）。綠的再跑一次其餘測試檔（128 案）。
  - tarball：`npm pack`（68 檔）裝進拋棄式前綴，從無關目錄跑 `list` 與唯讀 `doctor`、`install --dry-run`。
  - 衛生：新增的 1,021 行掃描（掃描器先對已知有問題的輸入跑過對照組）、重複內容、遠端位置與 Actions。
  - 輔助：Standards、Spec 兩軸子 agent 平行審查（互不可見），每一條意見都經主審重現或讀碼核對後才採計，處置見 §5.3。
- **操作紅線**：除本報告與 `.zcode/skills/prepush-ci-analogue/SKILL.md`（本輪回讀後的修訂，獨立提交）外，未修改任何已追蹤檔案；未 push；對遠端只做唯讀查詢。**未對真實家目錄執行任何寫入指令**，也沒有在 ZCode 開新會話做驗收 —— 「junction 技能不能被 ZCode 載入」「子智能體能不能派發」兩個宿主端層級，本輪未驗證。探針、克隆、下載、舊倉淺克隆與含本機路徑的輸出都放在倉外暫存目錄，收尾刪除；用過的 WSL 發行版已終止，回到開工前的 Stopped。任務檔明示「commit 不 push」，與審查技能紅線「never commit」相衝突，依技能「較新的 Owner 決定優先」條款照任務檔執行。審查時領先遠端 1 筆（M3 功能提交），提交本報告後 2 筆，skill 修訂提交後 3 筆。
- **結論**：**退回**。阻擋 1、應修 5、建議 11、觀察 12。程式碼品質面是好的：三格 CI 全綠，三項數字與實作者報告逐項相同，子智能體同步保留本機設定的主線有測試守著（20 個變異裡 15 個轉紅），實機上「不篡改市場快取」成立。退回的原因只有一個：M3 的退出閘門在實機上沒有全數成立，而實作者報告裡沒有任何實機證據 —— 兩項唯讀核查在未安裝前根本不執行，預算核查漏掉應用自帶的 26 條技能（實機 27% 對 62%），市場對帳在 33 個檔案有 26 個不同的情況下三個外掛都報「一致」，`~/.zcode` 是連結而 doctor 只報連結路徑。
- **本報告狀態**：已提交留存（未 push）。已用守衛的禁用詞雜湊清單（`git add` 後跑守衛測試）、自寫掃描器（盤符絕對路徑、Unix 家目錄、應用資料目錄名、電郵、令牌型樣、密鑰指派、整詞人名、工作室名片段）自掃，0 命中。

---

## 0. 總覽

### 0.1 M3 退出閘門

閘門原文在來源倉遷移計畫 §5 的 M3 列。實作者報告 §2 只有 `npm test`、`check:links`、`check:tarball` 三行，全文沒有「實機」「9 面體檢」「junction」。

| 閘門子句 | 實作者證據 | 主審實機量測 | 判定 |
|---|---|---|---|
| `siltloop doctor --harness zcode` 先報告動態路徑（交付內容明寫「含 junction 真實路徑」） | 無 | D0 第一行就印出 `configRoot`、來源與 `installed`，順序符合。但實機的 `~/.zcode` 是符號連結（真實落點在另一個磁碟），D0 只印連結路徑，沒有解析後的真實路徑，也沒有連結標記；`detect()` 的回傳值沒有 `resolvedConfigRoot`、`isLink`、`installState` | 部分成立（S4） |
| 與舊倉 9 面體檢零衝突 | 未提及 | 現況沒有衝突：舊體檢 F 面對 4 份子智能體判 4 / 4 一致、A 面版本一致，本提交沒有動到任何安裝態。潛在衝突：本倉的 `subagents/spec-reviewer.md`、`standards-reviewer.md` 比舊倉多一行第三方聲明註解，siltloop 接管後舊體檢 F 面會多 2 個硬失敗。另外，實機 doctor 沒有輸出任何 zcode 的契約檢查，兩邊無從對照 | 未成立，待拍板（B1、N8） |
| 不篡改 ZCode 市場快取 | 沙箱 sentinel 測試 | 實機執行 `list`、`doctor`、`diff`、`install --dry-run` 前後，`cli/plugins` 全樹 2,991 檔、`agents` 4 檔、`config.json`（975 bytes）、`~/.agents` 32 項的指紋全部相同 | 成立 |

### 0.2 實作者聲明核對

| # | 聲明 | 判定 | 驗證方法 |
|---|---|---|---|
| 1 | `capabilities` 全欄，對齊規格 §2.1／§2.2 與調研 §4.3 | ✅ | 契約測試逐欄斷言（`tests/installer-adapters.test.mjs:361-391`）；與 §2.2 的 zcode 列逐欄相同。另有四個宣告層面的疑點 → N4 |
| 2 | `detect()` 的探測優先序 | ✅ 實作如述／⚠️ zcode 只有 `default_home` 一格有斷言 | `src/adapters/zcode.mjs:254-379`；單元測試只斷言 `resolvedFrom === "default_home"` |
| 3 | 支援 `storage.dir` 決定用戶級 `agentsDir` | ✅ 有依據／⚠️ 漏了環境變數覆寫 | 宿主程式包裡查得到 `storage.dir` 設定鍵，用戶級子智能體目錄是 `storageRoot/agents`，與 adapter 的落點一致；宿主另以 `ZCODE_STORAGE_DIR` 覆寫同一個值，adapter 沒讀（S4）。實機設定檔沒有 `storage` 鍵（O3） |
| 4 | 技能共享 `.agents/skills`，與 antigravity 等共用參考計數 | ✅ | E2E（`tests/installer-e2e.test.mjs:1040` 起）：`antigravity,zcode` 同裝，卸載 zcode 後共享連結保留 |
| 5 | 子智能體同步並保留本機 `model`／`thoughtLevel` | ✅ 主線／⚠️ 邊界 | 單元測試與 E2E 步驟 3–4；M01、M08、M12、M13、M18 轉紅。邊界見 N3 |
| 6 | `metadataBudget` 檢查：字串／非正數 FAIL、85% 警戒、超限 WARN | ✅ 判定邏輯／❌ 用量數字與可達性 | M02–M04 轉紅；但內建技能漏算（S2）、未安裝前不執行（S1）、根目錄不一致（S5） |
| 7 | 市場對帳唯讀、不碰 `plugins/cache/` | ✅ 唯讀／❌「一致」的判準 | 沙箱 sentinel 與實機指紋不變；只比版本字串（S3） |
| 8 | 單檔目標：D3／D5 FAIL、`update` 修復並續留本機設定、owned-only 卸載 | ✅ | E2E 步驟 3–6；M17 轉紅。失敗路徑與異常形態 → N1 |
| 9 | `host-detect` 新增 zcode 簽名 | ✅ | M11 轉紅；實機 `list` 報 `running`，命中 `ZCode.exe` 與 `zcode-runtime-host.exe` |
| 10 | README 補充 zcode 支援說明 | ✅ 有寫／❌「doctor validates …」只在安裝後成立 | `README.md:40`；實機 doctor 零 D5（S1） |
| 11 | `npm test` 170 / 170 | ✅ | 三格重現（§3.8） |
| 12 | `check:links` 28 / 28（31 檔） | ✅ | 三格相同 |
| 13 | `check:tarball` 68 檔，199,590 bytes | ✅ | Windows 兩格相同；WSL 199,594 bytes |
| 14 | commit 不 push | ✅ | 遠端 `main` 在 `4a254b4`，領先 1 筆 |
| 15 | （里程碑）M3 完成 | ❌ | 退出閘門未全數成立（B1） |

### 0.3 新發現

| ID | 等級 | 摘要 |
|---|---|---|
| B1 | 阻擋 | M3 退出閘門在實機上未全數成立，實作者報告零實機證據；任務單也沒列閘門 |
| S1 | 應修 | `doctor` 的兩項唯讀核查綁在鎖檔條目上，未安裝前不執行（實機零 D5、exit 0） |
| S2 | 應修 | 預算核查把 `appDir` 寫死成空字串，應用自帶的技能全部漏算，降級懸崖前會假綠 |
| S3 | 應修 | 市場對帳只比版本字串；版本相同、內容不同仍報「對帳一致」（實機 33 檔裡 26 檔不同） |
| S4 | 應修 | `detect()` 沒有回傳真實路徑、連結標記與安裝態；兩個環境變數名沒有實測依據，並漏掉宿主的覆寫變數 |
| S5 | 應修 | 預算核查的技能清單固定讀 `<home>/.zcode/cli`，與偵測到的根不一致 |
| N1 | 建議 | 單檔寫入的失敗與異常路徑：`.tmp` 殘留、目標變成目錄時五個指令以原始堆疊結束、卸載卡住、四條路徑零測試 |
| N2 | 建議 | 測試洞：D5 子智能體分叉的失敗路徑沒人守；「一致」夾具用空目錄也能過 |
| N3 | 建議 | `mergeLocalAgentSettings` 的三個邊界：BOM、來源預設值被丟、換行被改 |
| N4 | 建議 | 宣告與行為不符：`tier: "tier1"`、`hookTrustGate`、`hookProtocol` 的值、多出的一個欄位 |
| N5 | 建議 | 重複：`detect()` 第三份複本、`SUBAGENT_NAMES` 兩份；D0 沒印子智能體落點 |
| N6 | 建議 | 訊息：預算訊息寫死路徑；已裝版較新仍說「請更新」 |
| N7 | 建議 | 實機遷移路徑：exit 3 沒有提示、`--force` 沒有備份就覆寫；README 沒有遷移說明 |
| N8 | 建議 | 「零衝突」需要拍板：接管後舊體檢 F 面多 2 個硬失敗 |
| N9 | 建議 | M2 複審點名「併入下一次實機驗收」的兩項沒有做 |
| N10 | 建議 | 調研文件的概括語句與 adapter 的 `skillPrecedence` 相反 |
| N11 | 建議 | `supportsJunction: "unverified"` 仍待實機驗證，而且沒有消費者 |

### 0.4 主審自己的失誤（皆已在輪內更正）

1. 沙箱探針第一版在自己的準備步驟上拋錯（少建一個目錄），而輸出攢到最後才印，第一輪結果全丟。改成每行落地後重跑。
2. 環境變數那一格第一次帶了 `--home`，環境變數依優先序被壓掉，看起來像「市場對帳找不到註冊表」。拿掉 `--home` 重測才對。
3. 快取對來源倉的逐位元組比對，第一次拿來源倉的工作樹（CRLF）去比，`project-guardrails` 得到 12 / 12 不同；換成 LF 淺克隆後是 0 / 12。舊體檢 B 面的實跑也因此改用 LF 克隆。
4. 行內 `node -e` 的比對式多一個右括號，整段沒跑；改成腳本檔。
5. tarball 安裝態那一段，遮蔽家目錄的路徑替換寫成了 Git Bash 形式，沒有遮到。只出現在主審自己的工具輸出裡，沒有進任何檔案。
6. 變異 M19 原本預期轉紅，實測是綠 —— 單檔的越界檢查兩種寫法等價，是主審預期錯了。

---

## 1. 阻擋

### B1：M3 退出閘門在實機上未全數成立，且沒有實機證據

**證據。** 閘門三個子句的量測見 §0.1。「先報告動態路徑」只做到連結路徑（S4）；「與舊倉 9 面體檢零衝突」目前成立，但 siltloop 一接管子智能體就會讓舊體檢 F 面多 2 個硬失敗，而且實機的 doctor 沒有輸出任何 zcode 契約檢查（S1），兩邊沒有可比對的判定；「不篡改市場快取」成立，但這一條是主審量的，不是實作者量的。

**任務單漏列。** 實作者的任務單只寫「skills／subagents 同步、metadataBudget 檢查、GUI marketplace 對帳、capabilities 全權……測試全綠 commit 不 push」，沒有閘門原文。實作者照任務單做完，報告自然只有三個測試數字。

**受影響情境。** 這是里程碑提交：閘門沒有量過，M3 就不能宣告完成，下一個里程碑（M4）與「來源倉功能凍結」的節奏都建立在 M3 通過之上。

**修復方向。**

1. 對真實家目錄跑一次 `siltloop doctor --harness zcode`（唯讀），把人讀輸出貼進報告；跑前跑後取 `cli/plugins` 的指紋。
2. S1–S4 修完之後重跑第 1 步，並以來源倉的體檢腳本跑 A／B／F 三面，與 doctor 的判定並列。
3. 「零衝突」怎麼處理由 Owner 拍板（N8）。
4. 之後的里程碑任務單把退出閘門原文列進去，並寫明要哪一層的證據。

---

## 2. 應修

### S1：`doctor` 的兩項唯讀核查綁在鎖檔條目上，未安裝前不執行

**證據。** `src/core/doctor.mjs:103-122`：沒有鎖檔時只印 D0 與一句 D1 警告就返回；`:149`：`seenHarnesses` 只收集鎖檔條目的 harness；`:328-335`：D5 只對這些 harness 呼叫 `checkContract`。預算核查與市場對帳都在 `checkContract` 裡（`src/adapters/zcode.mjs:457-473`）。規格 §6 的 D5 與 §4.2 的 ZCode 列把它們定義為宿主設定的唯讀核查，與 siltloop 自己裝了什麼無關。`README.md:40` 寫「`doctor` validates `skills.metadataBudget` and reconciles GUI marketplace plugins」。

**情境。**

| # | 狀態 | doctor 結果 |
|---|---|---|
| 1 | 實機：預算 30000（合法）、鎖檔裡只有 2 筆 antigravity 條目 | exit 0、0 硬失敗、0 警告；D0 三行、D1 一行，沒有任何 D5 |
| 2 | 沙箱：預算寫成字串、沒有鎖檔 | exit 0、`hardFails=0`；只有「尚未建立鎖檔」一句警告 |
| 3 | 沙箱：同上，再裝進一個 zcode 技能 | exit 1；D5 FAIL「必須為正數」＋市場警告 |
| 4 | 沙箱：預算是字串、鎖檔只有 antigravity 條目 | exit 0；D5 零條 |

同一個壞掉的設定，結論是 exit 0 還是 exit 1，只看鎖檔裡有沒有 zcode 的條目。遷移前「先看看狀況對不對」正是這兩項核查最該發揮作用的時候。

**修復方向。** 把宿主層檢查（預算、市場對帳）與條目層檢查分開：宿主層對被點名的 harness 一律執行（建議以 `installed` 為前提，免得沒裝 ZCode 的機器跑 `--harness all` 多出警告），沒有鎖檔的返回路徑也要先跑完；條目層維持現狀。補一條「沒有鎖檔＋壞預算 → exit 1」的 E2E。

### S2：預算核查漏算應用自帶的技能

**證據。** `src/adapters/zcode.mjs:45` 把 `appDir` 預設成空字串，`:90` 原樣傳給 `collectSkills`，蓋掉了該腳本自己的預設。`plugins/skill-forge/scripts/skill-budget.mjs:255-300`：內建技能只在 `appDir` 存在時才計入，否則只留一句 `notes`（「没找到应用安装目录：应用自带的 skill 未计入」），而 `notes` 在 adapter 沒有被讀，訊息照樣給 PASS「用量健康」。

**量測。**

| 情境 | doctor 路徑 | 計入內建之後 |
|---|---|---|
| 實機，預算 30000 | PASS，8,002 / 30,000（27%），25 條 | 18,610 / 30,000（62%）；內建 26 條、10,582 字符 |
| 實機的技能集，預算 20000（宿主預設值） | PASS，8,002 / 20,000（40%） | 18,610 / 20,000（93%），依 85% 警戒線應為 WARN |
| 沙箱，預算 800，內建 2 條 | PASS「用量健康（估算 0 / 800，0%；共 0 條）」 | 851 / 800（106%），整份清單會降級成只有名字 |

實機的自檢數字：宿主最近一次啟動記錄 19 個帶技能的外掛根，腳本計 21 個 —— 這個落差同樣沒有呈現給使用者。

**修復方向。** 不要用空字串蓋掉預設；給 doctor 一個指定應用目錄的參數，或沿用腳本讀的環境變數。找不到應用目錄時，把「內建未計入」寫進訊息，並且不要在這種狀態下給 PASS；指令稿自己的自檢（宿主記錄的根數對腳本計的根數）一併帶出。

### S3：市場對帳只比版本字串

**證據。** `src/adapters/zcode.mjs:152-206`：版本取自註冊表列或安裝目錄的 manifest，與倉內 manifest 比字串，相同即 PASS「對帳一致」，沒有任何內容比對。規格 §4.2 的 ZCode 列寫的是「僅對帳 `installed_plugins.json` 與 B 面逐位元組」；B 面是舊體檢的「安裝快取逐位元組（激活 installPath ↔ 倉庫源）」。

**量測（實機，唯讀）。**

| 外掛 | 已裝＝倉內版本 | 安裝快取對本倉來源（逐檔） | doctor |
|---|---|---|---|
| `memory-loop` | 1.2.0 | 11 檔：2 相同、6 只差換行、3 內容不同 | PASS |
| `project-guardrails` | 1.1.15 | 12 檔：5 相同、7 內容不同 | PASS |
| `skill-forge` | 1.2.3 | 10 檔：6 只差換行、4 內容不同 | PASS |

合計 33 檔：7 相同、12 只差換行、14 內容不同（例如 `hooks/lib/io.mjs`、`hooks/lib/guard.mjs`、`hooks/lib/project.mjs`、`.zcode-plugin/plugin.json`）。三個外掛的 doctor 判定都是「GUI marketplace 對帳一致」。

單元測試的「一致」夾具也印證了判準有多寬：安裝目錄是空的、沒有 manifest，只靠註冊表列的版本字串就 PASS（N2）。

**修復方向。** 二選一：(a) 照 §4.2 做只讀的逐位元組對帳，版本相同但內容不同時給 WARN 並說明差幾檔；(b) 明確把檢查限定為版本對帳，訊息不要寫「一致」，並在規格 §4.2 記下取捨。選哪一種取決於遷移計畫 §7.2「ZCode 市場通道」怎麼定 —— 快取裡的內容該對齊本倉還是舊市集，目前還沒拍板（O7）。

### S4：`detect()` 的回傳結構與探測來源

**證據。** `src/adapters/zcode.mjs:363-379` 回傳 14 個鍵，沒有 `resolvedConfigRoot`、`isLink`、`installState`；`:268` 與 `:362` 只用 `existsSync`，沒有 `lstatSync`／`realpathSync`；D0（`src/core/doctor.mjs:78`）只印 `configRoot`。M3 交付內容原文是「動態識別 `~/.zcode`（含 junction 真實路徑）」；安裝器規格 §8.1 第 3 點要求 `detect()` 回傳標準化結構並在 doctor 標示是否為 junction。同一個缺口在 M1 審查記為 G3（其他 adapter 同缺），M3 把它寫成了交付項。

**量測。** 實機 `~/.zcode` 是符號連結，真實落點在另一個磁碟；沙箱把 `~/.zcode` 做成 junction 之後，安裝成功、D3 PASS，但 D0 與 `--json` 的 `paths.harnesses.zcode` 都只有連結路徑，鎖檔記的也是連結路徑。

**探測來源。** `:277` 宣告的兩個環境變數名，在宿主程式包裡查不到依據：`ZCODE_CONFIG_DIR` 零命中；`ZCODE_HOME` 只出現在遙測裝置碼的計算裡。查得到的目錄覆寫是 `ZCODE_DATA_BASE_DIR`（用途主審沒有追到底）與 `ZCODE_STORAGE_DIR`（對應 `storage.dir`，會改變用戶級子智能體目錄）。規格 §8.1 要求環境變數「依各宿主實測契約宣告」。設了 `ZCODE_STORAGE_DIR` 的機器，宿主讀的子智能體目錄與 adapter 寫的不是同一個。

**修復方向。** `detect()` 補上 `resolvedConfigRoot`（`lstatSync` 加 `realpathSync`）、`isLink`、`installState`，D0 與 `--json` 帶出來；環境變數名以實測為準，拿掉沒有依據的名字、補上 `ZCODE_STORAGE_DIR`。三個 adapter 各有一份 `detect()`，這些欄位適合收進共用工廠（N5）。

### S5：預算清單的根目錄與偵測結果不一致

**證據。** `src/adapters/zcode.mjs:90` 把 `homeDir` 傳給 `collectSkills`，而該腳本固定讀 `<home>/.zcode/cli` 下的設定與註冊表（`plugins/skill-forge/scripts/skill-budget.mjs:192`、`:249`）。同一個 `checkContract` 裡，市場對帳（`:466`）用的是偵測到的 `det.cliDir`。

**量測（沙箱）。**

| # | 根的來源 | 市場對帳讀到 | 預算清單讀到 |
|---|---|---|---|
| 1 | `--config-root` 指向沙箱的另一個根，註冊表裡有一個帶長描述技能的外掛 | 該外掛 PASS | 「估算 0 / 20000，0%；共 0 條」 |
| 2 | 環境變數 `ZCODE_HOME` 指向同一個根（不帶 `--home`） | 該外掛 PASS | 「估算 8002 / 20000，40%；共 25 條」，讀的是真實家目錄的技能 |

預算值取自偵測根的 `config.json`，內建外掛的啟用狀態卻取自 `<home>/.zcode/cli/config.json`。

**修復方向。** `collectSkills` 接受 `cliDir`（或 `home` 以外的根）參數，adapter 把 `det.cliDir` 傳進去；補一條「`--config-root` 之下兩邊讀同一個根」的測試。

---

## 3. 逐項檢查

### 3.1 B1：退出閘門的實機量測

**實機 doctor 的完整輸出（唯讀）。** exit 0，`ok=true`，0 硬失敗、0 警告：D0 三行（倉根與鎖檔路徑；`configRoot=~/.zcode`，來源 `default_home`，`installed=true`，技能目錄 `~/.agents/skills`；宿主進程運行中），D1 一行（鎖檔合法，2 筆登記）。沒有 D2–D7，沒有任何 zcode 的預算或市場檢查。

**與舊體檢對照（原腳本、LF 淺克隆、只跑 A／B／F）。**

| 面 | 結果 | 與本提交的關係 |
|---|---|---|
| A 版本三方對帳 | 4 個外掛的 manifest、市集、已裝版本全部一致 | 一致 |
| B 安裝快取逐位元組 | 2 個外掛一致；`memory-loop` 9 處、`skill-forge` 10 處與來源倉 HEAD 不同 | 來源倉自己的既有漂移，與本提交無關 |
| F 分發源對安裝態 —— 子智能體 | 4 / 4 一致 | 本倉來源對其中 2 份不一致（多一行第三方聲明註解，正文其餘相同） |
| F 分發源對安裝態 —— 技能 | 3 個既有漂移（`doc-protocol` 與另外兩個技能） | 既有，與本提交無關 |

**「零衝突」怎麼讀。** 今天沒有衝突：siltloop 沒有動過安裝態，舊體檢對子智能體的判定是 4 / 4 一致。但只要使用者照 siltloop 的方式接管子智能體（實機上要 `--force`，見 N7），舊體檢 F 面就會對 `spec-reviewer.md`、`standards-reviewer.md` 報「分發源 ≠ 安裝態」。差異只是本倉依授權邊界多加的一行歸屬宣告，不可能也不應該移除；要解的是流程：來源倉先收掉 F 面對子智能體的檢查、或先封存來源倉、或接受這 2 個硬失敗。這要 Owner 定。

**「不篡改快取」的證據。** 見 §0.1 第三列。`--force --dry-run` 也只讀不寫。

**殘留。** 主審沒有對真實家目錄做任何安裝或更新，宿主端兩個層級未驗證（N11）。

### 3.2 S1：doctor 的可達性

見 §2 的 S1 情境表。補充兩點：實機的鎖檔（`~/.agents/.siltloop-lock.json`）裡有 2 筆 antigravity 的用戶級條目，是先前里程碑實機驗證留下的，所以實機 doctor 走的是「鎖檔合法、但沒有 zcode 條目」那條路，連「尚未建立鎖檔」的警告都沒有，整份報告看起來全綠。tarball 安裝態的結果相同（`doctor` exit 0、無 D5；`install --dry-run` 在 `doc-protocol` 停下，exit 3）。

### 3.3 S2：預算數字

見 §2 的 S2 量測表。實機兩組數字來自同一個技能集：doctor 路徑與 `collectSkills` 帶應用目錄各跑一次；預算 20000 那一組是同一技能集配上宿主預設值的結果。

### 3.4 S3：對帳判準

見 §2 的 S3 量測表。實機的註冊表形狀與 adapter 的假設一致：列有 `id`、`name`、`marketplace`、`version`、`installPath` 等鍵；`config.json` 的 `plugins.enabledPlugins` 以「名字@市集」為鍵，三個外掛都是 `true`；`row.id` 與這些鍵對得上。停用、路徑不存在、版本落差三條分支的判定邏輯正確（M05–M07 轉紅）。

### 3.5 S4：`detect()` 與探測來源

見 §2 的 S4。沙箱細節：`~/.zcode` 做成 junction 後，用戶級安裝 `implementer` exit 0，D3「可移植雜湊一致」，D0 那一行沒有「junction」「連結」等字樣，`paths.harnesses.zcode` 的 14 個鍵如 §0.2 第 2 列。

### 3.6 S5：根目錄不一致

見 §2 的 S5 量測表。

### 3.7 做對的部分

- **未登記檔的保護對單檔成立。** 沙箱：既有未登記的 `implementer.md`，`install` exit 3，原檔不動。實機：`install --dry-run` 在 `doc-protocol` 停下，exit 3。
- **保留本機設定的主線。** 只改 `model`／`thoughtLevel` 時，`diff` 判 in-sync、`update` 判 unchanged、`doctor` PASS 並列出保留值；正文被竄改時 D3 FAIL，`update` 修復並續留本機設定（E2E 步驟 3–4）。M01、M08、M12、M13、M18 五個變異都轉紅。
- **比對函式與舊體檢是同一套。** `src/core/agent-def.mjs` 裡拆前言、取本機鍵、濾本機鍵的三個正則，與來源倉體檢腳本逐字相同。
- **共享技能的參考計數。** `antigravity,zcode` 同裝，卸載 zcode 後共享連結保留；卸載只動登記檔，使用者自訂代理與 `plugins/cache/` 完好（E2E 步驟 1、6）。
- **宿主進程偵測。** 實機 `tasklist` 的影像名 `ZCode.exe`（24 個行程）與 `zcode-runtime-host.exe`（6 個）都命中簽名，`list` 報 `running`。
- **`storage.dir` 的落點。** 宿主程式包裡，用戶級子智能體目錄是 `storageRoot/agents`、專案級是 `<專案>/.zcode/agents`，與 adapter 的兩個落點一致。

### 3.8 三格 CI（LF 克隆，107 檔）

| 步驟 | Windows Node 24.15.0 | Windows Node 22.24.0 | WSL Ubuntu Node 22.24.0 |
|---|---|---|---|
| 語法（62 檔） | exit 0 | exit 0 | exit 0 |
| `node --test tests/*.test.mjs` | 170 / 170 / 略過 0，49.6 s | 170 / 170 / 0，33.4 s | 170 / 169 / **1**（既有的 PowerShell 用例），2.2 s |
| `entrypoints.test.sh` | 不跑 | 不跑 | PASS=79 FAIL=0 |
| `check-md-links` | 28 條可達（31 檔） | 同左 | 同左 |
| tarball 對帳 | 68 檔 / 199,590 bytes | 同左 | 68 檔 / 199,594 bytes |

與 M2 修復提交的基線相比：測試數 165 → 170（新增 5 個案例：契約檔 3 個、子智能體檔 1 個、E2E 1 個；契約斷言那條既有案例是改寫）；語法檔 61 → 62；tarball 193,733 → 199,590 bytes；Windows 測試耗時 28.6 s → 33.4 s（M3 的 E2E 多了一次兩家同裝、三次 doctor、兩次 `update`）。Node 24 那一格的 49.6 s 是在兩個子 agent 平行審查時量的，不代表回歸。

### 3.9 變異（20 個，全部落地並還原，還原後克隆乾淨）

三份相關測試檔共 29 案；綠的再跑其餘測試檔 128 案（與本提交無關的遙測守衛檔除外）。

| ID | 改壞什麼 | 結果 | 讀法 |
|---|---|---|---|
| M01 | `mergeLocalAgentSettings` 不保留本機設定 | 紅（3 案） | 有測試守著 |
| M02 | 預算寫成字串也接受 | 紅 | 有 |
| M03 | 超限不報 WARN | 紅 | 有 |
| M04 | 警戒線 85% 改成 99% | 紅 | 有 |
| M05 | 對帳不檢查停用 | 紅 | 有 |
| M06 | 對帳不檢查登記路徑 | 紅 | 有 |
| M07 | 對帳不比版本 | 紅 | 有 |
| M08 | `plan()` 不讀既有檔 | 紅（2 案） | 有 |
| **M09** | `checkContract` 的子智能體一律判合規 | **綠**（其餘也綠） | **無測試**（N2） |
| M10 | `detect()` 忽略 `storage.dir` | 紅 | 有 |
| M11 | 宿主簽名拿掉 zcode | 紅 | 有 |
| M12 | 漂移判定改比整檔 | 紅 | 有 |
| M13 | 鎖檔不存 `portableSha256` | 紅 | 有 |
| M14 | `update` 的未變動判定對單檔永不成立 | 紅 | 有 |
| **M15** | 單檔寫入遇鎖不包裝 | **綠**（其餘也綠） | **無測試**（N1） |
| **M16** | 單檔寫入前不先移除連結 | **綠**（其餘也綠） | **無測試**（N1） |
| M17 | 卸載不刪單檔 | 紅 | 有 |
| M18 | doctor D3 單檔改比整檔 | 紅 | 有 |
| **M19** | doctor 的越界基準改回整檔路徑 | **綠**（其餘也綠） | 兩種寫法對單檔等價，只有 `..` 會被擋 |
| **M20** | doctor D3 單檔不再拒絕連結 | **綠**（其餘也綠） | **無測試**（N1） |

合計：15 紅、5 綠。

---

## 4. 連動與回歸檢查

### 連動檢查（固定必查）

**觸發鏈**

| 鏈路 | 驗到哪一層 | 判定 |
|---|---|---|
| `doctor --harness zcode` → D0 → 鎖檔 → D5 `checkContract` | 真實家目錄（唯讀）＋沙箱 | ❌ D0 有、D5 無（S1） |
| `checkZcodeMetadataBudget` → `collectSkills` | 沙箱＋實機直接呼叫 | ❌ 內建漏算（S2）、根不一致（S5） |
| `reconcileZcodeMarketplace` ← 偵測到的 `cliDir` 與 `config` | 沙箱＋實機直接呼叫 | ⚠️ 只比版本（S3） |
| `install`／`update` → `plan()` → 單檔動作 → `executeActions` 單檔分支 → 鎖檔 `targetType: "file"` | 沙箱 E2E；持住檔案的失敗路徑 | ✅ 主線通；失敗路徑留 `.tmp`（N1） |
| `diff`／`update` → `isInstallDrifted`（可移植雜湊） | 沙箱；M12、M13、M14 轉紅 | ✅ |
| `doctor` D3 單檔 → 可移植雜湊 | 沙箱；M18 轉紅 | ✅ |
| 宿主進程簽名 → `tasklist` → D0 與 `hostRunning` | 真實家目錄 | ✅ |
| 技能觸發與預算：junction 技能不能被 ZCode 載入、`native_first` 遮蔽 | 只到沙箱（E2E 步驟 5） | ⚠️ 宿主端未驗證（N11） |
| 子智能體派發 | 無 | ❌ 未驗證（審查紅線不對真實家目錄寫入） |

**共享狀態**

| 共享項 | 生產者／消費者 | 判定 |
|---|---|---|
| `~/.zcode/agents/*.md` | 舊工具（來源倉體檢 F 面）↔ siltloop 子智能體同步 | ⚠️ 同一套比對函式；兩倉來源差 2 份（N8） |
| `~/.agents/skills/<name>` | 舊工具的實體目錄 ↔ siltloop 的 junction；antigravity 共用參考計數 | ✅ 未登記即 exit 3；`--force` 的行為見 N7 |
| `~/.zcode/cli/plugins/installed_plugins.json` | ZCode GUI 寫 ↔ 舊體檢 A／B 面 ↔ siltloop 對帳 ↔ `collectSkills` | ✅ 形狀一致；siltloop 只讀 |
| `~/.zcode/cli/config.json` 的 `skills.metadataBudget`、`plugins.enabledPlugins` | ZCode 寫 ↔ siltloop 只讀 | ✅ 鍵形狀一致 |
| 鎖檔條目的 `targetType: "file"`、`portableSha256` | planner 寫 ↔ doctor 與 planner 讀 | ✅ 同批新增；舊條目沒有這兩欄，照走目錄分支 |
| `subagents/*.md` | antigravity 轉譯 ↔ zcode 原樣 | ✅ 同一真源 |
| `HOST_PROCESS_SIGNATURES` | 所有寫入前探測共用 | ✅ 只增一條 |

**驗證層級**

| 層級 | 實作者 | 主審 |
|---|---|---|
| 單元／契約 | ✅ 170 案 | ✅ 三格重現＋20 個變異 |
| 直調（CLI） | ✅ E2E | ✅ 沙箱 20 餘個情境、tarball 安裝態 |
| 真實家目錄 | 無 | ✅ 唯讀的 `list`／`doctor`／`diff`／dry-run，前後指紋 |
| 舊體檢對照 | 無 | ✅ A／B／F 三面原腳本實跑 |
| 真實宿主（junction 技能載入、子智能體派發） | 無 | ❌ 未驗證 |

### 回歸與範圍

- 範圍內行為變更：新增 `zcode` adapter（2 個技能、4 個子智能體）；planner 與 doctor 多了單檔目標的安裝、漂移判定、D3 與卸載；dry-run 的 `fileCount`、R3 的越界基準、`update` 的未變動判定各多了一個單檔分支；宿主簽名多一條。
- 未動區域：`plugins/**`、`skills/`、`subagents/`、`bin/`、CI、`src/core/{lockfile,hash,config-merge}.mjs`、`src/adapters/{antigravity,codex,opencode,gemini-cli,workbuddy}.mjs` —— diff 未觸及。
- 共用核心的改動都以 `targetType === "file"` 為前提，目錄條目走的路徑不變；M1、M2 的既有測試在三格都還是綠的。

### 倉庫衛生

- 遠端 `main` 在 `4a254b4`（Owner 於 2027-01-01 14:48 +0800 推送，Actions 為 success；M2 的功能、審查、修復與其後的 skill 修訂都已在遠端）。本提交領先 1 筆、落後 0，還沒有 Actions 紀錄，三格本地重現的結果見 §3.8。
- 工作樹在開工時乾淨。
- 重複內容（依 blob 雜湊）：`plugins/memory-loop/hooks/lib/io.mjs` 與 `plugins/project-guardrails/hooks/lib/io.mjs` 一對 —— M0 既有，非本次引入。
- 私有標識與密鑰：對 1,021 行新增內容掃描，0 命中；同一個掃描器對來源倉最近一筆提交跑對照組，得 23 個命中。提交說明 110 字符，掃描 0 命中。`deident-guard` 三格綠。

---

## 5. 建議與觀察

### 5.1 建議

- **N1（單檔寫入的失敗與異常路徑；若無封頂可升應修）。**
  - `.tmp` 殘留：沙箱以真實句柄持住已安裝的 `implementer.md` 再 `update`，exit 1，訊息正確（「目標宿主運行中……檔案被鎖定（EPERM）……原安裝態未變」），但 `agents/` 下留了一個 `.tmp.<pid>.<時間戳>`；卸載只刪登記檔，這個殘留不會被清。`src/core/fs-ops.mjs:23-28` 的 `atomicWriteFile` 在重新命名失敗時不清暫存檔。安裝器規格 §8.1 第 2 點第 4 步：「結束後目標父目錄不得遺留 `.tmp`／`.bak` 殘留」。
  - 目標被換成目錄：`plan()`（`src/adapters/zcode.mjs:425`）在 `src/cli.mjs:181-193` 的 try 之外讀既有檔，`install`、`update`、`diff`、`list`、`doctor` 都以 `EISDIR` 的原始堆疊結束（exit 1、沒有 JSON）；`doctor` 的 D3（`src/core/doctor.mjs:203`）讀檔沒有 try/catch（同一件事在 `src/core/planner.mjs:177-187` 有）；`uninstall` 的 `rmSync`（`src/core/planner.mjs:649`）回 `ERR_FS_EISDIR`，條目留在鎖檔裡，之後更新與卸載都過不去，得手動刪目錄。
  - 先刪連結再寫、失敗不還原（`src/core/planner.mjs:422-425`）；同一處直接呼叫 `atomicWriteFile`，不像目錄分支那樣走 `fsOps` 注入縫，測試沒辦法注入失敗。
  - 卸載 4 個子智能體之後，`agents/` 留成空目錄。
  - 測試：M09、M15、M16、M19、M20 全綠。單檔的 exit 3、鎖定失敗、連結形態三條路徑都沒有測試。
  - 修復方向：寫入失敗時清暫存檔並還原連結；改走 `fsOps`；`plan()` 與 D3 的讀檔收進 try/catch，以一般的錯誤訊息回報；三條路徑各補一條測試（持住檔案的寫法：持住方寫成子進程，等它回報再動）。
- **N2（測試洞）。** D5 對子智能體的分叉判定沒有失敗路徑的斷言（E2E 步驟 4 只斷言 D3 的 FAIL）。對帳的「一致」夾具用空目錄、無 manifest 也能 PASS，建議放真的 manifest，並補「版本相同、內容不同」的案例（S3 修完才補得上）。E2E 步驟 2 的註解寫「marketplace 3 插件全 PASS」，實際只斷言一個。
- **N3（`mergeLocalAgentSettings` 的邊界）。** 既有檔帶 BOM 時，前言的正則對不上，本機的 `model` 被靜默丟掉。來源自帶 `thoughtLevel` 預設值、安裝態只有 `model` 時，來源的預設值被丟掉（目前四份來源都沒有這兩個鍵，屬潛在）。既有檔是 CRLF 時，同步後變 LF。建議至少處理 BOM，其餘兩項寫進測試註解或文件。
- **N4（宣告與行為）。** `tier: "tier1"` 的定義是「本機實測」，但本倉調研把 ZCode 列為 L2，本提交也沒有任何真實宿主驗證；`tier` 只有 `list --json` 會印。`hookTrustGate: true` 宣告了信任閘門，但安裝與 doctor 都沒有對應提示 —— 這個 adapter 不安裝鉤子（外掛走 GUI 市場），沒有可提示的對象，欄位目前也沒有消費者。`hookProtocol: "claude_snake_json"` 不在安裝器規格 §4.1 的允許值裡（M2 起 codex、workbuddy 已經這樣寫，屬既有慣例，規格該跟上）。`nativeProjectSkillsDir` 不是 §2.1 的欄位，只有 zcode 宣告，值與 doctor 的後備值相同。
- **N5（重複）。** `detect()` 在 `skills-adapter.mjs`、`antigravity.mjs`、`zcode.mjs` 各有一份，探測序與軌跡的寫法相同；`SUBAGENT_NAMES` 在 `antigravity.mjs:16` 與 `zcode.mjs:13` 各一份。S4 要補的三個欄位，三份都得改。D0 沒有印子智能體落點，與 §8.1「先報告」的要求差一項。
- **N6（訊息）。** 超限訊息寫死「於 `~/.zcode/cli/config.json` 調高」，帶 `--config-root` 或環境變數時指向錯的檔案。已裝版比倉內版新時，仍說「請於 ZCode GUI 市場更新」。
- **N7（實機遷移路徑）。** 實機上 `install --harness zcode --scope user` 在 `~/.agents/skills/doc-protocol` 停下、exit 3，訊息只有「請確認或加 --force」；這台機器沒有舊版鎖檔，所以沒有遷移提示，`diff` 對 6 項都報 `not-installed`，看不出檔案其實已經存在。加了 `--force`：4 份子智能體被覆寫（本機的 `model`／`thoughtLevel` 會保留，其餘自訂內容不保留，沒有備份）；`doc-protocol` 的實體目錄被整個刪掉換成 junction，同樣沒有備份（沙箱：使用者放在裡面的檔案隨目錄消失）。後者是 M1 既有核心行為（`src/core/planner.mjs:374-385`），zcode 是第一個在實機上撞到它的 adapter。README 對「從舊工具換過來」只有一句帶過。
- **N8（「零衝突」拍板）。** 見 §3.1。三選一：來源倉先收掉 F 面對子智能體的檢查；先封存來源倉再接管；接受接管後舊體檢多 2 個硬失敗。
- **N9（延續項）。** M2 複審報告的第 9、10 兩項建議（其餘三個子智能體各派一次、留下真實載荷、未經佐證的工具名）寫明「併入下一次實機驗收（或 M3 的實機閘門）」，本輪沒有做。不在 M3 任務單的範圍內，列出以免遺漏。
- **N10（調研文件的措辭）。** `docs/research/project-agents-skills-support.md` §3 第 2 點寫「所有支援專案級的 harness 一致遵循 專案 > 全局 > 內建」，adapter 宣告的卻是 `skillPrecedence: "user_first"`。adapter 的值有依據：技能清單腳本的註記讀自宿主程式包（用戶級優先、同名先到先得）。該改的是調研文件的概括語句，至少為 ZCode 加但書。
- **N11（待實機驗證）。** `supportsJunction: "unverified"` 搭配預設的 `junction`，與 §2.2 的矩陣一致，但矩陣本身寫的是「待實測確認」。實機上現有的 15 個技能目錄都是實體目錄，沒有經過連結被 ZCode 載入的實例；`supportsJunction` 在核心裡也沒有消費者（§2.1 說 doctor「可提示風險」）。建議在實機驗收時用 `--scope project` 裝一次並開新會話確認。

### 5.2 觀察

- **O1** 三格數字與基線比較見 §3.8；新增的 5 個案例分布在契約檔（3）、子智能體檔（1）、E2E（1）。
- **O2** 實機的註冊表有 9 列，三個核心外掛的 id 形如「名字@舊市集」，安裝路徑在 `cli/plugins/cache/<市集>/<名字>/<版本>/`，版本分別是 1.2.0、1.1.15、1.2.3，與本倉及來源倉的 manifest 三方相同。
- **O3** `storage.dir` 是宿主的真實設定鍵（另有 `storage.sessionDbPath`）；實機的 `config.json` 頂層只有 `plugins`、`mcp`、`skills` 三個鍵，沒有 `storage`。`skills.metadataBudget` 是數字 30000。
- **O4** 宿主簽名 `\bzcode` 加可選的 `.exe` 也會命中 `zcode-runtime-host.exe`，它是同一個宿主的行程，不算誤報。
- **O5** 實機家目錄現況：siltloop 的用戶級鎖檔有 2 筆 antigravity 條目（記憶體外掛與 `cross-review` 技能），沒有舊版鎖檔；`~/.zcode/skills` 7 個、`~/.agents/skills` 8 個，都是實體目錄，沒有同名 —— `native_first` 與 junction 載入在實機都沒有實例可驗。
- **O6** 舊體檢 A／B／F 三面現在合計 5 個硬失敗，都是既有的（B 面 2 個外掛對來源倉 HEAD、F 面 3 個技能），與本提交無關。
- **O7** 安裝快取與本倉來源的差異裡有 14 檔是實質內容不同（多為去識別化與路徑改名），12 檔只差換行。siltloop 接手 ZCode 之後，快取該對齊哪一邊，取決於遷移計畫 §7.2 的市場通道怎麼定；S3 的修法也繫於此。
- **O8** 遠端 `main` 在 `4a254b4`，Actions 為 success；本提交未推，沒有實跑紀錄。
- **O9** 衛生掃描與重複內容見 §4。
- **O10** 實作者的任務單沒有列退出閘門（B1）。
- **O11** 「不篡改市場快取」與未登記檔的保護，在實機上都成立（§0.1、§3.7）。
- **O12** `--force` 加 junction 的整目錄刪除是 M1 既有核心行為（N7）。

### 5.3 兩軸意見處置

兩軸各自獨立看同一份 diff，回報前互不可見。每一條都經主審重現或讀碼核對：

| 軸 | 意見 | 處置 |
|---|---|---|
| Spec | 沒有鎖檔即返回、D5 只對已登記 harness 執行；實測字串預算無鎖檔 → exit 0（該軸列為阻擋） | 採計 → S1。主審重現四格情境；因為它是多數情境會撞到的明確缺陷，列應修，阻擋留給閘門本身（B1） |
| Spec | M3「含 junction 真實路徑」與 §8.1 的標準結構缺三欄 | 採計 → S4，並計入 B1。主審在實機與沙箱各量一次 |
| Spec | §4.2「與 B 面逐位元組」只比版本字串；空安裝目錄也 PASS | 採計 → S3、N2。主審實機量到 33 檔裡 26 檔不同 |
| Spec | `hookProtocol` 不在 §4.1 允許值；`tier: "tier1"` 違背調研的 L2；`skillPrecedence: "user_first"` 與調研相反 | 前兩項採計 → N4；第三項查證後改寫：adapter 的值與技能清單腳本的註記一致，是調研文件的概括語句太寬 → N10 |
| Spec | `hookTrustGate: true` 宣告了卻沒有信任提示 | 查證後降為建議：本 adapter 不安裝鉤子，沒有可提示的對象，欄位沒有消費者 → N4 |
| Spec | T2「9 份專有清單」沒有測試；`--force` 加 junction 的整目錄刪除 | 查證：「專有清單」指來源倉的私有檔，遷移時已剔除，不適用於本倉；整目錄刪除是 M1 既有行為，主審沙箱重現 → N7、O12 |
| Spec | 閘門「9 面體檢零衝突」未提及；不修改快取只有沙箱證據 | 採計 → B1。主審補上實機指紋與 A／B／F 三面實跑 |
| Spec | `ZCODE_HOME`／`ZCODE_CONFIG_DIR`、`nativeProjectSkillsDir` 多做 | 採計 → S4、N4 |
| Standards | `appDir=""` 蓋掉預設、內建不計、`notes` 被丟；用量讀 `homeDir`、預算讀偵測根 | 採計 → S2、S5 |
| Standards | `detect()` 是第三份複本、缺 §8.1 的欄位；`SUBAGENT_NAMES` 重複 | 採計 → S4、N5 |
| Standards | 單檔寫失敗不清 `.tmp`、先刪連結無還原 | 採計 → N1。主審以真實句柄持住檔案重現：留 1 個 `.tmp` |
| Standards | 直呼 `atomicWriteFile` 繞過注入縫；單檔的 exit 3 與 EPERM 路徑零測試 | 採計 → N1。M15、M16 全量也綠 |
| Standards | 漂移判定在 planner 與 doctor 各一份，doctor 那份沒有 try/catch、目標為目錄即拋 | 採計 → N1。主審重現：五個指令原始堆疊、卸載卡住 |
| Standards | D0 未報 `agentsDir`；已裝版較新仍說更新；單檔卸載殘留空目錄 | 採計 → N5、N6、N1 |
| Standards | `mergeLocalAgentSettings`、衝突預檢、宿主簽名、測試斷言無發現 | 採認；主審補上 BOM 等邊界 → N3 |

---

## 6. 併入結論與建議順序

**退回**：阻擋 1、應修 5、建議 11、觀察 12。M3 的三項交付裡，「技能與子智能體同步」的主線是站得住的；「唯讀核查 `skills.metadataBudget`」與「GUI 市場對帳」在實機上沒有達到目的 —— 前者漏掉 57% 的用量而且未安裝前不跑，後者把 26 / 33 檔的不同報成「一致」；「含 junction 真實路徑」沒有做。退出閘門的實機證據付之闕如。

建議順序：

1. **S1 與 S2 先修。** 兩條都在 `doctor` 的可達性與用量數字上，修完之後實機的 `doctor --harness zcode` 才有意義，B1 的第 1、2 步才量得到東西。
2. **S3、S4、S5 與 N5 一起看。** S4 要補的欄位與 S5 的根目錄，都落在三份 `detect()` 共用的邏輯上，適合收成一份；S3 的修法等 O7 的拍板。
3. **N8 請 Owner 拍板**，連同遷移計畫 §7.2 的市場通道：這兩個決定會影響 S3 怎麼修、N7 的文件怎麼寫。
4. **N1、N2 補進修復提交**：單檔的三條失敗路徑各補一條測試，順手把 `.tmp` 殘留與目錄形態的崩潰修掉。
5. N3、N4、N6、N9、N10、N11 與觀察 O1–O12 交 Owner 排程。
6. push 仍由 Owner 拍板：遠端 `main` 在 `4a254b4`，本提交與這份報告都還沒推，也就都還沒有真實的 Actions 紀錄；三格本地重現的結果見 §3.8。
