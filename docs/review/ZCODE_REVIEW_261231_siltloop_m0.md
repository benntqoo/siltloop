# siltloop M0 遷移提交審查（2026-12-31）

- **Project**：`siltloop`（本倉根目錄；絕對路徑含本機帳號與上層目錄名，依遷移計畫 §7.1「公開倉零私有標識殘留」的要求不抄入）
- **審查對象**：`d083722` feat: migrate verified core, plugins, skills, subagents, and tests from zcode-plugin (M0)（81 檔，+13,239／−0；父提交 `0bacfee` 僅含 `LICENSE`）
- **對照文件**：任務檔 `tasks/zcode/261231_1524_review_siltloop_m0.md`、遷移計畫 `docs/research/siltloop-migration-plan.md`、實作者報告 `tasks/antigravity/261231_1516_siltloop_m0_report.md`（三者都在 `zcode-plugin` 倉）；無前次審查
- **審查方式**：
  - 讀：提交全部 81 檔中的骨架與設定檔；來源倉 `zcode-plugin@d587a18` → 本倉 74 對映射逐檔 `cmp`／`diff`，有差異的 24 檔全文讀過；`src/cli.mjs`、`src/core/{planner,doctor,lockfile,agent-def}.mjs`、`scripts/check-md-links.mjs`、`.github/workflows/ci.yml`、`package.json` 全文。
  - 重跑（皆在倉外臨時克隆、LF 工作樹）：`ci.yml` 三格矩陣的本地模擬 —— Windows + Node 24.15.0、Windows + Node 22.24.0（官方 zip，SHASUMS256 校驗通過）、WSL Ubuntu 24.04.4 + Node 22.24.0（官方 tar.xz，`sha256sum -c` 通過）。時刻 2026-12-31 15:43–15:52 +0800。
  - 量測：真實 `npm pack` → 一次性 prefix 安裝 → 無關目錄實跑；空家目錄復現 CI 的跳過行為；三項變異檢查；沙箱五步復現「舊 harness → siltloop」升級路徑；經既有全局連結重跑 M0 門檻②。
  - 輔助：Standards、Spec 兩軸子 agent 平行審查（互不可見），結論與主審發現相互印證。
- **操作紅線**：除 `.gitignore` 新增 `.codegraph/` 一行（依使用者常駐規則，codegraph 索引後加入，獨立提交）與本報告外，未修改任何已追蹤檔案；另在倉根新增未追蹤的 `.zcode/skills/prepush-ci-analogue/SKILL.md`（本輪方法沉澱，是否入庫由 Owner 定）。未 push、未送審、未對本機真實家目錄執行 `install`。審查時領先遠端 1 筆（`d083722`），提交後 3 筆。
- **結論**：**退回**。阻擋 1、應修 7、建議 10、觀察 10。搬移本身忠實、計畫關鍵詞去識別化成立、三格 CI 本地模擬全綠；但隨行的子 agent 定義含上游 MIT 內容的翻譯而無署名，且 M0 多項計畫承諾未落地 —— 提交尚未 push，此刻修補成本最低。
- **本報告狀態**：已提交留存（未 push）。本報告自身已按去識別化關鍵詞自掃，0 命中。

---

## 0. 總覽

### 0.1 六個面向逐項結論

| 面向 | 判定 | 一句話 |
|---|---|---|
| 搬移完整性 | ⚠️ 部分成立 | 計畫 §1 應搬 74 檔全部到位、路徑正確；§1.2 兩份插件 README 的「改寫」與 §1.3 的「補多 harness 安裝說明」未做；一條測試被改寫而未申報 |
| 去識別化 | ✅ 成立 | 計畫所列五組關鍵詞全樹 0 命中；殘留 3 類非計畫列舉項（S7、G4、G5） |
| 改名 | ⚠️ 部分成立 | 名稱全改到且前後一致；預設鎖檔名無測試守護；舊→新交接受阻（S4） |
| package／bin／CI | ⚠️ 部分成立 | 零依賴、tarball 與執行期讀取一致；CI 從未實跑，本地三格全綠；連結檢查有盲區 |
| 測試真實性 | ⚠️ 部分成立 | 實作者的數字重現屬實；CI 上有 7–8 條結構性跳過；隨包 Python 只在 Ubuntu 腿有守護 |
| 授權邊界 | ❌ 不成立 | 上游 MIT 技能基線的翻譯件隨行而無署名（B1）；著作權人署名三處不一致（S7） |

### 0.2 M0 退出門檻狀態

| 門檻（計畫 §5 M0 列） | 狀態 | 說明 |
|---|---|---|
| 初始化（MIT、`package.json`、`bin`、雙平台 CI） | ✅ 結構齊備 | MIT 署名待拍板（S7）；`bin` 在 git 中為 `100644`（G1） |
| 原樣搬移 §1 清單 | ✅ 檔案到位／⚠️ 逐檔處理未完 | 3 項逐檔指示未做（S3、G9） |
| §3 改名 | ✅ | 全部改到，殘留 0 |
| 去識別化 | ✅ | 0 命中；守衛測試未加（S6） |
| ① Ubuntu + Windows CI 全綠 | ⚠️ 未驗證 | 提交未 push，GitHub 上 workflow run 數為 0；本地三格模擬全綠（§3.5），但 7–8 條跳過、連結步驟有盲區 |
| ② `npm link` 後任意 cwd `list`／`doctor` 通過 | ✅ 重現／⚠️ 空轉 | 兩指令 exit 0；`doctor` 的 PASS 不具區分力（S4） |
| §7.1 首筆提交與 README 註明來源提交 | ❌ 未做 | 提交說明 body 為空（S5） |

### 0.3 實作者聲明核對

| # | 聲明 | 判定 | 驗證方法 |
|---|---|---|---|
| 1 | 自遠端 `0bacfee`（含 MIT `LICENSE`）切出 `main` 為基底 | ✅ | `git remote -v`、`git log`：父提交即 `0bacfee`；遠端為 Public |
| 2 | 原樣搬移 `installer/`→`src/`、`harness.mjs`→`cli.mjs`+`bin`、三插件、技能、4 個子 agent、18 份測試；抽出 `agent-def.mjs`；不搬清單全數排除 | ✅ 檔案到位／⚠️ 兩處偏離 | 74 對逐檔比對；tarball 目錄構成；不搬項全樹 grep 為 0。偏離：兩份插件 README 與來源逐位元組相同（計畫要求改寫）；一條測試被改寫未申報 |
| 3 | 改名與去識別化，掃描 0 命中 | ✅ | 對提交樹以 `git grep -i` 重掃，結果相同 |
| 4 | 零依賴 `package.json`、`bin`、cwd 解耦、雙平台 CI、`.gitattributes`、MIT `LICENSE` 保留 | ✅ 結構／⚠️ 署名 | 讀檔；非相對匯入僅 `node:` 內建與 `fs`／`os`／`path`／`url`；CI 各步驟照原文本地重跑。`LICENSE` 為建倉時自動生成，D4 未拍板（S7） |
| 5 | `tests 135 / pass 135`、回歸 `PASS=79`、9 條連結、`pack` 60 檔 170.8 kB、`npm link` 後跨 cwd 兩指令 exit 0 | ✅ 數字重現／⚠️ 證據力 | 三格重跑數字一致；170.8 kB 只在混合換行的工作樹出現，LF 克隆為 169.6 kB；`doctor` 為空轉 PASS |
| 6 | 本地提交 `d083722`（81 檔，+13,239），未 push | ✅ | `git diff --shortstat`；`rev-list origin/main..HEAD` = 1 |

### 0.4 新發現

| ID | 等級 | 摘要 | 位置 |
|---|---|---|---|
| B1 | 阻擋 | 上游 MIT 技能基線的中文翻譯隨行，無署名 | `subagents/standards-reviewer.md:24-39`、`subagents/spec-reviewer.md:21-30` |
| S1 | 應修 | CI 三格恆跳過 7 條跨側 Python 測試；本機跑的是家目錄安裝態而非隨包檔 | `tests/entrypoints.test.mjs:62-66` |
| S2 | 應修 | 連結檢查不掃 `plugins/`、`skills/`；3 條斷鏈隨包 | `.github/workflows/ci.yml:41` |
| S3 | 應修 | 兩份插件 README 未改寫；隨包文件 11 行仍指向未遷移檔 | `plugins/*/README.md`、`subagents/README.md` |
| S4 | 應修 | 舊鎖檔→新鎖檔無偵測與指引；技能改名留下重複連結；`doctor` 空轉 PASS | `src/core/doctor.mjs:18-27` |
| S5 | 應修 | 提交說明與 README 皆無來源提交定點 | `d083722` body、`README.md:5` |
| S6 | 應修 | 去識別化關鍵字守衛測試未加 | `ci.yml`、`tests/` |
| S7 | 應修 | 著作權／作者署名三處不一致，D4 未記錄拍板 | `LICENSE:3`、`plugins/*/.zcode-plugin/plugin.json:6`、`skills/cross-review/SKILL.md:6` |

建議 G1–G10、觀察 O1–O10 見 §5。

---

## 1. 阻擋

### B1【授權邊界】上游 MIT 技能的翻譯件隨行，但沒有署名

- **位置**：`subagents/standards-reviewer.md:24-39`（12 條壞味道基線與兩條約束）；`subagents/spec-reviewer.md:21-30`（三個問題與「400 字」上限）。
- **證據**：來源倉 vendored 的上游 `skills/code-review/SKILL.md`（`mattpocock/skills`，MIT，其 `docs/upstream/mattpocock-skills/LICENSE` 載 © 2026 Matt Pocock）第 38–56 行是同一組 12 條壞味道 —— Mysterious Name 到 Refused Bequest，順序相同，同為「是什麼 → 怎麼修」。逐條對照兩例：上游第 45 行 “if no honest name comes, the design's murky” 對應定義第 26 行「想不出诚实的名字，说明设计本身含糊」；上游第 54 行 “long `a.b().c().d()` navigation … hide the walk behind one method on the first object” 對應第 35 行。上游第 40–41 行的兩條約束對應第 39 行；上游第 66、72 行的兩段子 agent 簡報對應兩個定義的「怎麼報」與「三個問題」。四個子 agent 定義在來源倉首次出現的提交，正是引入 vendored 上游技能的同一筆。
- **為何是問題**：MIT 要求「實質部分」的副本隨附著作權與許可聲明。來源倉以 `docs/upstream/mattpocock-skills/` 履行義務；本提交依計畫 §2.1 不搬該目錄，並在 `subagents/README.md` 刪去了指向它的兩行，全樹對上游作者名 0 命中。計畫 §2.2「全倉 100% 原創、無需 NOTICE」的前提，對這一檔不成立。本倉為 Public，push 即屬散布。
- **情境**：任何人 clone 或 `npm install siltloop`，即取得該翻譯件而無上游聲明。
- **修復方向**（不必照做）：在兩個定義檔加一行來源註記；倉根新增 `THIRD-PARTY-NOTICES.md`（或保留精簡版上游 LICENSE）附 MIT 全文；提交未 push，可直接 amend；回頭修正計畫 §2.2 的表述。`subagents/researcher.md:24` 與上游 `research` 技能第 10 行只共享四個名詞的列舉，屬方法層重疊，是否一併署名由 Owner 定。

---

## 2. 應修

### S1【測試真實性】CI 上的綠燈有 7 條跨側測試從不參與

- **位置**：`tests/entrypoints.test.mjs:62-66`：`PY_SCRIPT` 只到家目錄找**已安裝**的 doc-protocol，找不到就讓第 85、106、156、485、565、678、757 行的 7 條測試整條跳過。
- **證據**：同一檔在空家目錄下 `tests 28 / pass 21 / skipped 7`，在真實家目錄下 `28 / 28 / 0`；WSL Ubuntu 整套 `skipped 8`（7 條 + 1 條 PowerShell）。本機解析到的路徑是家目錄安裝態，不是倉內的 `skills/doc-protocol/assets/check-doc-budget.py`。變異：把隨包 Python 弄成語法錯誤後 `node --test` 仍 `135 / 135`，只有 `plugins/project-guardrails/test/entrypoints.test.sh` 變紅（`PASS=43 FAIL=36`），而該腳本只在 CI 的 Ubuntu 格執行（`ci.yml:38`）。
- **情境**：隨包的 `check-doc-budget.py` 在本遷移中被改過 3 行；往後任何人改壞它，Windows 兩格 CI 仍綠，JS↔Python 對齊測試在任一格都不會跑。
- **修復方向**：`PY_SCRIPT` 改指倉內檔（`entrypoints.test.sh:190` 已是這麼做），家目錄安裝態改為環境變數選擇性覆蓋。

### S2【CI】連結檢查有盲區，3 條斷鏈隨包發佈

- **位置**：`ci.yml:41` 以預設集執行，而 `scripts/check-md-links.mjs:40` 的預設集只有根目錄 `*.md`、`.agents/`、`docs/`、`subagents/`。
- **證據**：照 CI 跑 → 「9 個全部可達（7 個文件）」exit 0；顯式帶入 `plugins skills` → 「相對鏈接 10 個，斷 3 個」exit 1。斷鏈為 `plugins/skill-forge/README.md:33`、`:172` 與 `plugins/project-guardrails/README.md:295`，皆指向未遷移的 `../../CONTRIBUTING.md`。另以獨立掃描器全樹量得 19 條相對連結、斷 3 條，結論一致。
- **情境**：計畫 §4.3 的檢查項寫的是「文件連結零斷鏈」；現況是綠的，但有 3 條斷的。
- **修復方向**：CI 步驟帶明確目標（如 `README.md subagents plugins skills`），並修掉 3 條連結。

### S3【搬移完整性】隨包文件仍描述舊倉的安裝方式

- **位置**：`plugins/skill-forge/README.md:12-13、65-77、172、181`（`marketplace.json`、Add marketplace）；`plugins/memory-loop/README.md:53`；`scripts/healthcheck.mjs` 的殘留引用共 5 行（`plugins/memory-loop/README.md:105`、`plugins/project-guardrails/README.md:272、279`、`plugins/skill-forge/README.md:169`、`subagents/README.md:154`）。
- **證據**：計畫 §1.2 對這兩份 README 的處理欄寫的是「改寫為通用開源安裝說明（`npx siltloop`）」，實測兩檔與來源逐位元組相同。`plugins/memory-loop/README.md:53` 連到根 README 並稱「倉庫根本身是市場源」，而根 `README.md` 已改為 `npm link` 與 `siltloop install` —— 兩份文件互相矛盾。這些 README 都在 tarball 內。
- **情境**：開源使用者照插件 README 操作，在本倉找不到 `marketplace.json`。
- **修復方向**：依計畫改寫兩份 README；`subagents/README.md` 的「補多 harness 安裝說明」若延到 M2，請在提交說明或計畫記下。

### S4【改名連動】舊鎖檔交接到新鎖檔沒有路徑，`doctor` 的 PASS 是空轉

- **位置**：`src/core/doctor.mjs:18-27`（新鎖檔不存在即回 `ok: true`）；`src/core/planner.mjs:128-130`（目標已存在且未登記 → exit 3）。
- **證據**（沙箱，隔離家目錄，舊 harness 取自來源倉的臨時克隆）：
  1. 舊 harness `install` → 裝入 2 個組件，舊鎖檔登記 2 條。
  2. siltloop 對同一個家目錄：`doctor` → WARN「尚未建立鎖檔」但 **PASS**、exit 0；`diff` → 兩者皆 `not-installed`；`install --dry-run` → **exit 3**，提示只有「請確認或加 --force」。
  3. 照提示 `install --force` → exit 0，但 `skills/` 下同時存在 `cross-review` 與改名前的舊技能連結，**同一份技能以兩個名字並存**。
  4. `siltloop uninstall` → 帶不走舊連結。
  5. 舊 harness `doctor` → **FAIL（2 硬失敗）**，舊鎖檔已與磁碟不符。
  本機真實狀態相同：舊鎖檔登記 `memory-loop`（copy）與舊名技能（junction）兩條，新鎖檔不存在，`siltloop diff` 報兩者 `not-installed`。
- **情境**：每一位舊 harness 的使用者（目前即 Owner）第一次改用 siltloop 都會撞到第 2 步；門檻②的「`doctor` 通過」在這種狀態下照樣成立，不具區分力。
- **修復方向**：`doctor`／`diff`／`install` 偵測舊鎖檔（使用者級與專案級）並給出遷移提示；README 補一節「從舊 harness 遷移」（先以舊腳本 `uninstall`、手動移除舊技能連結、再 `siltloop install`）。計畫 §7.1 允許落到 M1，但在此之前不應把門檻②的 PASS 當成安裝態健康的證據。

### S5【來源】提交說明與 README 都沒有來源提交定點

- **位置**：`d083722` 的說明 body 為空（量得 1 byte）；`README.md:5` 只寫「Migrated from `zcode-plugin`」。
- **證據**：計畫 §7.1 要求「在首筆 commit message 與 README 註明自 `zcode-plugin@<commit>` 遷移」。實際比對用的來源定點是 `zcode-plugin@d587a18`。
- **修復方向**：提交未 push，amend 補上；README 同步。這也是 B1 所需署名的出處依據。

### S6【守衛】計畫指定的去識別化守衛測試未加

- **位置**：`ci.yml:29-43`、`tests/`（17 份 `*.test.mjs` 無一做關鍵字掃描）。
- **證據**：計畫 §7.1「M0 收尾前在 siltloop CI 加一次關鍵字掃描守衛測試，確保全倉 0 命中」。現況掃描是 0 命中，但沒有任何機制維持 —— 全樹對這些關鍵詞 0 命中，也就不存在以它們為輸入的守衛測試。
- **修復方向**：新增一份測試，對追蹤檔跑計畫 §7.1 所列關鍵詞；日後提交進本倉的報告與文件都要過這一關（本報告即按此自掃）。

### S7【署名】著作權人與作者三處不一致，D4 沒有拍板紀錄

- **位置**：`LICENSE:3`、`plugins/{memory-loop,skill-forge,project-guardrails}/.zcode-plugin/plugin.json:6` 的 `author.name`、`skills/cross-review/SKILL.md:6` 的 `metadata.author`（寫 `siltloop contributors`）。
- **證據**：三處是三個不同的署名。`LICENSE` 由建倉時的 GitHub 界面自動生成，用的是帳號設定檔姓名，既非計畫 §7.2 D4 的選項 A（siltloop contributors）也非選項 B；插件清單沿用來源倉 LICENSE 的著作權人名。另：首筆提交 `0bacfee`（已在遠端）的作者欄為設定檔姓名加一組個人 email，值不抄錄，見 `git log --format=%an\ %ae 0bacfee`。
- **情境**：對外發佈的 LICENSE 與套件內的作者欄互相矛盾；日後要改就得同步改發過的版本。
- **修復方向**：Owner 就 D4 拍板並記錄；LICENSE、插件清單、技能 frontmatter 統一；評估是否在提交數還少時重寫首筆提交的作者欄（需 force push，由 Owner 決定）。

---

## 3. 逐項檢查

### 3.1 搬移完整性

**映射**：計畫 §1 可搬 74 檔（§1.1 扣除 `ir.mjs`、§1.3 扣除私倉實例檔）全部存在於目標路徑。50 檔與來源逐位元組相同；24 檔有差異：

| 檔 | +／− | 性質 |
|---|---|---|
| `src/core/doctor.mjs` | 9／9 | 表頭路徑；8 處 `node scripts/harness.mjs` → `siltloop` |
| `src/core/lockfile.mjs` | 3／3 | 兩個 scope 的預設鎖檔名；表頭 |
| `src/adapters/antigravity.mjs` | 8／8 | 表頭；降級技能註記；shim 路徑；`knownComponents`；技能名與目標路徑 |
| `scripts/harness.mjs` → `src/cli.mjs` | 12／9 | 匯入路徑；`REPO_ROOT` 加 `realpathSync`；抽出並導出 `main()` |
| `skills/cross-review/SKILL.md` | 5／4 | `name`、`description`、`author`、標題；一條 Owner decision 改泛用 |
| `skills/cross-review/references/review-task-template.md` | 1／1 | 技能名 |
| `skills/doc-protocol/SKILL.md` | 19／23 | §9.2 私倉實例 → `my-app` 模板；相關引用移除 |
| `skills/doc-protocol/assets/check-doc-budget.py` | 3／3 | 註解與用法示例 |
| `skills/doc-protocol/references/evidence.md` | 2／2 | 引用移除 |
| `plugins/project-guardrails/{README.md, hooks/lib/entrypoints.mjs, hooks/lib/guard.mjs, test/entrypoints.test.sh}` | 1／1、2／2、1／1、1／1 | 計畫指定的去識別化處數 |
| `plugins/skill-forge/hooks/lib/project.mjs` | 2／2 | 家目錄示例改泛用名 |
| `subagents/AGENTS.md` | 2／1 | 技能名；去掉來源倉名 |
| `subagents/README.md` | 5／5 | 技能名與連結；上游段落改寫；「依據」兩行刪除 |
| `tests/entrypoints.test.mjs`、`tests/io-telemetry.test.mjs` | 1／1、1／1 | 註解與夾具路徑去識別化 |
| `tests/esm-suffix.test.mjs` | 2／3 | 剔除未遷移插件的專用檢查（計畫內） |
| `tests/installer-{adapters,core,e2e}.test.mjs` | 5／5、5／5、13／13 | 匯入路徑、夾具名、鎖檔名；e2e 的 CLI 入口改指 `bin/siltloop.mjs` |
| `tests/subagents.test.mjs` | 1／1 | 匯入改指 `src/core/agent-def.mjs` |
| `tests/memory-p0p1.test.mjs` | 4／11 | **非計畫**：見 G10 |

差異均為文案、路徑或計畫內處理，沒有發現邏輯被刪改。`src/core/agent-def.mjs` 與來源 `scripts/healthcheck.mjs:349-388` 的三個函式邏輯一致（少了兩行說明用意的註解）。

**不搬清單**：12 個 vendored 技能、`plugins/impeccable/`、`marketplace.json`、`scripts/{audit-plugins,healthcheck,accept-plugin-update}.mjs`、`docs/upstream/`、私倉實例檔、3 份市場專用測試 —— 全樹 grep 皆不存在。`skills/` 只有 `cross-review` 與 `doc-protocol`。

**未做的逐檔指示**：兩份插件 README 的改寫（S3）；`subagents/README.md` 的多 harness 說明（S3）；`tests/support/plugin-file.mjs` 的「配合新倉目錄微調」（G9）。

### 3.2 去識別化

對提交 `d083722` 的整棵樹掃描（大小寫不拘）：

| 關鍵詞族 | 命中 |
|---|---:|
| 計畫 §7.1 所列的工作室名、私倉專案名、私倉類名 | 0 |
| 作者名（整詞） | 0 |
| 本機使用者目錄絕對路徑 | 0（僅泛用示例 `C:\Users\alice`） |
| 改名前的鎖檔名 | 0 |
| 來源倉 LICENSE 的著作權人名 | 3（三份 `plugin.json:6`） |
| 私有技能名指針 | 1（`subagents/README.md:104`） |
| 私倉交接段號指針 | 2（`plugins/project-guardrails/hooks/lib/entrypoints.mjs:199`、`tests/support/plugin-file.mjs:4`） |

- 密鑰掃描：關鍵詞 15 處皆為散文裡的 token 一詞與測試夾具（含 AWS 文檔示例鍵），型樣掃描無私鑰、無真實令牌。這只是關鍵詞與型樣掃描，不是完整安全審計。
- Git 元資料：`d083722` 作者為 Owner 的 git 身份，內容面乾淨；`0bacfee` 見 S7。

### 3.3 改名

| 計畫 §3 項目 | 結果 | 證據 |
|---|---|---|
| 套件名／bin | ✅ | `package.json` `name: siltloop`、`bin.siltloop → ./bin/siltloop.mjs` |
| 審查技能 → `cross-review` | ✅ | 目錄、frontmatter `name`、`subagents/AGENTS.md`、`subagents/README.md` 連結、adapter `knownComponents`、測試夾具全部同步 |
| 使用者級鎖檔 | ✅ | `src/core/lockfile.mjs:12` |
| 專案級鎖檔 | ✅ | `src/core/lockfile.mjs:11`；`.gitignore:11` 同步 |
| 三插件、doc-protocol、4 個子 agent 維持原名 | ✅ | — |

兩個缺口：預設鎖檔名沒有測試守護（G6）；舊名→新名的交接受阻（S4）。

### 3.4 package／bin／CI

**package.json**：`type: module`、`engines.node >=22.0.0`、`license: MIT`、零 `dependencies`；`files` 為 `bin/`、`src/`、`plugins/`、`skills/`、`subagents/`、`README.md`、`LICENSE`；`scripts.test` 與 `check:links` 指向存在的檔案。非相對匯入只有 `node:` 內建與 `fs`／`os`／`path`／`url`。

**bin**：`bin/siltloop.mjs` 共 4 行，shebang 齊全，經相對路徑匯入 `src/cli.mjs`。git 模式 `100644`、tarball 內 `0644`；npm 安裝後自動補成 `-rwxr-xr-x`（G1）。

**tarball**（真實 `npm pack`，LF 克隆）：`siltloop-0.1.0.tgz`，60 項，169,619 bytes，解壓 460,445 bytes。構成：`LICENSE` 1、`README.md` 1、`package.json` 1、`bin/` 1、`src/` 11、`plugins/` 33、`skills/` 6、`subagents/` 6；含 3 份 `.zcode-plugin/plugin.json`；不含 `tests/`、`.github/`、`.gitignore`。在實作者的工作樹上量得 170.8 kB（見 G8）。

**安裝態**：裝進一次性 prefix 後，從無關目錄執行 `siltloop list` exit 0；`install --dry-run --home <隔離目錄>` 規劃 2 個組件、exit 0 —— 執行期讀取的清單與 shim 都在包內。

**CI（`ci.yml`）**：

| 步驟 | 本地模擬結果 | 有效性 |
|---|---|---|
| 語法檢查（49 檔） | 三格皆 exit 0 | 放入語法錯誤檔 → exit 1，守得住 |
| `node --test` | 見 §3.5 | 7–8 條跳過（S1） |
| `entrypoints.test.sh`（僅 Linux） | Windows Git Bash 與 WSL 皆 `PASS=79 FAIL=0` | 變異下會紅 |
| `check-md-links` | 9 條可達 | 盲區（S2） |
| `npm pack --dry-run` | 60 檔 | 只印不驗（G2） |

矩陣與計畫 §4.3 一致。GitHub 對 `shell: bash` 的實際呼叫帶 `-eo pipefail`，已照此執行語法步驟。**CI 本身從未在 GitHub 上跑過**：提交未 push，Actions API 回 `total_count: 0`。

### 3.5 測試真實性

**重跑**（倉外臨時克隆，82 檔全為 `i/lf w/lf`；`PLUGIN_TELEMETRY=off CI=1`）：

| 環境 | `node --test` | 回歸腳本 | 連結 | pack |
|---|---|---|---|---|
| Windows，Node 24.15.0 | tests 135 / pass 135 / fail 0 / skipped 0，2.9 s | PASS=79 FAIL=0，10 s | 9 可達 | 60 檔，169.6 kB |
| Windows，Node 22.24.0 | 135 / 135 / 0 / 0，3.2 s | PASS=79 FAIL=0 | 9 可達 | 60 檔，169.6 kB |
| WSL Ubuntu 24.04.4，Node 22.24.0 | 135 / 127 / 0 / **8**，0.6 s | PASS=79 FAIL=0，3 s | 9 可達 | 60 檔，169.6 kB |

三格執行後以時間戳記比對真實家目錄：`.agents/` 無異動；`.gemini/config/` 與 `.zcode/hooks/` 各有一處更新，經核對皆為宿主自身寫入 —— Antigravity 的外掛同步狀態檔（檔內 `syncTime` 即寫入時刻），以及本會話已裝插件的 PreToolUse 鉤子遙測（記錄無一指向臨時克隆），與測試無關。

**跳過**：8 條 = S1 的 7 條 + 1 條「非 Windows 跳過 PowerShell 5.1 實跑」（`tests/memory-p0p1.test.mjs:382`，按平台跳過，合理）。

**變異**（臨時克隆內，事後還原）：

| 變異 | `node --test` | 回歸腳本 | 結論 |
|---|---|---|---|
| 預設鎖檔名改回舊名 | 135 / 135 綠 | 79 / 0 綠 | §3 改名零守護（G6） |
| 隨包 Python 語法錯誤 | 135 / 135 綠 | FAIL=36 | 只有 Ubuntu 腿守護（S1） |
| 新增語法錯誤檔 | — | — | CI 語法步驟 exit 1 |

**門檻②**：經實作者留下的全局連結，於無關目錄執行 `siltloop list` exit 0、`siltloop doctor --harness antigravity` exit 0，輸出與實作者報告一致；`doctor` 的 PASS 屬空轉（S4）。

### 3.6 授權邊界

| 檢查 | 結果 |
|---|---|
| 第三方 vendor 樹、Apache-2.0 套件 | 不存在 ✓ |
| 零 runtime 依賴 | ✓ |
| 全倉原創、無需 NOTICE（計畫 §2.2） | ✗ `subagents/standards-reviewer.md` 是上游 MIT 內容的翻譯（B1） |
| `LICENSE` 為標準 MIT 文本 | ✓ |
| 著作權人署名 | 三處不一致，D4 未拍板（S7） |

---

## 4. 連動與回歸檢查

### 連動檢查

- **觸發鏈**
  - CLI：`bin/siltloop.mjs` → `src/cli.mjs`（`main` → `runCli`）→ `src/adapters/index.mjs` → `antigravity.plan` → `src/core/planner.mjs`；鎖檔預設在 `src/core/lockfile.mjs:11-12`；`doctor` 的修復建議文案已全改為 `siltloop …`。源碼 bin、全局連結、tarball 安裝態三種入口行為一致，無斷鏈。
  - 鉤子：三插件 `hooks/hooks.json` → 腳本 → `lib/` 與來源逐位元組相同；`tests/hook-fail-open.test.mjs` 與 `tests/esm-suffix.test.mjs` 逐入口實跑，三格皆過。真機宿主層未驗證。
  - CI：`push: main` 與 `pull_request` 觸發 3 格；語法步驟有效；連結步驟盲區（S2）；pack 步驟無斷言（G2）。
  - 技能／子 agent 路由：`subagents/AGENTS.md` 的主審技能已改 `cross-review`，連結目標存在；`--only`／`--exclude` 走既有的未知組件校驗。`subagents/README.md:44` 稱 `research` 技能可從本倉安裝，本倉並無（G4）。
  - 跨文件：`plugins/memory-loop/README.md:53` 與根 `README.md` 對「怎麼安裝」說法相反（S3）。
  - 舊→新交接：斷鏈（S4）。
- **共享狀態**

| 共享狀態 | 生產者 → 消費者 | 判定 |
|---|---|---|
| `.agents/.siltloop-lock.json`（user／project） | `planner.mjs` 原子寫入 → `doctor`、`diff`、`uninstall`、`.gitignore:11` | 同步；schema v1 不變；與舊鎖檔不相容且無遷移路徑（S4） |
| Antigravity 配置根下的 `plugins/memory-loop`、`skills/cross-review` | adapter `plan` → 宿主 | 暫存原子切換與未登記檔保留行為與來源相同，e2e 覆蓋 |
| 三份 `.zcode-plugin/plugin.json` | 隨包 → `src/adapters/antigravity.mjs:45`、`plugins/skill-forge/scripts/skill-budget.mjs` | 在 tarball 內 ✓ |
| `package.json#files` ↔ 執行期讀取 | — | 一致（60 項） |

- **驗證層級**

| 層級 | 實作者 | 本輪 |
|---|---|---|
| 單元（`node --test`） | Windows，混合換行的工作樹 | Windows Node 24／22、WSL Ubuntu Node 22，LF 克隆 |
| 直調 CLI | `list`、`doctor` | 六個子命令，三種入口 |
| 體檢／靜態 | 連結、`pack --dry-run` | 語法步驟（變異驗證）、全樹連結掃描、真實 pack |
| 安裝態／產物 | 未做 | tarball → 一次性 prefix → 無關目錄實跑 |
| GitHub CI | 未做 | **未驗證**（本地三格是模擬，非 runner 實跑） |
| 真機宿主（Antigravity 新會話） | 未做 | **未驗證**（M2 範圍） |

### 回歸與範圍

- 對基底：81 檔全為新增，無刪改；`LICENSE` 未被本提交觸及。
- 對來源的行為變更共 4 項：預設鎖檔名；技能目錄與連結名；`REPO_ROOT` 加 `realpathSync`；`main()` 導出。其餘差異為文案。
- 範圍外新增：`src/core/agent-def.mjs`（O5）。

---

## 5. 建議與觀察

### 建議

| ID | 建議 | 位置／證據 |
|---|---|---|
| G1 | `bin` 在 git 補上可執行位（`git update-index --chmod=+x`） | `bin/siltloop.mjs` 為 `100644`；npm 安裝會自行修正，但 POSIX 上直接執行與其他套件管理器不保證 |
| G2 | `npm pack --dry-run` 步驟加斷言（項數、含 bin、不含 tests） | `ci.yml:43` 目前只印清單 |
| G3 | 泛用技能裡的工作室專屬 Owner decisions 改為泛用或移到專案 `AGENTS.md`；紅線「never … commit」與「報告留存提交」的實際做法對齊 | `skills/cross-review/SKILL.md:56-58`、`:15` |
| G4 | 去掉私有技能名指針；修正「`research` 可從本倉安裝」 | `subagents/README.md:104`、`:44` |
| G5 | 清掉陳舊註解：6 個 `src/` 檔頭仍寫 `installer/…`；兩處「HANDOFF 第 N 段」；`tests/memory-p0p1.test.mjs:5` 標頭仍提 healthcheck | `src/{adapters/index,shims/antigravity-hook,core/fs-ops,core/config-merge,core/planner,core/hash}.mjs:1` |
| G6 | 為 `defaultLockPath` 兩個 scope 與「cwd 無關」契約補測試（後者計畫排在 M1） | 變異全綠；`tests/installer-e2e.test.mjs` 無跨 cwd 用例 |
| G7 | 宿主未安裝時 `install` 仍照樣規劃；至少在 README 寫明前置條件 | 空家目錄下 `list` 報 `installed=false`，`install --dry-run` 仍 exit 0（來源既有） |
| G8 | 把本機工作樹還原成 LF 再做本機驗證 | 51 檔為 `w/crlf`；雜湊與包體積隨位元組而變（170.8 對 169.6 kB） |
| G9 | `tests/support/plugin-file.mjs` 的 `ACCEPT_INSTALLED` 分支讀取不存在的 `marketplace.json`，帶該變數執行即拋錯；刪成只回倉內源或加環境變數覆蓋 | `tests/support/plugin-file.mjs:25、40` |
| G10 | 改寫後的測試補回 `res.ok === true`，並在提交說明申報被改寫的測試 | `tests/memory-p0p1.test.mjs:527-534`；`auditMemory` 仍回傳 `ok`（`plugins/memory-loop/hooks/lib/memory-ops.mjs:438`） |

### 觀察

| ID | 觀察 |
|---|---|
| O1 | CI 從未在 GitHub 實跑；本地三格模擬全綠。push 後需確認首輪 run。 |
| O2 | 實作者留下的全局 `npm link` 仍在（`siltloop@0.1.0` → 本倉），全域指令 `siltloop` 目前可用。 |
| O3 | `.mimosa/` 未追蹤且未忽略；`.codegraph/` 已由審查者加入 `.gitignore`。 |
| O4 | `plugins/memory-loop/hooks/lib/io.mjs` 與 `plugins/project-guardrails/hooks/lib/io.mjs` 是同一個 blob（計畫已允許日後合併）。 |
| O5 | `src/core/agent-def.mjs` 計畫未列；M0 僅測試在用，卻隨包發佈。 |
| O6 | `package-lock.json` 被忽略；零依賴下無妨。 |
| O7 | 計畫 §4.1 的 `README.zh-CN.md`、`AGENTS.md`、`docs/spec/`、`docs/adapters/` 尚未建立（非 M0 必交）。 |
| O8 | `.gitignore` 帶著消費者專案才需要的條目（`.agents/memory/*`、`.hook-state/`、`.workbuddy/`）；自舉倉的既有習慣。 |
| O9 | 計畫文件自身：標題寫「59 檔」，表格實為 57 列；逐檔行數較實測多 1（計數口徑）。 |
| O10 | `tests/io-telemetry.test.mjs:17` 的夾具字串含來源倉的本機磁碟路徑（無帳號名），無妨。 |

---

## 6. 併入結論與建議順序

**退回**：阻擋 1、應修 7、建議 10、觀察 10。核心搬移忠實、去識別化對計畫關鍵詞成立、三格 CI 本地模擬全綠；退回的原因是上游 MIT 內容無署名隨行，加上多項 M0 計畫承諾未落地。

建議順序（提交未 push，前四步可併進同一次 amend）：

1. **B1**：補上游署名與 NOTICE。
2. **S7**：Owner 就 D4 拍板，統一三處署名。
3. **S5、S6**：補來源定點；加去識別化守衛測試。
4. **S2、G1、G2**：修 3 條斷鏈、連結檢查帶明確目標、bin 補可執行位、pack 步驟加斷言。
5. **S1、G6、G10**：跨側測試改指倉內 Python；補鎖檔名測試；補回被削弱的斷言。
6. **S3、G3、G4、G5、G9**：改寫兩份插件 README，清掉殘留指針與陳舊註解。
7. **S4、G7、G8**：舊鎖檔偵測與遷移說明（可依計畫落到 M1，但先在 README 寫明）；宿主前置條件；工作樹還原 LF。
8. push 後確認首輪 CI；處理 O2、O3。
