# siltloop M0 終審複審（2026-12-31）

- **Project**：`siltloop`（本倉根目錄；絕對路徑含私有標識，依遷移計畫 §7.1 不抄入）
- **審查對象**：HEAD `875dbee`，領先 `origin/main`（`0bacfee`）12 筆、未推送。本輪封頂只驗兩項：(1) 前次複審的 4 條應修（N1、N2、N3、S3 殘留）的修復；(2) 未推送歷史的重寫。
- **對照文件**：前次複審 `docs/review/ZCODE_REREVIEW_261231_siltloop_m0_fix.md`（本倉）；修復輪的實作者報告 `tasks/antigravity/261231_1700_fix_siltloop_m0_r2_report.md`、歷史重寫的實作者報告 `tasks/antigravity/261231_1841_siltloop_history_rewrite_report.md`、遷移計畫 `docs/research/siltloop-migration-plan.md`（後三者皆在來源倉 `zcode-plugin`）。
- **審查方式**：
  - 讀：`67c3cc1..HEAD` 全文 diff（31 檔：修 26、增 5）、守衛與掃描器、三份 README、`ci.yml`、`src/` 全部改動；重寫前後 12 對提交的逐對差異與中繼資料。
  - 重跑（倉外 LF 克隆，91 個追蹤檔全為 `i/lf w/lf`）：`ci.yml` 五個步驟照 run 塊原文、以 `bash --noprofile --norc -eo pipefail` 執行 —— Windows + Node 24.15.0、Windows + Node 22.24.0（官方 zip，SHASUMS256 校驗通過）、WSL Ubuntu 24.04.4 + Node 22.24.0（官方 tar.xz，`sha256sum -c` 通過，隔離 HOME）。時刻 2026-12-31 19:08–19:14 +0800。
  - 探針與變異共 44 次（含對照組）：8 條真實禁用詞逐一植入、大小寫與邊界、追蹤／未追蹤三種位置、掃描器忽略 `before`／`after`、清單清空、格式合法的錯 digest、7 處斷鏈、新舊 CI 指令前後對比、文件聲明 6 種寫法。每次做完即還原，還原後 0 個髒檔。
  - 歷史：兩套互相獨立的掃描，逐提交掃全部 blob 與提交說明 —— 倉內守衛的掃描器（重現實作者的方法），以及主審自寫的逐位元組字面掃描（明文取自遷移計畫 §7.1、來源倉 LICENSE 與 git 作者欄三個獨立來源）。兩套都先對「重寫前的舊歷史」跑對照組，看得到已知命中之後才採信新歷史的 0。
  - 量測：重寫前後的樹雜湊逐對比較；真實 `npm pack` → 一次性 prefix → 隔離家目錄 → 無關目錄實跑 12 次文件指令；未加鹽雜湊的暴力枚舉耗時。
  - 輔助：Standards、Spec 兩軸子 agent 平行審查（互不可見）；兩軸共 7 條意見（其中 2 條兩軸都提到），全部經主審親自重現後才採計。
- **操作紅線**：除本報告外未修改任何已追蹤檔案；未 push、未 force push；對遠端只做唯讀查詢（`git ls-remote` 與 GitHub API）。任務檔明示「commit 不 push」，與審查技能紅線「never commit」相衝突，依技能「較新的 Owner 決定優先」條款照任務檔執行，僅提交本報告。審查時領先遠端 12 筆，提交後 13 筆。
- **結論**：**可併入（就本輪封頂的兩項）**。阻擋 0、應修 0、建議 8、觀察 8。前次 4 條應修全數修復，新增的守衛對變異有反應；歷史重寫的兩項聲明（12 筆每樹 0 命中、最終樹等價）由主審以獨立方法重現；三格 CI 本地模擬全綠。push 之前有三件 Owner 決定：未加鹽雜湊對兩個短詞形同公開（F1，量測見 §3.1），以及前次留下的 N11、N12。
- **本報告狀態**：已提交留存（未 push）。已按去識別化關鍵詞與絕對路徑自掃，0 命中。

---

## 0. 總覽

### 0.1 前次 4 條應修逐項狀態

| ID | 狀態 | 一句話證據 |
|---|---|---|
| N1 | ✅ 已修 | 守衛只存 8 條 SHA-256 與長度，追蹤檔裡再無可拼裝的清單；8 條 digest 全部對得上獨立導出的明文；真詞植入 8/8 轉紅、輸出零明文。殘留取捨見 F1 |
| N2 | ✅ 已修 | 改掃 `git ls-files` 的追蹤檔；植入已追蹤的 `docs/review/` 檔 → 紅；讓追蹤函式略過 `docs/`、或只略過 `docs/review/` → 都紅 |
| N3 | ✅ 已修 | CI 與 `check:links` 都是 `node scripts/check-md-links.mjs .`；同一條 `docs/review/` 斷鏈，舊指令 exit 0、新指令 exit 1 |
| S3 殘留 | ✅ 已修 | 兩份插件 README 明寫「`siltloop` 目前還不能安裝本插件」，回滾段不再描述市集流程；新增文件聲明守衛；文件裡的指令在安裝態逐條實跑全部 rc 0 |

### 0.2 實作者聲明核對

歷史重寫報告：

| # | 聲明 | 判定 | 驗證方法 |
|---|---|---|---|
| 1 | 基準 `origin/main` 為 `0bacfee…`、未動 | ✅ | 即時 `git ls-remote origin refs/heads/main` 同值；GitHub `pushed_at` 仍為 2026-12-31T07:13:51Z |
| 2 | 重寫後 HEAD `875dbee`，領先 12 筆，未 push、未 force push | ✅ | `git rev-list origin/main..HEAD` 12 筆；首筆的父提交為 `0bacfee`；遠端未變 |
| 3 | 全歷史守衛掃描 `commits=12, totalHits=0, totalOldGuard=0` | ✅ | 兩套掃描的新歷史結果都是 0；同一套掃描對舊歷史報 9 處命中（對照組） |
| 4 | 最終樹與重寫前等價（`git diff --stat 8a30ab0 875dbee` 為空） | ✅ | 兩筆的樹雜湊相同（`fbc6ca67b6…`）；第 6–12 筆的樹雜湊新舊逐筆相同 |
| 5 | 只替換第 4、5 筆樹裡的守衛檔 | ✅ | 逐對差異：第 4、5 筆只差 `tests/deident-guard.test.mjs`；第 1–3 筆另差三份 `plugin.json` 的作者行（報告 §1 第 1 點有交代） |
| 6 | 12 筆的順序、作者／提交者與時間戳全數保留 | ✅ | 姓名、電子郵件、作者時間、提交者時間、主旨 12/12 相同 |
| 7 | N10：首筆說明含 `Origin: migrated from zcode-plugin@d587a18.` | ✅ | `git log -1 --format=%B 16bcf11`；該定點存在於來源倉 |
| 8 | 語法檢查 55 檔，另驗 `cb40f1d` 的守衛檔 | ✅ | 三格皆 55 檔 exit 0；該提交跑當時的套件 138/138 |
| 9 | `npm test` 151 / 151 | ✅ | Windows 兩格 151 / 151 / 0 跳過；WSL 151 條：150 過、0 敗、1 按平台跳過 |
| 10 | `check:links` 19 條相對連結全可達（23 檔） | ✅ | 三格皆 19 / 23 |
| 11 | `check:tarball` 61 檔、172,308 bytes | ✅ | Windows 兩格 61 / 172,308；WSL 61 / 172,312 |
| 12 | 工作樹乾淨，未追蹤僅 `.mimosa/`、`.zcode/` | ✅ | `git status --short` 同 |

修復輪報告（只核對 4 條應修與其數字）：

| # | 聲明 | 判定 | 驗證方法 |
|---|---|---|---|
| 13 | N1：改用雜湊清單，比對邏輯抽到 `tests/support/deident-scan.mjs`，另加自檢 | ✅ | 讀檔；8 條 digest 與獨立明文逐一比對；探針與變異見 §3.1 |
| 14 | N2：改掃追蹤檔，不再排除 `docs/review/`，內建斷言；略過 `docs/` 的變異轉紅 | ✅ | Q1–Q3、M16、M16b，見 §3.2 |
| 15 | N3：CI 改用預設集，另加 `npm run check:links` | ✅ | L0–L7 與新舊指令對比，見 §3.3 |
| 16 | S3：兩份 README 如實改寫，新增 `tests/docs-install-claims.test.mjs` | ✅ | 讀檔；D0–D6；安裝態 12 次呼叫，見 §3.4 |
| 17 | tarball SHA-256 `3cb2b8f9…`（報告 §5.4，量於重寫前的 `8a30ab0`） | ✅ | 本輪在 HEAD 實打，雜湊逐字元相同 |
| 18 | 建議 N4–N9、N13 已修 | ⚠️ 未逐項驗證 | 本輪封頂；附帶看到的見 O24 |
| 19 | N10–N12 未動（Owner 決定） | ✅ 如實 | N10 已由歷史重寫補上；N11、N12 仍待 Owner |

未勾選的聲明一律是 ⚠️，不算 ✅。

### 0.3 新發現（依封頂一律列建議）

| ID | 摘要 | 位置 |
|---|---|---|
| F1 | 未加鹽的 SHA-256 對兩個短詞沒有保護力：3 字母的詞 0.0 秒、5 字母的詞 7.9 秒即可還原唯一前像 | `tests/deident-guard.test.mjs:21-28` |
| F2 | 文件聲明守衛沒有正向對照，且只認單行的 `--only` 寫法 | `tests/docs-install-claims.test.mjs:19-25` |
| F3 | 「目前可裝哪些組件」在三份 README 各寫一次，守衛守不到這種散文 | `README.md:39`、`plugins/project-guardrails/README.md:56`、`plugins/skill-forge/README.md:66` |
| F4 | 守衛靜默略過含 NUL 的追蹤檔，UTF-16 文字檔整檔不掃 | `tests/deident-guard.test.mjs:52` |
| F5 | 內建斷言寫的是 `docs/` 而不是 `docs/review/`，鑑別力依賴「`docs/` 底下目前只有 `review/`」 | `tests/deident-guard.test.mjs:48` |
| F6 | 指向已刪體檢腳本的殘留 6 處（前次 N7 的同類） | 見 §5 |
| F7 | 重寫前的提交仍留在本機物件庫，經 reflog 與 `ORIG_HEAD` 可達 | 本機 `.git` |
| F8 | CI 連結步驟直接叫腳本，tarball 步驟走 `npm run`，呼叫字串多一份 | `.github/workflows/ci.yml:41`、`package.json:25` |

### 0.4 前次更正

1. **N1 的修復方向沒有算到短詞。** 前次把「只存雜湊」列為可行方案之一，未指出未加鹽的 SHA-256 對 3、5 個字母的詞幾秒就能反推（§3.1 有量測）。實作者照方案做完，也已在守衛檔註解寫明這個限制；問題出在前次給方向時沒講清楚，責任在審查方。
2. **本輪主審自己的三處失誤，皆已在本輪內更正，相關數字以更正後的為準。**
   - 自寫的歷史掃描器第一版把大寫位元組加錯（+0x32 而非 +0x20），對舊歷史也報 0。因為同時跑了對照組才發現；修正後舊歷史報出 9 處命中，之後才採信新歷史的 0。
   - Windows Node 22 那一格第一次把 Windows 樣式路徑放進 PATH，Git Bash 不認，實際又用 Node 24 跑了一遍。該次結果作廢，加上版本斷言後重跑。
   - Write 工具在本機落地的是 CRLF，Git Bash 能容忍，WSL 的 bash 不能；WSL 腳本轉成 LF 後才跑。
3. **主審原先預期「只略過 `docs/review/` 時內建斷言察覺不到」，實測是紅的。** 原因是 `docs/` 底下目前只有 `review/`。預期錯誤，已改列 F5 並寫明條件。

---

## 1. 阻擋

無。

## 2. 應修

無。前次 4 條應修的修復證據見 §3.1–§3.4；本輪新發現依封頂全列建議。

---

## 3. 逐項檢查

### 3.1 N1：守衛把私有標識寫進公開倉

**事實**（`tests/deident-guard.test.mjs:20-29`、`tests/support/deident-scan.mjs`）：禁用詞只以 `{ digest, length, before?, after? }` 存在；掃描時在「字母、數字與 `_ . / \ : -`」的連續段內逐窗計算 SHA-256；命中結果只回「第幾個詞、第幾行」。另有 8 條掃描器單元測試（一律合成詞）與 1 條守衛自檢。

**追蹤檔裡已無可拼裝的清單**：12 棵提交樹中，第 1–3 筆沒有守衛檔；第 4–12 筆的 `tests/deident-guard.test.mjs` 一律是雜湊版 —— `.join("")` 拼裝 0 處、`new RegExp(` 0 處、8 個 digest，digest 集合與 HEAD 相同。

**digest 是否真對應明文**（倉內驗不了的一步，本輪在外部驗）：8 條全部對上，長度與邊界旗標一致。

| 禁用詞 | 長度 | 旗標 | 獨立來源 | 結果 |
|---|---|---|---|---|
| #1 | 8 | 無 | 遷移計畫 §7.1「去識別化遺漏」一列 | 相符 |
| #2 | 11 | 無 | 同上 | 相符 |
| #3 | 16 | 無 | 同上 | 相符 |
| #4 | 9 | `after` | 同上，取路徑末兩段（反斜線） | 相符 |
| #5 | 10 | `after` | 同上（原始碼字串的雙反斜線） | 相符 |
| #6 | 9 | `after` | 同上（正斜線） | 相符 |
| #7 | 5 | `before`＋`after` | 來源倉 LICENSE 的著作權行 | 相符 |
| #8 | 3 | `before`＋`after` | 來源倉 git 作者欄的首個詞 | 相符 |

守衛檔第 17 行給「新增一詞時在本機算雜湊」的指令，照原文對 8 條實跑，輸出與上表的 digest、長度一致。重寫前舊守衛的五個 RegExp，取其來源字串與上表的候選比對：其中四個對應 #1、#2、#3、#7，第五個（長度 22）是使用者目錄的完整路徑寫法（對計畫所列路徑的反斜線、正斜線、大寫三種寫法都相符）。也就是說現在的清單涵蓋舊守衛的全部範圍，另多出前次 §3.6 點名缺漏的作者名。

**探針**（臨時克隆內，植入位置為已追蹤的 `plugins/memory-loop/README.md`）：

| 探針 | 結果 |
|---|---|
| 乾淨樹（對照） | rc 0 |
| #1–#8 逐一植入 | 8/8 rc 1，回報的詞序正確；#4–#6 另連帶命中 #8（路徑末段就是該整詞） |
| #1 的大小寫變體（全大寫） | rc 1 |
| #8 後接一個字母 | rc 0（整詞邊界，如設計） |
| #4 後接字母 | rc 0（`after` 邊界，如設計） |
| 以上各次的輸出 | 先剝除絕對路徑再檢查，明文 0 處 |

**變異**：

| 變異 | 受測 | 結果 |
|---|---|---|
| 掃描器忽略 `before` | `deident-scan.test.mjs` | 8 測 2 敗 |
| 掃描器忽略 `after` | `deident-scan.test.mjs` | 8 測 2 敗 |
| 清單清空 | 守衛 | 自檢轉紅 |
| #1 的 digest 換成格式合法的錯值 | 守衛 | 乾淨樹 rc 0；植入真實的 #1 仍 rc 0 |

最後一列是這個設計的限制：倉內只能驗格式，驗不了 digest 對不對。守衛檔第 18–19 行已經寫明，日後改清單必須在本機用明文探針跑一次。

**保護力量測**（未加鹽 SHA-256；對 `[a-z]{L}` 全空間枚舉，單核 Node 實測 1.50 MH/s；只記錄是否找到前像與耗時）：

| 禁用詞 | 長度 | 全空間 | 實測／推估 |
|---|---|---|---|
| #8 | 3 | 17,576 個 | **0.0 秒**，找到唯一前像 |
| #7 | 5 | 11,881,376 個 | **7.9 秒**，找到唯一前像 |
| #1 | 8 | 2.09×10¹¹ 個 | 未枚舉；同速率約 39 小時 |
| #4、#6 | 9 | 5.43×10¹² 個 | 約 1,008 小時 |
| #5 | 10 | 1.41×10¹⁴ 個 | 約 26,220 小時 |
| #2 | 11 | 3.67×10¹⁵ 個 | 約 68 萬小時 |
| #3 | 16 | 4.36×10²² 個 | 不可行 |

單核 Node 的速率是最保守的下限，GPU 或字典法會快上數個數量級。另外 #4–#6 的形狀可從長度與註解類別推出（固定前綴加一個短名），實際未知的部分只有那幾個字母。結論：雜湊對 #2、#3 有實質保護，對 #8 與 #7 形同公開。這是 F1 與 §6 第 1 項的依據。

### 3.2 N2：守衛略過 `docs/review/`、掃工作樹

**事實**（`tests/deident-guard.test.mjs:46-56`、`scripts/tracked-files.mjs`）：檔案清單取自 `git ls-files -z`，沒有任何目錄略過項；第 48 行斷言掃描範圍內有 `docs/` 下的追蹤檔。

| 探針 | 結果 |
|---|---|
| 真詞植入已追蹤的 `docs/review/ZCODE_REVIEW_261231_siltloop_m0.md` | rc 1，回報詞序正確 |
| 同一句放進未追蹤的新檔 `docs/review/probe-untracked.md` | rc 0（不在追蹤清單）；`git add` 之後 rc 1 |
| 放進未追蹤的根目錄檔 | rc 0 |
| 變異：追蹤函式略過 `docs/` | rc 1（內建斷言） |
| 變異：追蹤函式只略過 `docs/review/` | rc 1（同上；理由見 F5） |

前次要求的兩點（拿掉 `review`、改取 `git ls-files`）都落實。掃描範圍是追蹤檔，所以新建的檔案要 `git add` 之後才會被掃到 —— 這是設計，也是守衛在本機的實際觸發時機（見 §4 觸發鏈）。

### 3.3 N3：CI 連結檢查讓 `docs/` 退出範圍

**事實**：`.github/workflows/ci.yml:41` 與 `package.json` 的 `check:links` 都是 `node scripts/check-md-links.mjs .`；`scripts/check-md-links.mjs:9、11` 的用法註解已同步（預設集的內容、帶明確目標會整個取代預設集）。帶明確目標會取代預設集的行為不變。追蹤的 `.md` 全部落在預設集內，之外 0 檔。

| 探針 | 結果 |
|---|---|
| 乾淨樹，預設集 | rc 0，19 條連結、23 檔 |
| 斷鏈放進 `docs/review/` 的兩份報告 | 各 rc 1 |
| 斷鏈放進根 `README.md`、`skills/cross-review/SKILL.md`、`plugins/memory-loop/README.md`、`subagents/README.md`、`plugins/project-guardrails/README.md` | 各 rc 1 |
| 同一條 `docs/review/` 斷鏈：舊 CI 指令（`67c3cc1`，6 個明確目標）對新指令 | exit 0 對 exit 1 |

前次建議的指令本身漏了 `docs/`，這一輪已改正，前後對比成立。

### 3.4 S3 殘留：兩份插件 README 的安裝方式不可用

**事實**：

- `plugins/skill-forge/README.md:66`：「**`siltloop` 目前还不能安装本插件。**」，說明唯一 adapter 只提供 `memory-loop` 與 `cross-review`、適配排在 M2。回滾段（`:153-159`）改為「接入後用 `siltloop uninstall`；在那之前沒有安裝態可回滾」，只剩還原 `AGENTS.md` 一條手動步驟。安裝段的標題已無孤立的 `### 4.`、`### 5.` 編號。
- `plugins/project-guardrails/README.md:56`：同樣明寫目前不能安裝；「在市场里 Install」已除。
- 根 `README.md:39`：寫明目前只有 `memory-loop` 與 `cross-review` 可裝，其餘排在 M2。
- 新增 `tests/docs-install-claims.test.mjs`：隨包 `.md` 裡 `siltloop … --only <組件>` 的組件名必須在 `knownComponentNames()`（`src/adapters/index.mjs:7`）內，與 CLI 驗證 `--only`／`--exclude` 同源。全倉隨包文件只剩 `plugins/memory-loop/README.md:56` 一條 `--only` 指令，組件已知。

**探針**：

| 探針 | 結果 |
|---|---|
| 乾淨樹 | rc 0 |
| 植入 `` `siltloop install --only nope` `` 到隨包 README | rc 1 |
| 同一句放進 `docs/review/`（對照） | rc 0 |
| 植入未知子命令 `siltloop frobnicate --only nope` | rc 1 |
| `npx siltloop install --only nope` | rc 1 |
| 植入 `siltloop install --exclude nope` | rc 0（未涵蓋，F2） |
| `--only` 換行後才出現 | rc 0（未涵蓋，F2） |
| CLI 實跑 `install --only nope`、`install --exclude nope`（dry-run、隔離家目錄） | 皆 exit 2 |

**安裝態實跑**（真實 tarball → 一次性 prefix → 隔離家目錄，先建好 README 說應存在的宿主目錄；從無關目錄經 npm 的 shim 呼叫）：

| 來源 | 指令 | 結果 |
|---|---|---|
| `README.md:10、19` | `siltloop list` | rc 0；`installed=true`，組件 `memory-loop`、`cross-review` |
| `README.md:22` | `install --harness antigravity --dry-run` | rc 0 |
| `README.md:23` | `install --harness antigravity` | rc 0 |
| `README.md:26` | `doctor --harness antigravity` | rc 0；PASS、`hardFails=0`、`warnings=0` |
| `plugins/memory-loop/README.md:56-57` | `install --harness antigravity --only memory-loop`、`doctor` | 皆 rc 0；`warnings=0` |
| `README.md:31`（植入舊鎖檔） | `doctor`、`diff` | 皆 rc 0；`doctor` 多 1 條 WARN，`diff` 附 `legacyLockfiles` 與遷移提示 |
| `README.md:35`（刪除舊鎖檔後） | `doctor --harness antigravity` | rc 0；`warnings=0` |
| `plugins/skill-forge/README.md:155` | `uninstall --harness antigravity` | rc 0；之後 `doctor` `warnings=0` |

12 次呼叫全部如文件所述。開源使用者照任何一份隨包 README 操作，不會再得到前次那種 exit 2。

### 3.5 歷史重寫

**提交對照**（`origin/main..HEAD`；「差異」指舊提交對新提交）：

| # | 舊 | 新 | 樹雜湊 | 舊→新的差異 |
|---|---|---|---|---|
| 1 | `d083722` | `16bcf11` | 不同 | 三份 `plugins/*/.zcode-plugin/plugin.json` 的作者行；說明多一行 `Origin:` |
| 2 | `19df905` | `eea4559` | 不同 | 同上三行 |
| 3 | `af4c007` | `0afbd65` | 不同 | 同上三行 |
| 4 | `dd81a12` | `cb40f1d` | 不同 | 只有 `tests/deident-guard.test.mjs`（+52／−17）：拆字拼裝的清單換成內聯雜湊版 |
| 5 | `2c4b986` | `67c3cc1` | 不同 | 同第 4 筆 |
| 6–12 | `b83a46a` … `8a30ab0` | `1e0dc32` … `875dbee` | **相同（7/7）** | 無 |

**每樹 0 命中**：兩套掃描逐提交掃全部 blob 與提交說明。

| 掃描 | 舊歷史（對照組） | 新歷史 |
|---|---|---|
| 倉內守衛的掃描器＋8 條 TERMS | 命中 9（第 1–3 筆各 3）；提交說明 0 | 命中 0；提交說明 0 |
| 主審的字面掃描（逐位元組） | 命中 9（同上）；第 4、5 筆帶舊守衛（拼裝 5 處） | 命中 0；提交說明 0；舊守衛 blob 0、拼裝 0 |

主審的字面掃描另含延伸型樣：電子郵件 0、中文工作室名 0。磁碟機路徑與 `users/*` 的命中都是測試夾具或文件裡的範例（`alice`、`kim`、`fake-home` 等，另有一處以來源倉為根的夾具路徑，見 O22），真實使用者名 0。

**最終樹等價**：`8a30ab0` 與 `875dbee` 的樹物件是同一個（`fbc6ca67b6…`），比「diff 為空」更強；第 6–12 筆的樹也逐筆相同，所以重寫只動了前五棵樹。

**push 會發布的範圍**：從本倉新做一個 `file://` 克隆，12 筆舊提交與舊守衛的 blob 在克隆裡全部不存在；舊的 HEAD 不是新 `main` 的祖先。

**中繼資料**：12 對的姓名、電子郵件、作者時間、提交者時間、主旨全同。說明本文的差異只有兩種：首筆多了 `Origin: migrated from zcode-plugin@d587a18.`（N10），其餘 11 筆的結尾多一個空行（O19）。

**重寫過的提交仍是好的點**：逐一檢出 5 筆改過樹的提交，跑當時的測試套件 —— 第 1–3 筆 135/135、第 4–5 筆 138/138；之後切回 HEAD 151/151。日後 `git bisect` 走得下去。

**遠端與本機**：遠端 `main` 仍為 `0bacfee`，倉庫 Public，Actions run 數 0。本機沒有其他分支、標籤、stash 或 worktree 指向舊提交；`git fsck` 通過。重寫前的提交仍在本機物件庫裡，只經 reflog 與 `ORIG_HEAD`（指向舊 HEAD `8a30ab0`）可達（F7）。

---

## 4. 連動與回歸檢查

### 連動檢查

- **觸發鏈**
  - CI：`push: main` 與 `pull_request` 觸發 3 格，五個步驟的順序與矩陣未變。三個守衛測試（`deident-guard`、`deident-scan`、`docs-install-claims`）的檔名都匹配 `tests/*.test.mjs`，三格都跑到。連結步驟改用預設集；tarball 步驟改走 `npm run check:tarball`。
  - 守衛在本機的觸發時機：只掃追蹤檔，新檔案要 `git add` 之後才進範圍；CI 在 push 之後才跑，對公開倉而言真正的閘門是 push 前的那一次本機執行。
  - 鉤子：三插件 `hooks.json` 與鉤子腳本未動；`hooks/lib/io.mjs` 三份各改一行註解。真機宿主層未驗證。
  - 技能與子 agent：`skills/cross-review/SKILL.md` 的 frontmatter 未動，觸發條件與預算不變；覆寫條款（`:58`）改回「與本技能 —— 含其紅線 —— 衝突時，較新的 Owner 決定優先」，前次 N8 指出的指涉對象問題已補回。子 agent 定義未動。
  - 文件指涉：兩份插件 README → 根 README「Components」存在；memory-loop README 的指令可用；隨包文件沒有指向不存在安裝能力的指令。
- **共享狀態**

| 共享狀態 | 生產者 → 消費者 | 判定 |
|---|---|---|
| 追蹤檔清單 | `scripts/tracked-files.mjs` → 去識別化守衛、文件聲明守衛、tarball 對帳 | 單一來源，三個消費者 |
| 已知組件 | `src/adapters/index.mjs#knownComponentNames` → CLI 驗證 `--only`／`--exclude`、文件聲明守衛 | 同源 |
| 禁用詞 digest | `tests/deident-guard.test.mjs` ↔ 第 4–12 筆提交樹裡的守衛檔 | 同一組 digest |
| 連結檢查目標集 | 腳本預設集 ↔ `ci.yml:41` ↔ `package.json` | 一致（都是 `.`） |
| 舊鎖檔名與提示 | `src/core/lockfile.mjs` 的 `LEGACY_LOCK_NAMES`、`LEGACY_LOCK_HINT`、`LEGACY_RESIDUAL_HINT`、`findLegacyLockfiles()` → `doctor`、`planner`、`cli` | 已收成單一來源（讀 diff 確認）；對應 e2e 測試在矩陣中通過 |
| 「可裝哪些組件」的散文 | 三份 README ↔ adapter 的 `knownComponents` | 三份硬編碼，M2 接入後會同時過期；守衛只守 `--only` 指令形式（F3） |

- **驗證層級**

| 層級 | 實作者 | 本輪 |
|---|---|---|
| 單元（`node --test`） | 三格 | 三格；44 次探針與變異 |
| 直調 CLI | 沙箱、本機唯讀 | 安裝態 12 次呼叫（隔離家目錄）；CLI 參數驗證 2 次 |
| 體檢／靜態 | `check:links`、`check:tarball`、歷史掃描 | 三格；斷鏈探針；兩套歷史掃描含對照組 |
| 安裝態／產物 | tarball → 一次性 prefix | 同左；tarball SHA-256 相同 |
| 中間提交 | 未做 | 5 筆重寫過的提交各自跑當時的套件 |
| GitHub CI | 未做 | **未驗證**（Actions run 數 0） |
| 真機宿主 | 未做 | **未驗證**（M2 範圍） |

### 回歸與範圍

**對基底 `67c3cc1` 的行為變更**（其餘差異為註解、文案、測試）：

1. 去識別化守衛：掃描範圍由工作樹（略過 `docs/review/`）改為追蹤檔；禁用詞由可拼裝的字面改為雜湊；新增自檢。
2. `doctor`：`warnings` 一律由 `checks` 推導，三條返回路徑同源。
3. `diff`：同目錄有舊鎖檔時，輸出多 `legacyLockfiles` 與 `hint`；exit code 不變。
4. CLI：`--only`／`--exclude` 的已知組件改由 `knownComponentNames()` 提供；未知組件仍 exit 2。
5. CI：連結步驟改用預設集；tarball 步驟由印清單改為對帳。
6. `cross-review` 技能：覆寫條款的措辭。
7. 文件：兩份插件 README 的安裝與回滾段、根 README 的 Components 與遷移段。

**未動區域**：`subagents/`、`LICENSE`、`THIRD-PARTY-NOTICES.md`、`bin/`、`skills/doc-protocol/`、所有 `hooks.json`、`.gitignore`、`.gitattributes`。

**測試重跑**（倉外 LF 克隆，`PLUGIN_TELEMETRY=off CI=1`）：

| 環境 | 語法 | `node --test` | 回歸腳本 | 連結 | tarball |
|---|---|---|---|---|---|
| Windows，Node 24.15.0 | 55 檔，exit 0，2.4 s | tests 151 / pass 151 / fail 0 / skipped 0，2.9 s | 不適用（僅 Linux） | 19 可達（23 檔） | 61 檔，172,308 bytes |
| Windows，Node 22.24.0 | 55 檔，exit 0，2.4 s | 151 / 151 / 0 / 0，2.9 s | 不適用 | 19 可達 | 61 檔，172,308 bytes |
| WSL Ubuntu 24.04.4，Node 22.24.0 | 55 檔，exit 0，1.1 s | tests 151 / pass 150 / fail 0 / **skipped 1**，0.8 s | PASS=79 FAIL=0，2.9 s | 19 可達 | 61 檔，172,312 bytes |

WSL 跳過的那 1 條是「出貨頁面腳本在 PowerShell 5.1 真跑」，按平台跳過。三格數字與實作者報告的矩陣逐項相同。

**產物**：`siltloop-0.1.0.tgz`，61 項，172,308 bytes，解壓 465,851 bytes，SHA-256 `3cb2b8f9f56526edea4d123951a7d8a1f5f7dee21bafeea15467fa1a1e6c8dfd`。構成：`LICENSE` 1、`README.md` 1、`THIRD-PARTY-NOTICES.md` 1、`bin/` 1、`package.json` 1、`plugins/` 33、`skills/` 6、`src/` 11、`subagents/` 6；不含 `tests/`、`scripts/`、`.github/`。

**倉庫衛生**：領先遠端 12、落後 0；未追蹤僅 `.mimosa/`、`.zcode/`（既有）。同內容重複檔僅 `plugins/{memory-loop,project-guardrails}/hooks/lib/io.mjs` 一對（刻意保持相同，本輪兩份改了同一行註解後仍相同）。密鑰型樣掃描全樹：命中 1 檔 3 行，皆為 `tests/guard-per-field.test.mjs` 的合成夾具（值等於 AWS 文件的範例金鑰，用來測守衛攔截寫入）；私鑰區塊 0；兩份既有審查報告 0。遠端 `main` 仍為 `0bacfee`，Actions run 數 0。

---

## 5. 建議與觀察

### 建議

| ID | 建議 | 位置／證據 |
|---|---|---|
| F1 | **push 前由 Owner 拍板**：兩個短詞的雜湊形同公開。(a) 接受現況並在計畫 §7.1 記下取捨 —— 其中作者名本來就會隨提交的中繼資料公開，著作權人名則是 Owner 選擇不在新倉署名的那個；(b) 改存 HMAC-SHA-256，金鑰不進倉、由環境變數或 CI secret 提供，缺金鑰時守衛必須明確標示「未執行」而不是通過 —— 代價是多一把要在本機與 CI 保管的密鑰。兩面並陳，不替 Owner 決定 | `tests/deident-guard.test.mjs:21-28`；§3.1 量測 |
| F2 | 文件聲明守衛加一條正向對照（合成的壞聲明必須被拒），並把 `--exclude` 與換行後的 `--only` 一併守住 —— CLI 對 `--exclude` 的未知組件同樣 exit 2 | `tests/docs-install-claims.test.mjs:19-25`；把正則弄壞後乾淨樹與植入壞聲明都是 rc 0 |
| F3 | 三份 README 的可裝組件清單改成指向 `siltloop list` 或由守衛一併檢查散文；否則 M2 接入後三處同時過期 | `README.md:39`、`plugins/project-guardrails/README.md:56`、`plugins/skill-forge/README.md:66` |
| F4 | 含 NUL 的追蹤檔被略過時至少列出檔名，或對帶 BOM 的 UTF-16 檔解碼後再掃。實測：UTF-16LE 的追蹤檔內含真詞，守衛 rc 0 | `tests/deident-guard.test.mjs:52` |
| F5 | 內建斷言直接寫 `docs/review/`。現在寫 `docs/` 也紅，是因為 `docs/` 底下只有 `review/`；一旦 `docs/` 另有檔案，只略過 `docs/review/` 的回歸就不會被發現 | `tests/deident-guard.test.mjs:48` |
| F6 | 清掉指向已刪體檢腳本的殘留（該腳本留在來源倉）：`plugins/project-guardrails/README.md:39、285`、`subagents/README.md:15、158、196`、`tests/hook-fail-open.test.mjs:99`。前次 N7 只清了腳本的英文名，中文別名「體檢的 X 面」沒清到 | 同左 |
| F7 | push 之後清理本機的舊物件（`git reflog expire --expire=now --all` 與 `git gc --prune=now`）；在此之前不要從 reflog 在舊提交上建分支或標籤。舊物件留著的好處是本報告 §3.5 的對照還能重做 | 本機 `.git` 的 reflog 與 `ORIG_HEAD` |
| F8 | CI 連結步驟改成 `npm run check:tarball` 的同款寫法 `npm run check:links`，少一份重複的呼叫字串 | `.github/workflows/ci.yml:41`、`package.json:25` |

### 觀察

| ID | 觀察 |
|---|---|
| O19 | 重寫後第 2–12 筆提交說明的結尾多一個空行（舊的以單一換行結尾）。主旨、本文內容不變 |
| O20 | 來源定點 `d587a18` 是遷移提交之後 21 秒才提交的一筆任務檔提交；遷移路徑上的內容與其父提交相同，作為內容指標成立 |
| O21 | 沿用前次：O1（GitHub CI 未實跑）、O2（全域 `npm link` 仍在，本輪未動）、O3（`.mimosa/`、`.zcode/` 未追蹤）、O4（`io.mjs` 一對重複） |
| O22 | `tests/io-telemetry.test.mjs:17` 的夾具用了以來源倉為根的磁碟機絕對路徑形狀；不含私有標識，可改成泛用路徑 |
| O23 | 守衛把每條禁用詞的長度與類別寫在註解裡（設計如此），這是 F1 量測的前提 |
| O24 | 前次建議 N4–N9、N13 本輪未逐項驗證（封頂）。附帶看到的：N7 的 4 處 `healthcheck` 註解已清；N8 的覆寫條款已補回；N9 的 `diff` 提示與 README 遷移段在沙箱走通；N13 的 `check:tarball` 三格通過 |
| O25 | 沿用實作者的觀察：Windows 打出的 tarball 內 `bin/siltloop.mjs` 為 0644，Linux 為 0755，兩岸差 4 bytes |
| O26 | 本輪的探針、變異與掃描腳本、明文清單都只放在倉外的臨時目錄，輸出一律只印計數與索引，收尾已刪除；用過的 WSL 發行版已終止 |

---

## 6. 併入結論與建議順序

**可併入（就本輪封頂的兩項）**。阻擋 0、應修 0、建議 8、觀察 8。前次 4 條應修全數修復：守衛不再把可拼裝的清單帶在追蹤檔裡、掃描範圍涵蓋 `docs/review/` 的追蹤檔、CI 連結檢查回到預設集、隨包文件不再指向不存在的安裝能力；每一條都有「改壞就變紅」的證據。歷史重寫的兩項聲明由兩套獨立掃描與樹雜湊重現，遠端未動。

1. **push 前由 Owner 拍板**：F1（短詞雜湊的取捨 —— 一經 push 就不可撤回）、N11（D4 署名與遠端既有提交的作者欄）、N12（來源倉的三個尾款）。
2. **push 之後**：確認首輪 GitHub CI（O1）；清理本機舊物件（F7）。
3. **順手清**：F2、F5、F6、F8。
4. **其後**：F3、F4；M2 接入時一併處理三份 README 的組件清單。
