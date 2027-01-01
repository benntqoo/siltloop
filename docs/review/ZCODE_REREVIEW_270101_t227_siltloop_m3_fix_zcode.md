# siltloop M3 修復複審（2027-01-01）

- **Project**：`siltloop`（本倉根目錄；絕對路徑含私有標識，依遷移計畫 §7.1 不抄入）
- **審查對象**：`5f1bda6` fix(m3): address ZCode review B1+S1-S5（9 檔，+508／−85；父提交 `341d3d8`）
- **對照文件**：任務卡 #227；前次審查 `docs/review/ZCODE_REVIEW_270101_t223_siltloop_m3.md` 的 B1 與 S1–S5（連同各自的修復方向）；實作者的修復報告與任務單（來源倉 `tasks/antigravity/270101_1619_t225_fix_siltloop_m3*.md`）；規格 —— 本倉 `docs/spec/adapter-skills-spec.md`，來源倉的安裝器規格（§4.2、§6、§8.1）與遷移計畫 §5 的 M3 列。
- **範圍**（任務卡寫死）：只驗修復提交對 B1+S1–S5 是否屬實，加上改動範圍的回歸與連動；新發現只分級列出，不全量重審。
- **盲審**：另一位審查者同時盲審同一範圍。本輪沒有讀取、也沒有引用對方的報告。對方先用掉了任務卡指定的報告路徑（`docs/review/ZCODE_REREVIEW_270101_t227_siltloop_m3_fix.md`，提交 `958d121`），所以本報告改存成現在的檔名；那個檔案本輪沒有開啟，也沒有替它做去識別化掃描。
- **審查方式**：
  - 讀：`5f1bda6` 全部 9 檔的 diff；前次報告 §1、§2；修復報告全文。
  - 重跑：`ci.yml` 五個步驟照 run 塊原文執行，對象是倉外的 LF 克隆（`5f1bda6`，108 個追蹤檔全是 LF）—— Windows + Node 24.15.0、Windows + Node 22.24.0（官方 zip，`SHASUMS256.txt` 校驗通過）、WSL Ubuntu + Node 22.24.0（官方 tar.xz，`sha256sum -c` 通過；ext4 克隆、隔離 HOME）。時刻 2027-01-01 17:02–17:08 +0800。
  - 實機唯讀（17:10–17:12）：`list`、`diff`、`doctor --harness zcode`（帶／不帶 `--app-dir`、帶／不帶宿主配生的環境變數）、`doctor --harness all`，人讀與 `--json` 各取一次；工作樹與 LF 克隆兩種呼叫方式各跑一輪。跑前跑後對 `cli/plugins` 全樹、`agents`、`config.json`、註冊表與 `~/.agents` 取指紋。
  - 沙箱（倉外；`--home`、`--root`、`--lock` 全指向沙箱；17:14–17:17）：26 個情境 —— S1 六個、S2 六個、S3 四個、S4 六個、S5 兩個、`.tmp` 清理兩個（持住方是子進程，等它回報持住成功才動）。
  - 舊倉體檢 A／B／F（18:20–18:29）：以來源倉 HEAD 樹的 LF 匯出（142 個文字檔，0 個含 CR）跑原腳本，主流程只留 A、B、F 三面；另外用自寫的分類器做「快取 ↔ 來源倉 HEAD」與「快取 ↔ 本倉」兩組逐檔比對。
  - 變異 27 個（17:18–17:30；補跑 18:31）：獨立克隆；逐個先斷言錨點找得到、檔案真的變了、語法仍可解析，做完還原，還原後克隆乾淨，結果筆數等於輸入筆數。
  - tarball：`npm pack`（68 檔）裝進拋棄式前綴，從無關目錄跑 `list` 與唯讀 `doctor`。
  - 宿主程式包：以位元組搜尋環境變數名稱的出現處與前後片段（只讀）。
  - 衛生：對新增的 508 行、刪除的 85 行與提交說明掃描（掃描器先對已知含本機路徑的修復報告跑對照組，看得到命中才採信）、重複內容、遠端位置與 Actions。
  - 輔助：Standards、Spec 兩軸子 agent 平行審查（互不可見）；每一條意見都經主審重現或讀碼核對之後才採計，處置見 §5.3。
- **操作紅線**：除本報告與 `.zcode/skills/prepush-ci-analogue/SKILL.md`（本輪回讀後的修訂，獨立提交）之外，沒有修改任何已追蹤檔案；沒有 push；對遠端只做唯讀查詢。**沒有對真實家目錄執行任何寫入指令**，整輪下來實機指紋相同（§3.1）。真實宿主端的兩個層級（junction 技能不能被 ZCode 載入、子智能體能不能派發）本輪仍然沒有驗證。倉外的暫存目錄收尾刪除；用過的 WSL 發行版已經終止，回到開工前的 Stopped。任務卡明示「commit 不 push」，與審查技能的紅線「never commit」相衝突，依技能「較新的 Owner 決定優先」條款照任務卡執行。
- **結論**：**可併入**（指修復提交本身）。阻擋 0、應修 2、建議 9、觀察 8。S1–S5 五條的修復都屬實，主審在沙箱與實機兩層都重現了修復效果；三格 CI 全綠，實作者自報的三組數字逐項相同。B1 是**部分屬實**：「先報告動態路徑」與「不篡改快取」兩個子句的實機證據齊備而且可以重現，但修復報告的 A／B／F 並列表裡，B 面那一步拿 CRLF 的工作樹量，結論與事實相反（S6）；「零衝突」怎麼處置仍然等 Owner 拍板（N8）。另外有一個前次審查沒有抓到的既有漏算：以連結形態安裝的技能不計入預算估算（S7）。
- **本報告狀態**：已提交留存（未 push）。提交前用兩套方法自掃，0 命中：守衛測試（`git add` 之後跑，禁用詞只以雜湊存在）與自寫掃描器（盤符絕對路徑、Unix 家目錄、應用資料目錄名稱、電郵、令牌型樣、密鑰指派、本機的目錄名稱、簡體字；掃描器先對已知含本機路徑的修復報告跑對照組）。

---

## 0. 總覽

### 0.1 逐項判定

| 項 | 判定 | 一句話 |
|---|---|---|
| B1 | **部分屬實** | 實機證據已補上而且可以重現；並列表的 B 面量錯（S6），N8 仍待拍板 |
| S1 | **屬實** | 無鎖檔與異家鎖檔兩條路徑都會對已安裝的目標 harness 跑宿主層 D5；鎖檔損毀那條路徑還是跳過（N12） |
| S2 | **屬實** | 不再給假 PASS，內建技能計入，多了 `--app-dir` 與環境變數兩個入口；給錯目錄時仍會 PASS（N13） |
| S3 | **屬實** | 逐位元組對帳，四類差異分別計數，主審的獨立分類器與它逐類相同；快取裡有懸空連結會讓 `doctor` 崩潰（N14） |
| S4 | **屬實** | 三個 `detect()` 都補上三個欄位，D0、`list`、`--json` 帶得出來；環境變數名稱以宿主程式包為據 |
| S5 | **屬實** | `--config-root` 之下，預算與對帳讀同一個根 |

### 0.2 實作者聲明核對

| # | 聲明 | 判定 | 驗證方法 |
|---|---|---|---|
| 1 | `runDoctor()` 在無鎖檔與鎖檔不含該 harness 時，對已安裝的目標 harness 執行宿主層 D5；`ok`、`hardFails` 改由實際 FAIL 數推導 | ✅ | 沙箱六個情境（§3.3）；M01–M04 轉紅 |
| 2 | 不以 `appDir = ""` 覆蓋預設；支援 `--app-dir` 與 `ZCODE_WINDOWS_APP_INSTALL_DIR` | ✅ | 兩個入口都在 CLI 上實測；`effectiveAppDir` 在沒有旗標、沒有環境變數時仍是空字串，與腳本自己的預設（同一個環境變數，否則空字串）等效 |
| 3 | 找不到應用目錄時報 WARN，不再給 PASS | ✅ | 沙箱：WARN「僅計可確定技能…內建技能未計入」；M05 轉紅 |
| 4 | 訊息帶出內建技能數與啟動日誌自檢；超限訊息引用實際設定檔路徑 | ✅ | 實機輸出逐字相同；M08、M10 轉紅 |
| 5 | 逐位元組比對，版本相同但內容／換行／檔數不同時報 WARN 並細列 | ✅ | 沙箱四類各一；實機 9／7／10 檔；M11–M13、M15 轉紅 |
| 6 | `inspectConfigRoot()` 共用，三個 `detect()` 補上 `resolvedConfigRoot`、`isLink`、`installState` | ✅ | 六個 adapter 的 `list --json` 都有這三個欄位（沙箱） |
| 7 | D0 與 `list` 人讀輸出標示 `[link → …]`、`state` 與 `agentsDir` | ✅ 有標示／⚠️ `list` 只印連結標記 | `state` 與 `agentsDir` 只有 D0 印（O17） |
| 8 | 移除 `ZCODE_HOME`、`ZCODE_CONFIG_DIR`，改支援 `ZCODE_STORAGE_DIR` | ✅ | M19、M20 轉紅；宿主程式包裡查得到依據（§3.5、O14） |
| 9 | `collectSkills()` 新增 `cliDir`，市場對帳與預算估算讀同一份根 | ✅ | 沙箱兩側都驗（§3.6）；M24 轉紅 |
| 10 | 順修 `atomicWriteFile()` 的 `.tmp` 清理 | ✅ 行為／⚠️ 無測試 | 真實句柄：持住再 `update`，目錄裡沒有殘留；M27 全綠（N16） |
| 11 | `npm test` 171 / 171 | ✅ | 三格重現（§3.7） |
| 12 | `check:links` 28 條（32 檔） | ✅ | 三格相同 |
| 13 | `check:tarball` 68 檔，201,729 bytes | ✅ | Windows 兩格相同；WSL 201,733 bytes |
| 14 | B1：`doctor --harness zcode` 實機輸出 | ✅ | 兩種情境逐項重現（§3.1） |
| 15 | B1：跑前跑後指紋一致 | ✅ 檔數與單檔雜湊／⚠️ 目錄樹雜湊 | `config.json` 的 SHA-256 與報告所列相同；兩棵目錄樹的雜湊以 80 種常見寫法都重現不出（報告沒有載明方法） |
| 16 | B1：與舊體檢 A／B／F 並列 | ❌ B 面 | A、F 兩面正確；B 面以 CRLF 工作樹量，結論與 LF 事實相反（S6） |
| 17 | commit 不 push | ✅ | 遠端 `main` 在 `4a254b4` |

### 0.3 新發現

| ID | 等級 | 摘要 |
|---|---|---|
| S6 | 應修 | 修復報告 §3.3 的 B 面以 CRLF 工作樹量測，結論與事實相反（B1 第 2 步的證據） |
| S7 | 應修 | 以連結形態安裝的技能不計入預算估算（M3 既有，不是本修復引入） |
| N12 | 建議 | 鎖檔損毀那條提前返回的路徑仍然不跑宿主層 D5 |
| N13 | 建議 | `--app-dir` 指向「存在但不是應用根目錄」時仍報 PASS「內建 0 條」 |
| N14 | 建議 | 快取樹裡有懸空連結或讀不到的項目時，`doctor` 以原始堆疊結束（本修復新引入） |
| N15 | 建議 | e2e 在同一進程裡吃 `process.env`：`ZCODE_WINDOWS_APP_INSTALL_DIR` 存在時，`--app-dir` 接線的斷言沒有鑑別力；環境變數路徑也沒有測試 |
| N16 | 建議 | 測試洞：八個變異全綠（`broken_link`、其他 adapter 的新欄位、多出檔的計數、使用級技能目錄跟隨 `cliDir`、`.tmp` 清理）；新 e2e 的標題寫了 S2 卻沒有 S2 的斷言；同根測試只驗預算側 |
| N17 | 建議 | 預設路徑的判定取決於 shell 是不是 ZCode 配生的；一般終端機永遠報「未找到應用安裝目錄」；README 沒有提 `--app-dir` |
| N18 | 建議 | 訊息與行為不符：無版本可比仍稱「版本一致」；自檢註記把推論寫成事實；antigravity 根斷鏈時 `installed=true` 與 `state=broken_link` 並列 |
| N19 | 建議 | 重複：D5 迴圈與 `hardFails` 的推導各兩份；`installState` 的三元式兩份；應用目錄缺失的判定與環境變數名稱在兩個檔案各一份 |
| N20 | 建議 | 對帳的 WARN 沒有處置引導；O7 拍板之前，實機上恆有三個 WARN |

### 0.4 主審自己的失誤（皆已在輪內更正）

1. CI 執行器第一版漏了 `shell: true`，第 2、4、5 步把整行命令當成可執行檔名去 spawn，回 ENOENT，看起來像測試沒跑。先錯以為是選項或環境的問題，多繞了三次才看到是自己的 `base` 少一個欄位。
2. 手抄 Linux 版 Node 的 SHA-256 少了一個字元，`sha256sum -c` 判為格式不合法；改成從官方 `SHASUMS256.txt` 程式化取值。
3. 舊體檢第一次重跑時，`git archive` 在本機照 `core.autocrlf` 轉成 CRLF（142 檔有 141 檔含 CR），而且主流程的置換因為 CRLF 沒有生效、九面全跑了一遍。這一輪的 B 面數字作廢；關掉換行轉換、加上「匯出含 CR 就中止」的自我檢查之後重跑，§3.2 採用的是第二輪。
4. 沙箱腳本第一版把 `cli` 目錄當成 `config.json` 的路徑，跑到 S2 後半中止；換新的沙箱根重跑。
5. 變異 M23 的錨點多寫了兩格縮排，錨點找不到；改成單行錨點補跑。
6. 對變異 M09 的預期是紅，第一次量到綠 —— 原因不是預期錯，而是測試進程帶著 ZCode 配生的環境變數；清掉之後轉紅（N15）。

---

## 1. 阻擋

無。

## 2. 應修

### S6：修復報告的 B 面以 CRLF 工作樹量測，結論與事實相反

**證據。** 修復報告 §3.3 的 B 列寫「對來源倉工作樹：memory-loop / skill-forge 一致、project-guardrails 12 處差異（工作樹 CRLF）」，結論是「兩邊各自對照其真源，皆精確報出差異」。主審拿來源倉 HEAD 樹的 LF 匯出跑同一支體檢腳本的 B 面，結果是：`memory-loop` 9 處、`skill-forge` 10 處、`project-guardrails` 逐位元組一致。自寫的分類器再看細一點：那 19 處全部只差換行（快取裡是 CRLF、倉內是 LF），0 處內容不同。也就是說，實作者那一步把「誰有差異」整個對調了。

前次審查 §0.4 第 3 點記過同一個坑，當時的結論就是「拿來源倉的工作樹比會把 CRLF 當成內容差異，換成 LF 淺克隆之後是 0 / 12」；修復方向第 2 步也寫明要以來源倉的體檢腳本跑 A／B／F，「與 doctor 的判定並列」。主審這一輪第一次重跑時踩到的是同一個坑的變體（§0.4 第 3 點）。

**受影響情境。** 這一步是 M3 退出閘門「與舊倉 9 面體檢零衝突」的證據。現在的並列表會讓人以為舊體檢對兩個核心外掛沒有意見、只對 `project-guardrails` 有意見，實際相反。M3 的閘門證據目前有一欄是不正確的。

**修復方向。** 以 LF 匯出（或關掉 `core.autocrlf` 的淺克隆）重跑 B 面，更正修復報告 §3.3 那一列；§3.2 的三方並列表可以直接採用。之後的任務單寫明「比對來源倉一律用 LF 匯出」。

### S7：以連結形態安裝的技能不計入預算估算（M3 既有，不是本修復引入）

**證據。** `plugins/skill-forge/scripts/skill-budget.mjs:118-124` 的 `listDirs` 只留下 `readdirSync(dir, { withFileTypes: true })` 裡 `e.isDirectory()` 為真的項目。目錄連結（Windows 的 junction、類 Unix 的 symlink）的 `isDirectory()` 是假，整個技能目錄就被略過。siltloop 替 zcode 裝技能的預設模式正是 junction，`~/.agents/skills` 又是所有 harness 共用的落點。

**量測（沙箱）。**

| 步驟 | 預算行 |
|---|---|
| 安裝前（預算 20000） | PASS「用量健康（估算 374 / 20000 字符，2%；可確定 1 條＋內建 0 條）」 |
| `install --harness zcode --scope user` | exit 0；`~/.agents/skills` 下多了 `cross-review`、`doc-protocol` 兩個 junction |
| 安裝後 | 與安裝前完全相同的一行 |

實機上 `~/.zcode/skills` 7 個、`~/.agents/skills` 8 個目前都是實體目錄（0 個連結），所以今天沒有實例；siltloop 一接管就會發生。量級：兩條技能大約 650 到 700 字符，約為實機「可確定」用量（8,355）的 8%。

**為什麼列應修。** 跟 S2 是同一類的問題（漏算，門檻附近會假綠），而且漏掉的正好是 siltloop 自己裝進去的東西：`siltloop install` 之後再跑 `doctor`，「可確定 N 條」不會變。前次審查沒有抓到。量級比 S2 小很多（S2 漏了 57%），Owner 可以依此降級。但書：宿主會不會載入 junction 技能這件事本身還在等實機驗證（N11）；不過估算腳本自己的註解把 `~/.agents/skills` 列在「能算准」的那一組，就腳本的意圖而言這就是漏算。類 Unix 上 `isDirectory()` 對 symlink 同樣為假，這一點是讀碼判定，本輪沒有在 Linux 上實跑（O19）。

**修復方向。** `listDirs` 對目錄連結改以 `statSync` 判斷是不是目錄（留意不要走進循環連結）；補一條「以 junction 裝入技能之後，估算條數加一」的測試。這支腳本同時是外掛的一部分，改動會跨到來源倉，先確認哪一邊是真源。

---

## 3. 逐項檢查

### 3.1 B1：退出閘門的實機證據

| 閘門子句 | 實作者證據 | 主審重現 | 判定 |
|---|---|---|---|
| `doctor --harness zcode` 先報告動態路徑（含 junction 真實路徑） | 情境 A、B 的 D0 都有 `[link → …]`、`state=installed`、`agentsDir` | 相同（實機 `~/.zcode` 是連結，落點在另一個磁碟） | 屬實 |
| 與舊倉 9 面體檢零衝突 | §3.3 並列表 | A、F 兩面正確；B 面與報告相反（S6）；N8 沒有拍板紀錄 | 部分屬實 |
| 不篡改 ZCode 市場快取 | 跑前跑後三個指紋一致 | `config.json` 的 SHA-256 與報告相同（975 bytes）；`cli/plugins` 2,991 檔、`agents` 4 檔，檔數相同；主審自己前後量了四次，全部相同 | 屬實（目錄樹的雜湊無法逐位元組重現，因為報告沒有載明方法） |

**實機 doctor 的重現（唯讀）。** 修復報告給了兩種情境，主審各量了一次，數字逐項相同：

| 項目 | 報告情境 A：無 `--app-dir`，外部 shell | 主審：把 `ZCODE_WINDOWS_APP_INSTALL_DIR` 從子進程環境刪掉 | 報告情境 B：帶 `--app-dir` | 主審：ZCode 配生的 shell，不帶 `--app-dir` | 主審：帶 `--app-dir` |
|---|---|---|---|---|---|
| exit／警告數 | 0／4 | 0／4 | 0／3 | 0／3 | 0／3 |
| 預算行 | WARN：8355 / 30000（28%），26 條，內建未計入，自檢 19 對 6（少計 13） | 相同 | PASS：18963 / 30000（63%），26 條＋內建 26 條，自檢 19 對 21（多計 2） | 與情境 B 相同 | 與情境 B 相同 |
| 三個外掛 | 9 檔（內容 3、僅換行 6）／7 檔（內容 7）／10 檔（內容 5、僅換行 5） | 相同 | 相同 | 相同 | 相同 |

D0 那一行（路徑改寫）：`configRoot=~/.zcode [link → <另一個磁碟>/.zcode]（from=default_home，installed=true，state=installed），skillsDir=~/.agents/skills，pluginsDir=~/.zcode/cli/plugins，agentsDir=~/.zcode/agents`。

**修復報告沒有點出的一件事。** ZCode 配生給 agent 的 shell 本來就帶著 `ZCODE_WINDOWS_APP_INSTALL_DIR`（本輪確認了兩次；宿主程式包裡也查得到這個名稱）。所以在 ZCode 的對話裡跑 `doctor --harness zcode`，不帶 `--app-dir` 得到的就是情境 B 的結果；情境 A 只在一般的終端機裡出現。同一台機器、同一道指令，兩種 shell 的結論不同（PASS 對 WARN），差別只在環境變數（N17）。

**數字落差的解釋。** 修復報告的「26 條／8,355」與前次審查的「25 條／8,002」差的正是本倉的工作區技能（`.zcode/skills/` 下那一條，352 字符，再加一個分隔空白）：從本倉根目錄跑會計入，從別的目錄跑不會。主審從無關目錄跑 tarball 安裝態，得到 8,002 / 30,000、27%、25 條，與前次審查逐字相同；內建 26 條、10,582 字符也與前次相同。換句話說，兩邊都量對了，只是量測時所在的目錄不同。

### 3.2 B1：與舊體檢並列（LF 匯出、原腳本、只跑 A／B／F）

| 面 | 舊體檢（真源＝來源倉 HEAD） | siltloop doctor（真源＝本倉 LF 克隆） | 讀法 |
|---|---|---|---|
| A 版本三方對帳 | 4 個外掛一致 | 3 個核心外掛版本一致 | 一致 |
| B 安裝快取逐位元組 | `memory-loop` 9 處、`skill-forge` 10 處（19 處全部只差換行）；`project-guardrails` 一致 | `memory-loop` 9 檔（內容 3、僅換行 6；2 檔相同）；`project-guardrails` 7 檔（內容 7；5 檔相同）；`skill-forge` 10 檔（內容 5、僅換行 5） | 兩邊各自對照自己的真源，數字都對；修復報告的舊體檢那一欄是反的（S6） |
| F 分發源對安裝態 —— 子智能體 | 4 / 4 一致 | 改以本倉為分發源時 2 / 4 不一致（多一行第三方歸屬註解） | 現況零衝突；接管之後怎麼處置待拍板（N8） |
| F 分發源對安裝態 —— 技能 | 3 個既有漂移 | 不在 doctor 的檢查範圍 | 既有，與本修復無關 |

主審的自寫分類器與修復後的 doctor 在「快取 ↔ 本倉」三個外掛上的逐類計數完全相同，S3 的分類是對的。舊體檢 A／B／F 三面現在合計 5 個硬失敗（B 面 2 個外掛、F 面 3 個技能），都是既有的，與前次審查的計數相同。

### 3.3 S1：doctor 的可達性

| # | 狀態 | 修復前（前次審查） | 修復後（本輪沙箱） |
|---|---|---|---|
| 1 | 無鎖檔＋字串預算 | exit 0、`hardFails=0` | exit 1、`hardFails=1`、D5 FAIL |
| 2 | 無鎖檔＋合法預算 | — | exit 0；D1 警告一句、D5 三條 |
| 3 | 鎖檔只有 antigravity 條目＋zcode 字串預算 | exit 0、D5 零條 | exit 1、`hardFails=1`；帶 `--harness zcode` 時不多跑 antigravity |
| 4 | 同上，改帶 `--harness all`、預算為 0 | — | exit 1 |
| 5 | 鎖檔損毀＋zcode 字串預算 | — | exit 1、D1 FAIL，但沒有任何 D5（N12） |
| 6 | 沒裝 zcode、無鎖檔、`--harness all` | — | exit 0、警告 1（只有 D1），沒有多出 zcode 的警告 |

實機 `doctor --harness all`（六個 harness）：與修復前相比只多了一行（workbuddy 的 `settings.json` 合法，PASS）與 zcode 自己的五條；沒有安裝的 gemini-cli 沒有多出警告；exit 0。「以 `installed` 為前提」的建議有落實，S1 對其他 harness 沒有外溢。

### 3.4 S2、S3：預算與對帳

**S2（沙箱，預算 500，一條約 370 字符的使用者技能）。**

| 情境 | 結果 |
|---|---|
| 沒有 `--app-dir`、沒有環境變數 | WARN「僅計可確定技能（估算 373 / 500 字符，75%；共 1 條可確定技能）；未找到 ZCode 應用安裝目錄，內建技能未計入」—— 不再給 PASS |
| `--app-dir` 指向空目錄 | PASS「用量健康（373 / 500，75%；可確定 1 條＋內建 0 條）」（N13） |
| `--app-dir` 指向含內建技能的目錄 | WARN「757 / 500 字符（151%；可確定 1 條＋內建 1 條）已超出上限」 |
| 環境變數 `ZCODE_WINDOWS_APP_INSTALL_DIR`，不帶 `--app-dir` | 與上一列相同 |
| `--app-dir` 指向不存在的目錄 | WARN，內建未計入 |

前次審查點名的沙箱情境（預算 800、內建 2 條 → PASS「0 / 800，0%；共 0 條」）屬於上表的第三、五列之間：本輪以預算 500、內建 1 條實測，得到 757 / 500（151%）的超限 WARN。實機：帶應用目錄是 18,963 / 30,000（63%）；同一組數字換算到宿主預設值 20,000 是 95%，越過 85% 的警戒線 —— 前次審查說「降級懸崖前會假綠」的那種情況，依現在的程式邏輯會落在 WARN（本輪沒有把實機的預算改成 20,000 去量，這一句是換算）。

**S3（沙箱）。**

| 快取狀態 | doctor |
|---|---|
| 與倉內逐位元組相同 | PASS ×3，各帶「11／12／10 檔逐位元組相同」 |
| 內容漂移 1 檔、僅換行 1 檔、缺 1 檔、多出 1 檔 | WARN ×3：「內容不同 1」、「僅換行不同 1」、「快取缺少 1、快取多出 1」 |
| 列上沒有 `version`、安裝目錄沒有 manifest | 訊息仍然寫「版本一致但…」（N18） |
| 快取裡有懸空 junction | `doctor` exit 1，帶 `--json` 也沒有 JSON，原始堆疊 `ENOENT … stat`（N14） |

### 3.5 S4：`detect()` 的結構與探測來源

| 情境（沙箱） | 結果 |
|---|---|
| `~/.zcode` 是 junction | `isLink: true`、`installState: installed`、`resolvedConfigRoot` 等於 `realpathSync` 的結果；D0 與 `list` 都印 `[link → …]`；`doctor --json` 與 `list --json` 都帶三個新欄位 |
| 懸空 junction 當設定根 | `installed=false`、`state=broken_link`、`[link → broken]` |
| `--config-root` 經由 junction 父目錄 | `isLink: false`，D0 多印 `（real=…）` |
| `ZCODE_STORAGE_DIR` 指向別的目錄 | `install` 把 4 份子智能體寫到 `<該目錄>/agents`（設定根下沒有）；帶著變數的 `diff` 六項 in-sync、`doctor` 的 D3 四個 PASS；`uninstall` exit 0 |
| 其他五個 adapter | `list --json` 都有 `installState`、`resolvedConfigRoot`、`isLink`；codex 的根是 junction 時 `isLink: true` |
| antigravity 根斷鏈、fallback 目錄存在 | `installed=true` 與 `installState=broken_link` 並列（N18） |

**宿主程式包裡的依據（只讀）。** `ZCODE_CONFIG_DIR` 零命中。`ZCODE_HOME` 有 16 處，用途是 Computer Use 元件安裝 helper 時解析家目錄、以及 dev broker 的憑證目錄 —— 不是設定根的覆寫來源，移除它是對的。`ZCODE_STORAGE_DIR` 由設定載入器寫進 `storage.dir`（`STORAGE_DIR` → `o.storage.dir`），環境變數優先，與修復實作的順序一致。`ZCODE_WINDOWS_APP_INSTALL_DIR` 查得到 2 處。前次審查說 `ZCODE_HOME`「只出現在遙測裝置碼的計算裡」，那句話不夠精確，在此更正；結論不變。

### 3.6 S5：預算清單的根目錄

| 根的來源（沙箱） | 預算側 | 對帳側 |
|---|---|---|
| 家目錄根（註冊表有三個外掛的逐位元組副本） | 0 條可確定技能 | PASS ×3 |
| `--config-root` 指向另一個根（註冊表只有一個帶技能的外掛） | 「共 1 條可確定技能」（426 字符） | WARN ×3「未在 ZCode GUI marketplace 註冊表找到 …」 |

兩側讀的是同一個根。前次審查的情境二（以 `ZCODE_HOME` 指向另一個根）隨著這個環境變數被移除而不復存在，這是 S4 修復方向的預期結果。

### 3.7 三格 CI（LF 克隆 `5f1bda6`，108 檣）

| 步驟 | Windows Node 24.15.0 | Windows Node 22.24.0 | WSL Ubuntu Node 22.24.0 |
|---|---|---|---|
| 語法（62 檔） | exit 0 | exit 0 | exit 0 |
| `node --test tests/*.test.mjs` | 171 / 171 / 略過 0，29.0 s | 171 / 171 / 0，29.5 s | 171 / 170 / **1**（既有的 PowerShell 用例），2.0 s |
| `entrypoints.test.sh` | 不跑 | 不跑 | PASS=79 FAIL=0 |
| `check-md-links` | 28 條可達（32 檔） | 同左 | 同左 |
| tarball 對帳 | 68 檔 / 201,729 bytes | 同左 | 68 檔 / 201,733 bytes |

與 M3 提交的基線相比：測試數 170 → 171（多一個 e2e 案例；單元測試是改寫既有案例）；追蹤檔 107 → 108（多了 M3 的審查報告）；tarball 199,590 → 201,729 bytes；Windows 測試耗時 33.4 s → 29.5 s（Node 22 格）。Node 24 格前次的 49.6 s 是在兩個子 agent 平行跑的時候量的，不能比。

### 3.8 變異（27 個，全部落地並還原，還原後克隆乾淨）

兩份相關測試檔共 23 案，未變異時全綠。

| ID | 改壞什麼 | 結果 |
|---|---|---|
| M01 | 無鎖檔路徑不跑宿主層 D5 | 紅 |
| M02 | 有鎖檔路徑不對已安裝的 harness 補跑 D5 | 紅 |
| M03 | 無鎖檔路徑 `ok` 寫死 true | 紅（4 案） |
| M04 | 無鎖檔路徑 `hardFails` 寫死 0 | 紅 |
| M05 | 缺應用目錄仍給 PASS | 紅 |
| M06 | 內建技能不計 | 紅 |
| **M07** | 環境變數 `ZCODE_WINDOWS_APP_INSTALL_DIR` 被忽略 | **綠** |
| M08 | 自檢註記拿掉 | 紅 |
| **M09** | `--app-dir` 沒接進 doctor | **綠**（測試進程帶著 ZCode 配生的環境變數）／紅（清掉之後，2 案） |
| M10 | 超限訊息不引用實際設定檔路徑 | 紅 |
| M11 | 不做逐位元組比對 | 紅 |
| M12 | 位元組不同也計為相同 | 紅 |
| M13 | 僅換行不同誤歸成內容不同 | 紅 |
| **M14** | 快取多出的檔不計 | **綠** |
| M15 | PASS 訊息不帶「逐位元組相同」 | 紅 |
| M16 | zcode 的 `isLink` 永遠 false | 紅（2 案） |
| M17 | zcode 的 `resolvedConfigRoot` 永遠 null | 紅（2 案） |
| **M18** | zcode 的 `installState` 永遠 installed | **綠** |
| M19 | 重新採信 `ZCODE_HOME` | 紅 |
| M20 | `ZCODE_STORAGE_DIR` 不覆寫 `storage.dir` | 紅 |
| **M21** | antigravity 的三個新欄位沒補 | **綠** |
| **M22** | skills-adapter 的三個新欄位沒補 | **綠** |
| **M23** | `inspectConfigRoot` 斷鏈不報 `broken_link` | **綠** |
| M24 | 預算腳本忽略 `cliDir` 的註冊表 | 紅（2 案） |
| **M25** | 預算腳本的使用級技能目錄不跟 `cliDir` | **綠** |
| M26 | adapter 不傳 `cliDir` | 綠（等價變異：`cliDir ?? dirname(configJsonPath)` 兩者恆等） |
| **M27** | rename 失敗不清 `.tmp` | **綠** |

合計：18 紅（M09 以 CI 的環境為準）、9 綠（1 個等價變異、8 個測試洞）。

### 3.9 順修的 `.tmp` 清理（前次 N1 的一項）

沙箱以真實句柄量：子進程以唯讀方式持住已安裝的 `implementer.md` 並回報持住成功，再跑 `update`。對照組（沒有人持住）exit 0、目錄裡沒有 `.tmp`；持住組 exit 1，訊息是包裝過的（「…檔案被鎖定（EPERM）…原安裝態未變」），`agents/` 下只剩 `implementer.md` 一個檔案，沒有 `.tmp` 殘留。行為正確，但沒有測試守著（M27）。

---

## 4. 連動與回歸檢查

### 連動檢查（固定必查）

**觸發鏈**

| 鏈路 | 驗到哪一層 | 判定 |
|---|---|---|
| `doctor --harness zcode`（無鎖檔／異家鎖檔）→ D5 `checkContract` | 沙箱 6 情境＋實機 | ✅（鎖檔損毀那條路徑除外，N12） |
| `doctor`／`list` → 三個 `detect()` → `inspectConfigRoot()` → D0、`--json` | 沙箱（六個 adapter）＋實機 | ✅ |
| `checkContract` → `checkZcodeMetadataBudget` → `collectSkills(cliDir, appDir)` | 沙箱＋實機直調 | ✅（連結形態的技能除外，S7） |
| `checkContract` → `reconcileZcodeMarketplace` → `comparePluginTreesByteByByte` | 沙箱＋實機＋tarball | ✅（快取裡有讀不到的項目會崩，N14） |
| `--app-dir`（`cli.mjs`）→ `envOpts` → `checkContract` | 沙箱 CLI | ✅（e2e 的斷言會被環境變數遮住，N15） |
| `ZCODE_STORAGE_DIR` → `detect().agentsDir` → install、diff、doctor、uninstall | 沙箱全鏈 | ✅ |
| 寫入失敗 → `atomicWriteFile` 清 `.tmp` | 沙箱，真實句柄 | ✅（沒有測試，N16） |
| `--harness all` 對其他 harness 的外溢 | 實機唯讀＋沙箱 | ✅ 只多一行 PASS；沒有安裝的 harness 不跑 |
| 宿主載入 junction 技能、子智能體派發 | 無 | 未驗證 |

**共享狀態**

| 共享項 | 生產者／消費者 | 判定 |
|---|---|---|
| `~/.zcode/cli/config.json` 的 `skills.metadataBudget`、`storage.dir`、`plugins.enabledPlugins` | ZCode 寫 ↔ siltloop 只讀 | ✅ 鍵的形狀不變；`storage.dir` 與 `ZCODE_STORAGE_DIR` 的先後與宿主的設定載入器一致 |
| `installed_plugins.json` 與 `installPath` 下的快取 | ZCode GUI 寫 ↔ 舊體檢 A／B 面 ↔ siltloop 對帳 | ✅ siltloop 只讀（指紋不變）；這次開始逐檔讀快取，讀不到時沒有包裝（N14） |
| 宿主的啟動日誌 `<cli>/log/` | 宿主寫 ↔ `hostSkillRootCount` 只讀 | ✅ 依事件名稱與 `context.skillRootCount` 取值，這次帶進 doctor 的訊息 |
| `collectSkills` 的參數契約（新增 `cliDir`） | adapter ↔ 外掛腳本（腳本也都有自己的入口） | ✅ 新增參數，不帶時行為不變（`skill-budget` 的測試三格綠） |
| 鎖檔 | schema 沒動 | ✅ |
| 環境變數名稱 | adapter 的宣告 ↔ 宿主 | ✅ 拿掉兩個沒有依據的名字；`ZCODE_DATA_BASE_DIR` 沒有納入（O14） |

**驗證層級**

| 層級 | 實作者 | 主審 |
|---|---|---|
| 單元／契約 | 171 案 | 三格重現＋27 個變異 |
| 直調（CLI，沙箱） | e2e | 26 個情境，含真實句柄 |
| 真實家目錄（唯讀） | doctor 兩種情境＋指紋 | 25 道指令、兩種呼叫方式、前後指紋 |
| 舊體檢並列 | A／B／F（B 面量錯） | A／B／F（LF 匯出）＋自寫分類器 |
| 安裝態產物 | 無 | tarball 68 檔，拋棄式前綴，從無關目錄執行 |
| 真實宿主 | 無 | 未驗證 |

### 回歸與範圍

- 範圍內的行為變更：`doctor` 在無鎖檔與鎖檔不含該 harness 時也跑宿主層 D5；D0、`list`、`--json` 多出連結標記與三個欄位；預算核查多了 `--app-dir` 與環境變數兩個入口、缺應用目錄時降為 WARN；對帳多了逐位元組比對；zcode 的 `detect()` 不再吃 `ZCODE_HOME`、`ZCODE_CONFIG_DIR`，改吃 `ZCODE_STORAGE_DIR`。
- 多做：順修了前次的 N1（`.tmp` 清理）與 N6（兩處用詞），超出任務單「修 B1+S1–S5」的字面範圍。行為都正確，`.tmp` 那一項沒有測試（N16）。
- 未動區域：`plugins/**`（技能清單腳本除外）、`skills/`、`subagents/`、`bin/`、CI、`src/core` 的其餘檔案、其他 adapter 的邏輯（只多三個欄位）。
- M1、M2 的既有測試在三格都還是綠的。

### 倉庫衛生

- 遠端 `main` 在 `4a254b4`，該提交的 Actions 是 success。本地領先 5 筆（M3 功能、M3 審查報告、skill 修訂、本修復、另一份複審報告），提交本報告之後 6 筆。
- 工作樹在開工時有兩個未追蹤的項目（`diff.txt`、`tasks/`），不是本輪產生的，本輪沒有動。
- 重複內容（依 blob 雜湊）：父提交 1 組、修復後 1 組，0 組新增。
- 私有標識與密鑰：新增的 508 行、刪除的 85 行、提交說明，0 命中；守衛測試三格綠。另一份複審報告（`958d121`）因為盲審的限制沒有掃描。

---

## 5. 建議與觀察

### 5.1 建議

- **N12（鎖檔損毀的路徑）。** `src/core/doctor.mjs:143-154`：鎖檔讀不出來時 D1 FAIL 之後直接返回，宿主層 D5 不跑。沙箱：鎖檔寫成 `{ broken`、zcode 預算是字串 → exit 1，但沒有任何 D5。S1 的修復方向寫的是「沒有鎖檔的返回路徑也要先跑完」，這是另一條提前返回。使用者得先把鎖檔修好才看得到預算與對帳的結果，影響不大。修復方向：比照無鎖檔的路徑補上。
- **N13（給錯應用目錄仍 PASS）。** `src/adapters/zcode.mjs:94-95` 只以 `existsSync(effectiveAppDir)` 判定「找到了」。`--app-dir` 指向一個存在、但裡面沒有 `resources/glm/packages` 的目錄時，內建算 0 條，結論是 PASS「用量健康」—— 這是 S2 那種假綠的另一個入口，只是要使用者自己給錯目錄才會發生。修復方向：要有應用的目錄結構才算找到。
- **N14（對帳遇到讀不到的項目會崩）。** `src/adapters/zcode.mjs:152-182` 對不屬於 siltloop 的快取樹直接呼叫 `walkRelativeFiles`（`src/core/hash.mjs:27` 的 `statSync`）與 `readFileSync`。沙箱：快取裡放一個懸空 junction，`doctor --harness zcode` exit 1、`--json` 沒有輸出、原始堆疊 `ENOENT … stat`；`--harness all` 的話整份報告一起沒了。這是本修復新引入的路徑（修復前對帳只讀註冊表與 manifest）。要少見的快取狀態才會觸發，所以依前次 N1 的口徑列建議。修復方向：把比對包進 try，讀不到的檔計入差異。
- **N15（測試會被環境變數遮住）。** e2e 是在同一個進程裡呼叫 `runCli`，`checkContract` 的 `env` 預設吃到測試進程自己的 `process.env`。在 ZCode 配生的 shell 裡跑測試時，`ZCODE_WINDOWS_APP_INSTALL_DIR` 是設好的，M09（`--app-dir` 沒接進 doctor）就量成綠；清掉之後轉紅。GitHub CI 沒有這個變數，不受影響；但在本機以 agent 身分跑測試時，這條斷言沒有鑑別力。另外，環境變數那條路徑本身沒有測試（M07）。修復方向：讓 `env` 可以由測試注入（`envOpts` 帶進 `runDoctor`），補一例環境變數的案例。
- **N16（測試洞）。** 八個變異全綠：`broken_link`（M18、M23）、antigravity 與 skills-adapter 的新欄位（M21、M22）、快取多出檔的計數（M14）、使用級技能目錄跟隨 `cliDir`（M25）、`.tmp` 清理（M27）、環境變數路徑（M07，見 N15）。另外兩處：新 e2e 的標題寫「S1/S2/S4/S5」，裡面沒有 S2 的斷言；`--config-root` 同根的 e2e 只驗預算側，對帳側是主審在沙箱補驗的（§3.6）。修復方向：每個洞補一條斷言；持住檔案的寫法見前次 N1 的修復方向。
- **N17（預設路徑看環境吃飯）。** 承 §3.1：同一道 `doctor --harness zcode`，在 ZCode 配生的 shell 是 PASS，在一般的終端機永遠是 WARN「未找到 ZCode 應用安裝目錄」，即使應用就裝在預設位置 —— 因為腳本與 adapter 都只讀環境變數與 `--app-dir`，不會自己找。README 的 zcode 那一段也沒有提 `--app-dir`。修復方向：從執行中的宿主進程路徑或預設安裝位置自動偵測（siltloop 已經有宿主進程偵測），並在 README 補一句。取捨：自動偵測多一層假設，但多數使用者不會知道要設那個環境變數。
- **N18（訊息）。** 無版本可比時仍寫「版本一致但…」（`src/adapters/zcode.mjs:281`；沙箱重現）。缺應用目錄時，自檢註記必然是「少計 N 個根」，那是缺目錄的必然結果，不是另一個發現；「多計 N 個未啟用根」把推論寫成了事實（`:107-117`）。antigravity 的根斷鏈、fallback 目錄還在時，D0 印出 `installed=true，state=broken_link`（`src/adapters/antigravity.mjs:539-542`；沙箱重現）—— 兩個值各自為真，並列起來卻像互相矛盾。修復方向：改成「未取得版本」之類的說法；自檢在缺應用目錄時改註明原因；`installed` 在根斷鏈時考慮回 false。
- **N19（重複）。** D5 的迴圈在 `src/core/doctor.mjs:115-121` 與 `:345-356` 各一份，`hardFails` 在 `:122` 與 `:358` 各自推導，與同一檔 `:63-64` 自己訂的「警告數一律由 checks 推導」不一致；`installState` 的三元式在 antigravity 與 skills-adapter 逐字相同；應用目錄缺失的判定與環境變數名稱在 adapter 與腳本各一份，腳本的 `notes` 仍然沒有人讀；連結的顯示方式在 D0 與 `list` 已經分岔。這是前次 N5 的延續。修復方向：抽一個共用的 D5 執行函式與一個共用的「安裝態」運算式。
- **N20（對帳 WARN 沒有處置引導）。** 版本相同、內容不同時只說「有差異」，沒有說該怎麼辦。快取該對齊本倉還是舊市集，取決於遷移計畫 §7.2 的市場通道（O7），目前還沒拍板；拍板之前，實機上每次跑 `doctor --harness zcode` 恆有三個 WARN。修復方向：O7 拍板之後補上一句引導。

### 5.2 觀察

- **O13** 兩軸子審的意見處置見 §5.3。
- **O14** 宿主程式包裡還有一個 `ZCODE_DATA_BASE_DIR`（資料的基礎目錄，預設是家目錄；9 處），宿主以 `{ homeDir, dataBaseDir }` 兩個根解析儲存位置。adapter 沒有讀它。設了之後 `.zcode` 的哪些部分會跟著移動，本輪沒有追到底 —— 未驗證；本機沒有設這個變數。前次審查 S4 已經點出「用途沒有追到底」。
- **O15** 預算估算的數字會隨兩件事變：從哪個目錄跑（工作區技能計不計），以及倉庫路徑多長（清單行裡含檔案路徑）。實機：從本倉根目錄是 8,355，從無關目錄是 8,002；同一個提交改到路徑長 20 個字符的倉外克隆跑，多 20 個字符。兩者都是腳本既有的設計。
- **O16** 報告路徑與盲審：見本報告開頭「盲審」一欄。任務卡指定的路徑已經被另一份報告佔用，兩份報告的檔名要怎麼區分，由 Owner 決定。
- **O17** 修復報告的兩處小落差：宣稱 `list` 人讀輸出標示 `state` 與 `agentsDir`，實際上 `list` 只印連結標記，`state` 與 `agentsDir` 只有 D0 印；目錄樹指紋只給雜湊、沒有載明方法，無法逐位元組重現。
- **O18** 遠端 `main` 在 `4a254b4`，Actions 是 success；本地領先的提交都還沒有真實的 Actions 紀錄。三格本地重現的結果見 §3.7。
- **O19** 類 Unix 側沒有實跑：WSL 的發行版閒置之後很快就關閉、`/tmp` 跟著清空，排好的 Linux 探針沒有跑成。symlink 被略過（S7）與 `realpathSync` 的行為在 Linux 上是讀碼判定。三格 CI 的 WSL 那一格不受影響（克隆與 Node 都是當場重建）。
- **O20** 前次 N1 的其餘各項（目標被換成目錄時五個指令以原始堆疊結束、單檔寫入不走注入縫、卸載後留下空的 `agents/`）不在這次的範圍裡，本輪沒有重驗；沙箱裡 `ZCODE_STORAGE_DIR` 的卸載之後，該目錄下確實還留著空的 `agents/`。N2 的「一致」夾具已經改成真的外掛目錄，並補上「同版內容差異」的案例。

### 5.3 兩軸意見處置

兩軸各自獨立看同一份 diff，回報之前互不可見。每一條都經主審重現或讀碼核對：

| 軸 | 意見 | 處置 |
|---|---|---|
| Standards | 快取裡有懸空 junction 時 `doctor` 以原始堆疊結束（該軸列應修） | 採計 → N14。主審沙箱重現（exit 1、無 JSON、`ENOENT … stat`）。要少見的快取狀態才觸發，依前次 N1 的口徑列建議 |
| Standards | e2e 的「可確定 1 條」是因為 `isDirectory()` 略過連結才成立（該軸列應修） | 採計 → S7。主審重現：以 junction 裝入兩條技能之後，估算不變。至於「斷言被別處滿足」：那條斷言在變異 M24 下會轉紅，鑑別力還在，不另列 |
| Standards | `.tmp` 清理、環境變數路徑、`broken_link` 三處零測試（該軸列應修） | 採計事實、等級改建議 → N16。「每條新測試配一個變異」是審查方法，不是實作者的程式規範 |
| Standards | D5 迴圈兩份、`hardFails` 兩處推導、鎖檔損毀路徑不跑 | 採計 → N12、N19 |
| Standards | 無版本可比仍稱「版本一致」；缺應用目錄時自檢必然報少計 | 採計 → N18（主審沙箱重現） |
| Standards | 應用目錄缺失的判定、環境變數名稱、`installState` 三元式、連結顯示各有多份 | 採計 → N19 |
| Spec | 修復報告的 B 面以 CRLF 工作樹量測（該軸列應修）；「26 條／8,355」與審查的「25／8,002」沒有說明 | 採計 → S6。後者主審查明是工作區技能計不計的差別（§3.1），不是缺陷 |
| Spec | 鎖檔損毀時仍不跑 D5 | 採計 → N12 |
| Spec | `--app-dir` 目錄在、結構不在仍 PASS；環境變數路徑零測試 | 採計 → N13、N15／N16（主審沙箱重現 PASS「內建 0 條」） |
| Spec | 差異 WARN 沒有處置引導 | 採計 → N20 |
| Spec | antigravity 根斷鏈時 `installed=true` 與 `state=broken_link` 並列 | 採計 → N18（主審重現） |
| Spec | 同根測試只驗預算側 | 採計 → N16 |
| Spec | 順修 N1、N6 是多做 | 採計 → §4「回歸與範圍」、N16 |
| Spec | 勘誤：§4.2、§6、§8.1 在來源倉的安裝器規格，本倉的規格只到 §3 | 採計：主審派發時寫錯了出處，本報告「對照文件」一欄已改正 |

---

## 6. 併入結論與建議順序

**可併入**（指修復提交本身）：阻擋 0、應修 2、建議 9、觀察 8。S1–S5 五條的修復都屬實：唯讀核查在安裝之前就會跑、內建技能計入而且不再假綠、對帳是真的逐位元組、連結的真實路徑帶得出來、預算與對帳讀同一個根；三格 CI 全綠，變異 27 個裡 18 個轉紅。

M3 還不能宣告完成。B1 的三個子句裡，兩個的實機證據齊備而且可以重現；「與舊倉 9 面體檢零衝突」這一個還差兩件事：修復報告的 B 那一欄要更正（S6），接管之後的處置要 Owner 拍板（N8）。

建議順序：

1. **S6**：以 LF 匯出重跑 B 面，更正修復報告 §3.3 那一列（§3.2 的三方並列表可以直接引用）。
2. **N8 請 Owner 拍板**，連同 O7 的市場通道；這兩個決定會影響 N20 的訊息怎麼寫。
3. **S7**：先確認技能清單腳本的真源在哪一邊，補 `statSync` 的判斷與一條測試。量級只有可確定用量的 8% 左右，要不要留在應修，由 Owner 定。
4. **N12 到 N16 併進下一次修復**：鎖檔損毀的路徑、應用目錄的結構檢查、對帳的 try／catch、測試的環境隔離，以及八個變異全綠的洞。
5. N17 到 N20 與觀察 O13 到 O20 交 Owner 排程。前次的 N1 到 N11 仍然有效，其中 N1 的 `.tmp` 殘留已經修掉。
6. push 仍然由 Owner 拍板：遠端 `main` 在 `4a254b4`，本地領先的提交都還沒有真實的 Actions 紀錄；三格本地重現的結果見 §3.7。
