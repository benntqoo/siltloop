# siltloop M2 提交審查（2027-01-01）

- **Project**：`siltloop`（本倉根目錄；絕對路徑含私有標識，依遷移計畫 §7.1 不抄入）
- **審查對象**：`34dcf96` feat(m2): add full Antigravity bundle, first-wave skills adapters, and extended capabilities（13 檔，+1,124／−70；父提交 `e6eb99d`）
- **對照文件**：任務檔 `tasks/zcode/270101_0030_review_siltloop_m2.md`、實作者任務單 `tasks/antigravity/261231_2353_siltloop_m2.md` 與報告 `tasks/antigravity/261231_2353_siltloop_m2_report.md`、遷移計畫 `docs/research/siltloop-migration-plan.md` §5 的 M2 列（後三者都在來源倉 `zcode-plugin`）；本倉規格 `docs/spec/adapter-skills-spec.md` §1–§3.2、調研 `docs/research/subagent-hook-support.md` §4；前次審查 `docs/review/ZCODE_REVIEW_261231_siltloop_m1.md` 與複審 `docs/review/ZCODE_REREVIEW_261231_siltloop_m1_fix.md`
- **審查方式**：
  - 讀：13 檔 diff 全文與改動處前後文；三份規格原文；被渲染進安裝態的來源檔（shim、守衛、skill-forge 與 project-guardrails 的鉤子、子代理定義）。
  - 一方文件對照：Antigravity 隨附的內建技能文件（`agy-customizations` 的 `docs/hooks.md`、`docs/plugins.md`）與內建技能 `migrate-agent-settings`，加上本機已安裝的第一方 `firebase` 插件裡的一份 `agents/*.md` —— 用來核對 M2 產物的契約（§3.5）。
  - 重跑（倉外 LF 克隆，104 個追蹤檔全為 `i/lf w/lf`）：`ci.yml` 五個步驟照 run 塊原文、以 `bash --noprofile --norc -eo pipefail` 執行 —— Windows + Node 24.15.0、Windows + Node 22.24.0（官方 zip，SHASUMS256 校驗通過）、WSL Ubuntu + Node 22.24.0（官方 tar.xz，`sha256sum -c` 通過，隔離 HOME）。時刻 2027-01-01 01:31–01:33 +0800。
  - 沙箱（來源也複製到倉外，junction 指向臨時副本）：5 家 harness 同裝 → 量產物 → 經**已安裝的** shim 餵 12 個合成載荷 → `doctor` → 全卸。
  - 真實 CLI：OpenCode 1.15.5 `debug skill --pure`、Codex 0.137.0 `debug prompt-input` 對沙箱專案實跑。
  - 變異 8 個（單獨克隆，每次做完即還原，還原後克隆乾淨）。
  - 輔助：Standards、Spec 兩軸子代理平行審查（互不可見），兩軸每一條意見都經主審重現或讀碼核對後才採計，處置見 §5.3。
- **操作紅線**：除本報告與 `.zcode/skills/prepush-ci-analogue/SKILL.md`（本輪回讀後的修訂：基線換到 M2、補記本輪的 pitfalls，獨立提交）外，未修改任何已追蹤檔案；未 push；對遠端只做唯讀查詢（`git ls-remote` 與 GitHub API）；**未對真實家目錄執行 `install`／`update`／`uninstall`**，對真實家目錄只跑唯讀的 `list` 與 `doctor`。OpenCode 與 Codex 的 `debug` 子命令各對沙箱專案跑過（OpenCode 用隔離設定目錄；Codex 隔離與真實 `CODEX_HOME` 各一次）—— 這兩個指令不改設定，但會照常寫它們自己的日誌。探針、變異與下載都放在倉外暫存目錄，收尾已刪除（先經 CLI 卸載、確認 0 個連結後才刪）；用過的 WSL 發行版已終止，回到開工前的 Stopped。任務檔明示「commit 不 push」，與審查技能紅線「never commit」相衝突，依技能「較新的 Owner 決定優先」條款照任務檔執行。審查時領先遠端 1 筆（`34dcf96`），提交本報告後 2 筆，skill 修訂提交後 3 筆（本行修訂再 1 筆）。
- **結論**：**退回**。阻擋 2、應修 3、建議 6、觀察 6。三格 CI 與三項數字和實作者報告逐項相同，共享技能層在真實 CLI 上找得到；退回的原因是 M2 的頭號閘門（Antigravity 新會話四項生效）沒有任何證據、產物又與 Antigravity 一方文件有三處對不上，而且 PreToolUse 守衛對文件所教的規則格式在 Antigravity 下靜默失效。
- **本報告狀態**：已提交留存（未 push）。已按守衛的禁用詞清單（掃描器帶正向對照）、整詞人名與磁碟機絕對路徑自掃，0 命中。

---

## 0. 總覽

### 0.1 逐項結論

| 面向 | 判定 | 一句話 |
|---|---|---|
| 三格 CI 與三項數字 | ✅ 成立 | 165 / 165 / 0 失敗（WSL 164 過、1 筆既有的 PowerShell 略過）；連結 28 條可達（29 檔）；tarball 67 檔 190,127 bytes |
| Antigravity 三個插件 | ✅ 結構／❌ 行為 | 佈局與 `hooks.json` 形狀符合一方文件；PreToolUse 對文件格式的規則不攔（B1），skill-forge 的注入指向 `.zcode/skills`（S1） |
| Antigravity 四個子代理 | ⚠️ 如實但不完整 | 插件包與前言工具名如實，映射與一方遷移指引一致；缺 `mainAgent: false` 與 `manage_task`，本文仍寫 `Skill`／`Bash`（S3）；派發未驗證（B2） |
| 首批技能層 adapter（4 家） | ✅ | 5 家 × 8 欄與規格 §2.2 逐格相符；共享層單份 junction，OpenCode 與 Codex 的真實 CLI 都列出兩個技能；workbuddy 實體副本 |
| `gemini-cli` 偵測 | ❌ 兩個假陽性 | 只裝 Antigravity 或 Gemini 桌面版的機器會顯示 `installed=true`、`host=running`（S2） |
| 多 harness 參數修復 | ✅ 可用／⚠️ 半邊沒有測試 | `doctor` 與 `uninstall` 都修了；把 `doctor` 那半邊改壞，套件全綠（G1） |
| D-SK1 落點對齊 | ❌ 半套 | 只在降級技能頂部加一段註記；正文與鉤子注入仍是 `.zcode/skills`（S1） |
| M2 退出閘門：Antigravity 新會話 | ❌ 無證據 | 實作者報告一字未提；主審不在 Antigravity 裡，無法代跑（B2） |

### 0.2 M2 退出閘門狀態

| 閘門 | 出處 | 狀態 | 說明 |
|---|---|---|---|
| 新會話 `SessionStart` 注入 | 計畫 §5、規格 §3.2 | ❌ 無證據 | 真實宿主未驗。沙箱直調已安裝的 shim：`session-rules`、`session-skill-rules` 能輸出 `injectSteps`；`session-entrypoints` 在沒有帳本載體的沙箱回 `{}`（預期行為，未另造載體驗正向）。skill-forge 那條每次啟動都觸發，並聲稱「上下文已被压缩」（B2） |
| 新會話 `PreToolUse` 攔截 | 同 | ❌ 文件格式失效 | 以 `tool: "Bash"` 寫的規則，在 Antigravity 形態的載荷下回 `{}`；只有 `*` 與宿主工具名的規則會攔（B1） |
| 新會話 `Stop` 提示 | 同 | ❌ 無證據／輸入存疑 | 一方文件列的 Stop 輸入沒有 `lastAssistantMessage`；就算觸發，指向的落點是 `.zcode/skills`（B2、S1） |
| 插件 `agents/*.md` 派發 | 同 | ❌ 無證據 | 產物與一方指引三處不符（B2、S3） |
| 同裝 antigravity＋codex＋opencode：單份技能目錄、兩個 CLI 找得到、workbuddy 以 `copy` 獨立落盤 | 規格 §3.2 | ✅ | 沙箱 17 筆登記、共享目標 4 家引用；OpenCode 與 Codex 都列出 `cross-review`、`doc-protocol`；`.workbuddy/skills` 是實體副本（§3.1、§3.3） |
| `npm test`、連結、tarball 全綠 | 規格 §3.2 | ✅ | 三格重現（§3.6） |

### 0.3 實作者聲明核對

| # | 聲明 | 判定 | 驗證方法 |
|---|---|---|---|
| 1 | 三個插件（`kind: "plugin"`）：`memory-loop`、`project-guardrails`（扁平 `SessionStart` 兩條＋分組 `PreToolUse`）、`skill-forge`（扁平 `SessionStart`＋`Stop`） | ✅ | 沙箱安裝後讀三份 `hooks.json`；形狀與一方 `docs/hooks.md` 的 File Format、Supported Event Types 兩節一致 |
| 2 | 隨附 `shims/antigravity-hook.mjs` 與降級技能，無 `$ARGUMENTS` 殘留、`skill-audit` 零 `installed_plugins.json` | ✅ | 三個插件各帶一份 6,764 bytes 的 shim；`$ARGUMENTS` 與 `installed_plugins.json` 的零殘留由 adapter 單元測試斷言（三格綠），`skill-audit` 另經主審 `grep` 渲染檔：`installed_plugins` 0 處 |
| 3 | `skill-forge` 的降級技能「標明 D-SK1 主／輔落點」 | ⚠️ 只做到頂部 | 註記在渲染檔（99 行）第 8 行；第 25、28、32、43 行仍是 `.zcode/skills`，第 71 行是 `.zcode/commands`（S1） |
| 4 | 四個子代理各打包成 `siltloop-agent-<name>`，含 `plugin.json`＋`agents/<name>.md`，宣告 `subagent: true`，ZCode 工具名轉成 Antigravity 工具名 | ⚠️ 如實／不完整 | 四個插件包各 2 檔；前言工具名與一方遷移指引的映射相同（`Read→read_file`、`Edit→edit_file`、`Write→write_file`、`Bash→run_command`、`WebSearch`／`WebFetch→search_web`）。缺 `mainAgent: false`、`manage_task`，本文未轉（S3） |
| 5 | shim `PreToolUse` 補齊 snake_case 別名 | ✅／⚠️ 鑑別力 | 單元測試斷言 `command`、`file_path` 兩個別名；拿掉 `command` 別名時單元測試轉紅、M2 E2E 仍綠（MU1）。`content`、`new_string`、`old_string` 三個別名沒有斷言 |
| 6 | shim `Stop`：`continuationActive` → `stop_hook_active` | ✅ | 沙箱直調：帶 `continuationActive: true` 回 `{}`；拿掉映射後單元與 E2E 都轉紅（MU10） |
| 7 | shim 把 `PLUGIN_DATA` 透傳給 `ZCODE_PLUGIN_DATA` | ✅ 讀碼＋直調 | 假插件讓子鉤子印出環境變數：原版讀得到 `PLUGIN_DATA` 的值，拿掉透傳讀到 `<unset>`。套件裡沒有斷言依賴它 |
| 8 | `checkContract` 擴充：`SessionStart`、`PreToolUse`、`Stop` 與子代理插件 | ✅ 讀碼／❌ 無測試 | 讀 `src/adapters/antigravity.mjs:604-650`；把子代理契約檢查整段關掉，adapter 與 E2E 全綠（MU4） |
| 9 | `capabilities` 表：五家的 `hookConfigLocation`／`hookTrustGate`／`subagentFormat`／`projectSkillsDir`／`defaultSkillMode` | ✅ | 讀五個 adapter 檔；§2.2 矩陣 5 家 × 8 欄逐格相符；§4.3 三欄的值都在允許集合內 |
| 10 | 四家 adapter 註冊、`gemini-desktop` 排除 | ✅ | `ADAPTERS.keys()` 的 deepEqual 斷言；沙箱安裝輸出五家 |
| 11 | `doctor` 與 `executeUninstall` 的逗號分隔多 harness 修復 | ✅ 可用／⚠️ 半邊無測試 | 沙箱：四家 `doctor` PASS（0 硬失敗；五家的由 M2 E2E 覆蓋）、全數卸載正常，分批卸載由 M2 E2E 覆蓋；把 `doctor` 的修復改回單一比對，E2E 仍綠（MU5），`uninstall` 那半邊會轉紅（MU6） |
| 12 | README 反映 5 家 harness 與完整組件清單 | ✅ | 讀 `README.md:37-52`；`docs-install-claims` 守衛三格綠 |
| 13 | `npm test` 165 / 165 | ✅ | 三格重現（163 + 2） |
| 14 | `check:links` 28 條全部可達（29 檔） | ✅ | 三格相同 |
| 15 | `check:tarball` 67 檔 190,127 bytes | ✅ | Windows 兩格相同；WSL 190,132 bytes（62 檔 182,114 → 67 檔，多的 5 檔是 5 個 adapter 檔） |
| 16 | 本機 CLI 探針：安裝後 `.agents/skills/` 只有一份 junction（`SHARED refs=3`），workbuddy 實體 `copy` | ✅ | 主審以五家重現：共享目標 `refs=4`（多了一家 `gemini-cli`）；`.workbuddy/skills` 兩個實體目錄各 3 檔 |
| 17 | `opencode debug skill --pure` 與 `codex debug prompt-input` 找得到兩個技能 | ✅ | 真實 CLI 對沙箱專案重現（§3.3） |
| 18 | 測試全綠後 commit、未 push | ✅ | 提交存在；遠端 `main` 在 `e6eb99d`，領先 1 筆 |

未聲明的閘門不是 ✅：實作者報告對「Antigravity 新會話實測」四項一字未提（B2）。

### 0.4 新發現

| ID | 等級 | 摘要 | 位置 |
|---|---|---|---|
| B1 | 阻擋 | PreToolUse 守衛在 Antigravity 下，對以工具名為鍵的規則靜默失效；E2E 夾具改用宿主工具名所以綠 | `src/shims/antigravity-hook.mjs:26`、`plugins/project-guardrails/hooks/lib/guard.mjs:157-166`、`tests/installer-e2e.test.mjs:852` |
| B2 | 阻擋 | M2 頭號閘門（Antigravity 新會話四項）沒有證據；產物與一方文件三處對不上 | 計畫 §5、規格 §3.2；`plugins/skill-forge/hooks/stop-skill-nudge.mjs:38-43`、`src/adapters/antigravity.mjs:310-316` |
| S1 | 應修 | D-SK1 只做半套：skill-forge 的 Stop／SessionStart 注入與降級技能正文仍把沉澱落點指向 `.zcode/skills` | `plugins/skill-forge/hooks/lib/project.mjs:69-70`、`stop-skill-nudge.mjs:77,123`、`session-skill-rules.mjs:32-33`、`src/adapters/antigravity.mjs:241-247` |
| S2 | 應修 | `gemini-cli` 的 `installed` 與宿主進程兩個偵測訊號都是假陽性 | `src/adapters/gemini-cli.mjs:9-10`、`src/adapters/skills-adapter.mjs:51-52,132`、`src/core/host-detect.mjs:9` |
| S3 | 應修 | 子代理轉譯與一方指引不符：缺 `mainAgent: false` 與 `manage_task`，本文仍叫它用沒被授權的 `Skill`，`degraded` 卻回空陣列 | `src/adapters/antigravity.mjs:17-25,260-272,310-316,566-583` |

建議 G1–G6、觀察 O1–O6 見 §5。

### 0.5 本輪主審自己的失誤（皆已在輪內更正）

1. 去識別化掃描探針第一版的正向對照組失敗（`createHash` 呼叫寫錯，digest 不是字串），跟著印出的「0 命中」是假綠；修正後對照組通過，才採用第二次的 0。
2. 看到第一方 `firebase` 插件的子代理用 `view_file`、`write_to_file`、`replace_file_content`，一度懷疑 M2 寫進子代理的 `read_file`、`edit_file`、`write_file` 是不存在的工具名。查 Antigravity 內建的遷移指引後確認 M2 的名字才是對的（兩套詞彙並存），這條懷疑撤回，沒有寫成發現。
3. 兩次把 `sed` 的路徑遮蔽式寫壞，卸載輸出沒印出來；改以鏈結枚舉（0 個）與鎖檔筆數（0 條）確認卸載結果。
4. OpenCode 與 Codex 的探針第一次因隔離目錄沒先建立而失敗，建立後重跑。
5. 變異 MU11 的第一版把渲染檢查塞進 shell 字串，跳脫寫壞，腳本在跑到測試前就中止；改成在腳本內直接 import 克隆裡的 adapter 後重跑。

---

## 1. 阻擋

### B1【PreToolUse】以工具名為鍵的守衛規則，在 Antigravity 下靜默失效

- **位置**：`src/shims/antigravity-hook.mjs:26`（`out.tool_name = p.toolCall.name;`，工具名原樣透傳）、`:30-48`（只轉參數名）；`plugins/project-guardrails/hooks/lib/guard.mjs:157-166`（`toolMatches` 按名稱精確比對，大小寫不分）；`plugins/project-guardrails/commands/guardrails.md:30,42`（文件教的格式是 `tool: "Bash"`、`Bash|Write`，渲染進 Antigravity 的 `skills/guardrails/SKILL.md`）；`tests/installer-e2e.test.mjs:852`（E2E 夾具寫的是 `tool: "run_command"`）。
- **證據**（沙箱，經**已安裝**的 shim，規則檔是文件格式：`Bash` 擋 `npm install`、`Write` 擋 `.env`；完整表見 §3.2）：
  1. Antigravity 形態的載荷 `toolCall.name = "run_command"`、`args.CommandLine = "npm install lodash"` → 輸出 `{}`，放行。
  2. `toolCall.name = "write_file"`、`Path` 指向 `.env` → 輸出 `{}`，放行。
  3. 同一份規則、ZCode 形態的載荷（`tool_name: "Bash"`）→ `{"decision":"deny"}`。規則本身是活的，差的是工具名。
  4. 規則改成 `tool: "*"` 或 `tool: "run_command"` → 攔得到；改成文件也教的 `tool: "Bash|Write"` → `{}`。
  5. Antigravity 一方 `docs/hooks.md` 的 PreToolUse 載荷範例就是 `toolCall.name: "run_command"`，並寫明工具名由 step type 而來（matcher 範例 `run_command|view_file`）。ZCode 的工具名在真實載荷裡不會出現。
- **情境**：同一份 `.agents/guardrails.json` 是跨 agent 共享的（守衛來源檔的註解與 `guardrails.md` 都這樣定位）。在 ZCode 下寫好的 `deny` 規則，換到 Antigravity 全部變成死規則 —— agent 照跑 `npm install`、照寫 `.env`，沒有任何訊息；`doctor` 也是綠的。只有 `*` 規則兩邊都活。
- **測試為何是綠的**：E2E 夾具把規則寫成宿主工具名（`run_command`），繞過了文件格式；「拿掉別名 E2E 也不紅」另見 G1。
- **修復方向**（不必照做）：
  1. 在 shim 把 `toolCall.name` 轉成守衛認得的 ZCode 工具名（`run_command → Bash` 等），映射表與 `AGY_TOOL_MAP`（`src/adapters/antigravity.mjs:17-25`）共用同一份；或讓 `guard.mjs` 比對正規化後的工具名。
  2. 兩個前提要先講明：(a) 已經用宿主工具名寫的規則（例如 E2E 夾具）轉譯後還要能命中 —— 原名一併比對；(b) 檔案類工具在 PreToolUse 載荷裡的實際名稱只有實機能定（一方文件的 matcher 範例是 `view_file`，子代理工具詞彙卻是 `read_file`）—— 不認得的名字原樣透傳，不要猜。
  3. E2E 夾具改回文件格式，規則用行首錨定（例如 `^\s*npm\s+install`），這樣拿掉參數別名時 E2E 也會紅。
  4. `skills/guardrails/SKILL.md` 的規則範例同步說明兩種宿主下的工具名。

### B2【退出閘門】Antigravity 新會話四項沒有任何證據，產物又與一方文件三處對不上

- **位置**：遷移計畫 §5 的 M2 列閘門（「Antigravity 2.43.1 新會話實測 `SessionStart` 注入、`PreToolUse` 攔截、`Stop` 提示與插件 `agents/*.md` 派發皆生效」）、本倉規格 §3.2「Antigravity 實機新會話驗收全組件（既有閘門）」；實作者報告 §2（四項驗證是自動化測試、連結、tarball 與 CLI 安裝探針，沒有新會話）。
- **證據**：
  1. 這條閘門在 diff、測試與實作者報告裡都沒有著落。主審在另一個宿主裡，審查紅線也不允許對真實家目錄安裝，無法代跑 —— 真實宿主層**未驗證**。
  2. 本機真實安裝態只有 `memory-loop` 一個插件，M2 的其餘 8 個組件還沒裝進 Antigravity 的插件目錄；要驗收得先安裝。
  3. 以下三處，M2 產物與 Antigravity 隨附的一方文件對不上（§3.5 列出處）：
     - **Stop 輸入沒有 `lastAssistantMessage`。** 一方 `docs/hooks.md` 列的 Stop 輸入是 `executionNum`、`terminationReason`、`error`、`fullyIdle`、`continuationActive` 加共同欄位（`conversationId`、`workspacePaths`、`transcriptPath`、`artifactDirectoryPath`、`modelName`、`lastUserInput`、`hookEventName`、`cwd`），對話內容在 `transcriptPath`。`stop-skill-nudge.mjs:38-43` 只讀 `last_assistant_message`／`lastAssistantMessage`，短於 80 字就放行 —— 依文件，這個提示在真機上一次都不會觸發。E2E 的 `lastAssistantMessage`（`tests/installer-e2e.test.mjs:918,935`）是測試自己餵的。
     - **子代理前言少了兩樣。** 一方內建技能 `migrate-agent-settings` 寫明子代理要 `subagent: true` **和** `mainAgent: false`「才留在子代理」，`Bash` 對應 `run_command` **和** `manage_task`，沒有對應的授權要移除「並告訴使用者」。M2 只寫 `subagent: true`（`src/adapters/antigravity.mjs:315`），四個子代理都沒有 `manage_task`，`Skill` 被靜默移除而 `degraded: []`（細節見 S3）。
     - **`SessionStart` 不吃 matcher。** 一方文件的事件表寫 `SessionStart` 的 matcher「N/A (ignored)」。來源 `plugins/skill-forge/hooks/hooks.json:6` 用 matcher 限制只在壓縮後觸發，Antigravity 版沒有這道閘 —— 沙箱直調證實它在一般啟動就注入，第一句是「上下文已被压缩」，而且指向 `.zcode/skills`。
- **情境**：使用者在 Antigravity 開新專案的新會話。依現有證據，四項裡沒有一項能說「已生效」：注入可能多一句不實的話、攔截對文件格式無效、提示可能不觸發、子代理可能派不出去或派出去讀不到檔。哪一個成立，只有實機能回答。
- **修復方向**（不必照做）：
  1. 在 Antigravity 新會話逐項驗收，把輸出貼進實作者報告：`SessionStart` 注入（四個鉤子）、以文件格式的規則攔一次 `PreToolUse`、`Stop` 提示觸發一次、`invoke_subagent` 四個子代理各派一次。
  2. 驗收時各留一份**真實載荷**（`PreToolUse` 一次 `run_command`、一次寫檔；`Stop` 一次）—— 臨時在 shim 把 stdin 落到 `HARNESS_SHIM_LOG` 即可。工具名與 Stop 欄位以此為準，不要再靠合成載荷。
  3. 子代理前言補 `mainAgent: false` 與 `manage_task`，並在 `degraded[]` 寫明丟失的授權（S3）。
  4. 下一張任務單把這條閘門列進去 —— 本張任務單只寫「測試全綠 commit 不 push」。
  5. 若 Owner 決定把實機驗收延到 M3 一起做，在規格 §3.2 與計畫 §5 寫明，不要留白。

---

## 2. 應修

### S1【D-SK1】skill-forge 在 Antigravity 下的落點只改了頂部一行

- **位置**：`plugins/skill-forge/hooks/lib/project.mjs:69-70`（專案級落點寫死 `<root>/.zcode/skills`）；`plugins/skill-forge/hooks/stop-skill-nudge.mjs:77,123,128`（`.zcode/commands`、「不要寫 `~/.zcode/skills/`」）；`plugins/skill-forge/hooks/session-skill-rules.mjs:32-33`；`plugins/skill-forge/commands/skill-forge.md:20,23,27,38,66` 與 `skill-audit.md`（渲染後 `.zcode/skills`、`.zcode/commands`、`.zcode/cli` 都還在）；`src/adapters/antigravity.mjs:241-247`（只在降級技能頂部前置一段 D-SK1 註記）；`tests/installer-adapters.test.mjs:96`（斷言連那段註記都不依賴，見下）。
- **證據**（沙箱直調已安裝的 shim）：
  - `Stop`：提示文字要求寫入 `<專案>/.zcode/skills/<kebab-name>/SKILL.md`，並說「这是**本项目**的 skill 目录」；另一個選項是 `<專案>/.zcode/commands/<kebab-name>.md`。
  - `SessionStart`：注入「收尾前寫入 `<專案>/.zcode/skills/<kebab-name>/SKILL.md`」。
  - 渲染出的 `skills/skill-forge/SKILL.md`（99 行）：第 8 行是 D-SK1 註記，說主落點是 `.agents/skills`；第 25、28、32、43 行仍是 `.zcode/skills`，第 71 行是 `.zcode/commands`。對應的來源原文是 `skill-forge.md` 第 27 行「落点是**本项目**的 `.zcode/skills/`」與第 38 行「**A. skill** —— `.zcode/skills/<name>/SKILL.md`」。同一份技能裡兩種說法。
- **對照規格**：本倉規格 §3.2 第 1 點要求「`skill-forge` 相關文件……對齊 D-SK1 —— 專案沉澱技能預設落於 `<projectRoot>/.agents/skills/`」；D-SK1 的理由之一就是 `.zcode/` 常被 `.gitignore` 吃掉。
- **情境**：Antigravity 會話裡走完一段多步流程，提示要 agent 沉澱技能。agent 照做寫進 `.zcode/skills/` —— Antigravity 不讀這個目錄，技能寫了等於沒寫；之後 `skill-audit`（同樣是 `.zcode` 口徑）還會把它算進本專案的清單。
- **測試為何是綠的**：`assert.match(…, /\.agents\/skills\//)` 連那段註記都不依賴 —— 前言的 `description`（第 3 行）本來就含 `.agents/skills/`；把註記裡的兩個 `.agents/skills` 抹掉，adapter 測試仍是 6 / 6 綠（MU11）。E2E 對 Stop 只斷言 `decision === "continue"`，不看 `reason` 裡的路徑。
- **修復方向**（不必照做）：
  1. 落點改成宿主感知：比照 R7 的定位式替換，在 `antigravity.mjs` 渲染時把 `.zcode/skills` 的計算換成 `.agents/skills`（專案級與用戶級都是），或由 shim 用環境變數把目錄傳給子鉤子。
  2. 前提：ZCode 下這三個鉤子的行為不能變（`.zcode/skills` 是 ZCode 的既定落點）—— 改渲染層，不要直接改共用來源檔。
  3. `skill-forge.md`、`skill-audit.md` 的正文同步改寫，不要只靠頂部註記。
  4. 測試改成「Antigravity 渲染出的 skill-forge 檔案裡沒有 `.zcode/skills`」，並對 Stop 的 `reason` 與 SessionStart 的 `systemMessage` 斷言落點。
  5. `SessionStart` 每次啟動都注入（B2 第三點）：在 `degraded[]` 記一筆，或讓鉤子自行節流。

### S2【偵測】`gemini-cli` 的 `installed` 與宿主進程都是假陽性

- **位置**：`src/adapters/gemini-cli.mjs:9-10`（`defaultConfigRel: [".gemini"]`）；`src/adapters/skills-adapter.mjs:51-52,132`（`installed = existsSync(設定根)`）；`src/core/host-detect.mjs:9`（`/\bgemini(?:\.exe)?\b/i`）；`README.md:10`（叫使用者裝之前看 `siltloop list` 的 `installed=true`）。
- **證據**（本機唯讀重跑 `siltloop list`）：`[gemini-cli] installed=true root=~/.gemini from=default_home host=running(Gemini.exe)`。同一臺機器上：`~/.gemini` 之所以存在，是因為 Antigravity 在同一個目錄下有自己的設定（`~/.gemini/config`、`~/.gemini/antigravity`）；`~/.gemini/settings.json` 不存在；PATH 上沒有 `gemini`，npm 全域 bin 也沒有 shim。那個 `Gemini.exe` 是 Gemini 桌面版 App —— 正是 D-SK2 明確排除的消費版；Gemini CLI 本身是 node 行程，不會有這個影像檔名。
- **情境**：任何裝了 Antigravity 的機器，`siltloop list` 都會說 Gemini CLI 已安裝；桌面版 App 開著時，D0 與安裝輸出會說宿主在運行、改走逐檔策略。`gemini-cli` 是 L2（本機沒有 CLI、junction 相容「unverified」），這兩個訊號是使用者唯一的宿主依據。
- **修復方向**：`installed` 改看 Gemini CLI 自己的標記（`~/.gemini/settings.json` 或 PATH 上的 `gemini`），不要看與 Antigravity 共用的 `~/.gemini`；進程簽名收窄（例如比對指令列），或讓 `gemini-cli` 回 `unknown`；補一條「假家目錄只有 `.gemini/config` 時 `installed` 必須是 `false`」的測試。

### S3【子代理】轉譯只改了前言的工具名，其餘與一方指引不符

- **位置**：`src/adapters/antigravity.mjs:17-25`（`AGY_TOOL_MAP`，`Bash` 只對應 `run_command`、`Skill: null`）、`:260-272`（前言解析器，`color`、`injectAgentsMd`、`model` 直接丟掉）、`:310-316`（只寫 `subagent: true`）、`:566-583`（`degraded: []`）；來源 `subagents/implementer.md:10` 與內文「调 Skill 工具」；`tests/installer-adapters.test.mjs:124`（只斷言 `read_file` 與三個清單項）。
- **證據**（沙箱渲染檔）：
  - 四份 `agents/*.md` 的前言都沒有 `mainAgent`，`tools` 都沒有 `manage_task`。
  - `agents/implementer.md` 的 `tools` 是 `read_file`、`edit_file`、`write_file`、`run_command` —— 沒有 `Skill`；同一份檔第 20 行的內文卻寫「调 **Skill 工具**加载 `tdd`，按它来」。這個子代理在 Antigravity 裡拿不到它被交代要用的工具。
  - `researcher`、`spec-reviewer`、`standards-reviewer` 的內文仍提到用 Bash 跑命令（渲染檔第 16、13、13 行），沒有轉成宿主工具名。
  - 四筆鎖檔條目的 `degraded` 都是 `[]`，`doctor` D6 也就不會顯示任何降級。
- **對照文件**：一方內建技能 `migrate-agent-settings`（出處見 §3.5）對 `agents/<name>.md` 的要求：`subagent: true` 與 `mainAgent: false`；`Bash` 對應 `run_command` 與 `manage_task`；「Drop grants with no equivalent and tell the user」。M2 的映射與這份指引的前四個名字一模一樣，應是取自它，漏的是後面三處。
- **情境**：主代理在 Antigravity 裡派 `implementer`。前言沒有 `mainAgent: false` 的實際效果未驗證（B2）；但「工具清單裡沒有 Skill、內文卻叫它用 Skill」單看產物就成立，`degraded` 欄也沒有把這件事告訴使用者。
- **修復方向**：前言補 `mainAgent: false`、`tools` 補 `manage_task`；內文的 `Skill`、`Bash` 一併處理（改成宿主工具名，或改成 Antigravity 做得到的說法）；`degraded[]` 如實列出 `Skill`（無對應，已移除）、`WebFetch → search_web`、`color`／`model`／`injectAgentsMd`（已移除）；測試對這幾項加斷言。

---

## 3. 逐項檢查

### 3.1 沙箱安裝產物（`--scope project`，五家同裝）

來源複製到倉外，junction 指向臨時副本；`--root`、`--home`、`--lock` 都指向沙箱。

| 項目 | 量到的值 |
|---|---|
| 登記筆數 | 17（antigravity 9：3 插件＋2 技能＋4 子代理；codex／opencode／gemini-cli 各 2；workbuddy 2） |
| `memory-loop` | 11 檔，90,825 bytes |
| `project-guardrails` | 11 檔，66,327 bytes；`hooks.json` 為扁平 `SessionStart` 兩條＋`matcher: "*"` 的分組 `PreToolUse` 一條，`timeout: 10` |
| `skill-forge` | 10 檔，63,743 bytes；扁平 `SessionStart` 一條＋扁平 `Stop` 一條 |
| 四個子代理插件 | 各 2 檔（`plugin.json`＋`agents/<name>.md`）：implementer 1,648、researcher 2,052、spec-reviewer 1,869、standards-reviewer 4,146 bytes |
| 共享層 `.agents/skills/` | `cross-review`、`doc-protocol` 各一個目錄 junction；安裝輸出 `SHARED refs=4` |
| `.workbuddy/skills/` | 兩個實體目錄（非連結），各 3 檔 |
| 卸載 | `uninstall --harness all` 後鎖檔 0 條、連結 0 個 |

另以 `--mode junction` 對 workbuddy 單獨裝了一次：可裝，`doctor` 對兩個技能各報一筆 D5 WARN（「尚未驗證 NTFS Junction（D-SK3 建議採 mode=copy）」），其餘 PASS —— 這條路套件沒有測試（MU7），行為如程式所寫。

多 harness 的狀態情境（有先後相依的變更）：

| 情境 | 動作 | 結果 | 來源 |
|---|---|---|---|
| 五家同裝 | `install` | 17 筆登記，共享目標單份 | 主審沙箱 |
| 已登記項重跑 `install` | `install` | 全部 `updated`，`doctor` 仍綠 | 沙箱全鏈 E2E |
| 無改動 `update` | `update` | 全部 `unchanged` | 沙箱全鏈 E2E |
| 先卸 codex、opencode、gemini-cli | `uninstall` | antigravity 仍引用，共享目標保留 | M2 E2E 步驟 5 |
| 再卸 antigravity | `uninstall` | 引用歸零，共享目標移除，workbuddy 副本不受影響 | M2 E2E 步驟 6 |
| 最後卸 workbuddy | `uninstall` | `.workbuddy/skills` 下的兩個目錄移除 | M2 E2E 步驟 7 |
| 全部一次卸載 | `uninstall --harness all` | 鎖檔 0 條、連結 0 個 | 主審沙箱 |

主審自己跑的卸載只有最後一列；分批順序由 M2 E2E 覆蓋，沒有另外變換順序。共享判定的其他組合（混合模式、不同來源）在前次 M1 審查 §3.2 已量過，M2 沒有改那段 planner。

### 3.2 經已安裝的 shim 直調（沙箱）

規則檔 `.agents/guardrails.json`；每列都是 `node <插件>/shims/antigravity-hook.mjs <鉤子>` 餵合成載荷。

| # | 鉤子 | 規則檔裡的規則 | 載荷 | 輸出 |
|---|---|---|---|---|
| P1a | `pretooluse-guard` | `tool: "Bash"` 擋 `npm install` | `name: "run_command"`、`CommandLine: "npm install lodash"` | `{}` |
| P1b | 同上 | `tool: "Write"` 擋 `.env$` | `name: "write_file"`、`Path` 指向 `.env`、`Content` | `{}` |
| P2a | 同上（對照） | 同 P1a | ZCode 形態：`tool_name: "Bash"`、`command` | `decision: "deny"` |
| P2b | 同上（對照） | 同 P1b | ZCode 形態：`tool_name: "Write"`、`file_path` 指向 `.env` | `decision: "deny"` |
| P3 | 同上 | `tool: "run_command"`（E2E 夾具的寫法） | 同 P1a | `decision: "deny"` |
| P4 | 同上 | `tool: "*"` | 同 P1a | `decision: "deny"` |
| P5 | 同上 | `tool: "Bash\|Write"`（文件也教的寫法） | 同 P1a | `{}` |
| S1 | `stop-skill-nudge` | — | `lastAssistantMessage` 為一段含完成訊號的長文 | `decision: "continue"`，`reason` 指向 `.zcode/skills`、`.zcode/commands` |
| S2 | 同上 | — | 同 S1 加 `continuationActive: true` | `{}` |
| SS1 | `session-skill-rules` | — | 空的 `SessionStart` 載荷（模擬一般啟動） | `injectSteps` 一則，首句「上下文已被压缩」，落點 `.zcode/skills` |
| SS2 | `session-rules` | `context` 兩條 | `SessionStart` | `injectSteps` 一則，兩條約定都在 |
| SS3 | `session-entrypoints` | 無帳本載體 | `SessionStart` | `{}` |

每個呼叫 exit 0、stderr 無失敗摘要。

### 3.3 真實 CLI 對共享層的發現

| CLI | 指令 | 結果 |
|---|---|---|
| OpenCode 1.15.5 | `opencode debug skill --pure`（隔離設定目錄，cwd 為沙箱專案） | 列出 `cross-review` 與 `doc-protocol`，位置都是 `<專案>/.agents/skills/<name>/SKILL.md` |
| Codex 0.137.0 | `codex debug prompt-input`（隔離 `CODEX_HOME` 與真實 `CODEX_HOME` 各一次） | `<skills_instructions>` 列出 15 個技能，含 `cross-review` 與 `doc-protocol`；路徑經 junction 解到來源目錄。隔離的那次是全新的家目錄、專案未受信任，技能照樣列出 |

WorkBuddy 與 Gemini CLI 的宿主端本機沒有可跑的 CLI，這兩家只驗到磁碟層（§4.3）。

### 3.4 變異（單獨克隆，8 個全數落地，還原後克隆乾淨）

| ID | 改壞什麼 | 跑哪些測試 | 結果 | 讀法 |
|---|---|---|---|---|
| MU1 | shim 拿掉 `CommandLine → command` 別名 | adapter 單元、M2 E2E | 單元**紅**、E2E **綠** | E2E 的 deny 靠 `guard.mjs` 的整包 JSON 兜底也會命中，守不住別名 |
| MU2 | codex 的 `nativeVsAgentsPrecedence` 改成 `agents_first` | adapter 單元 | 綠 | §2.2 的這一格沒有斷言 |
| MU4 | 關掉 `checkContract` 的子代理契約檢查 | adapter 單元、E2E 全檔 | 綠、綠 | 新增的子代理契約分支沒有測試 |
| MU5 | `doctor` 的多 harness 篩選改回單一字串比對 | M2 E2E | **綠** | `doctor` 那半邊修復沒有測試守著 |
| MU6（對照） | `executeUninstall` 同樣改回單一字串比對 | M2 E2E | 紅 | `uninstall` 那半邊有測試守著 |
| MU7 | 拿掉「預設 copy 的宿主卻是 junction」的 WARN | adapter 單元、M2 E2E | 綠、綠 | skills-adapter 唯一的 doctor 邏輯沒有測試 |
| MU10（對照） | 拿掉 `continuationActive` 映射 | adapter 單元、M2 E2E | 紅、紅 | 這條映射有測試守著 |
| MU11 | 抹掉 D-SK1 註記裡的兩個 `.agents/skills` | adapter 單元 | 綠 | 「D-SK1 落點說明」的斷言由前言 `description` 滿足，不依賴註記（S1） |

### 3.5 一方文件對照（Antigravity 隨附，本機內建技能；版本文號未與計畫所列的 2.43.1 對照）

| 主題 | 一方說法 | M2 產物 | 判定 |
|---|---|---|---|
| 插件佈局 | `plugins/<name>/` 下 `plugin.json` 必要，`hooks.json`、`skills/<skill>/SKILL.md` 選填；`hooks.json` 必須在插件根 | 三個插件都是根目錄 `hooks.json`＋`skills/`＋`shims/` | ✅ |
| `hooks.json` 形狀 | 頂層鍵是 hook 名；`SessionStart`、`Stop` 扁平，`PreToolUse` 分組（`matcher`＋`hooks`） | 一致 | ✅ |
| 執行方式 | `command` 以 `cmd /c` 執行，工作目錄是 `hooks.json` 所在目錄；插件鉤子另得 `PLUGIN_ROOT`、`PLUGIN_DATA` | shim 用相對路徑 `./shims/…`，讀 `PLUGIN_ROOT`、轉送 `PLUGIN_DATA` | ✅ |
| 失敗行為 | 使用者鉤子失敗 fail open；stdout 以 protojson 嚴格解析，未知的鍵會解析失敗 | shim 只輸出白名單鍵、失敗回 `{}` 並寫 stderr | ✅ |
| `PreToolUse` 載荷 | `toolCall.name` 是宿主工具名（範例 `run_command`、`args.CommandLine`） | shim 原樣透傳工具名，守衛按 ZCode 工具名比對 | ❌ B1 |
| `SessionStart` matcher | 「N/A (ignored)」 | 來源用 matcher 限制的 `session-skill-rules` 在 Antigravity 每次啟動都跑 | ❌ B2 |
| `Stop` 輸入 | 五個欄位加共同欄位，沒有 `lastAssistantMessage` | 鉤子只讀 `lastAssistantMessage` | ❌ B2 |
| 子代理前言 | `subagent: true` 與 `mainAgent: false`；`tools` 一律要寫 | 只有 `subagent: true` | ❌ B2、S3 |
| 子代理工具名 | `Read→read_file`、`Edit→edit_file`、`Write→write_file`、`Bash→run_command` 與 `manage_task`、`WebSearch`／`WebFetch→search_web`；丟 `model`、`color` | 前四個名字一致、`manage_task` 缺、`model` 與 `color` 已丟 | ⚠️ S3 |
| `agents/*.md` 放在插件裡 | 內建遷移指引把子代理寫進「一個新的 Antigravity 插件」；第一方 `firebase` 插件有 `agents/firestore-rules-author.md` | 四個 `siltloop-agent-<name>` 插件 | ✅ 結構 |

### 3.6 三格 CI（LF 克隆，104 檔）

| 步驟 | Windows Node 24.15.0 | Windows Node 22.24.0 | WSL Ubuntu Node 22.24.0 |
|---|---|---|---|
| 語法（61 檔） | exit 0 | exit 0 | exit 0 |
| `node --test tests/*.test.mjs` | 165 / 165 / 略過 0，30.8 s | 165 / 165 / 0，30.3 s | 165 / 164 / **1**（既有的 PowerShell 用例），1.9 s |
| `entrypoints.test.sh` | 不跑 | 不跑 | PASS=79 FAIL=0 |
| `check-md-links` | 28 條可達（29 檔） | 同左 | 同左 |
| tarball 對帳 | 67 檔 / 190,127 bytes | 同左 | 67 檔 / 190,132 bytes |

與前一版基線（M1 修復提交）相比：測試 163 → 165，語法檔 56 → 61，連結 28 條（28 檔 → 29 檔），tarball 62 → 67 檔，WSL 略過維持 1。遠端 `main`（`e6eb99d`）最近一次 Actions 結果為 success，這次未推的只有 `34dcf96`。

---

## 4. 連動與回歸檢查

### 4.1 觸發鏈

| 鏈路 | 驗到哪一層 | 判定 |
|---|---|---|
| Antigravity `hooks.json` → shim → `hooks/*.mjs` | 直調（沙箱）：12 次呼叫都有輸出、exit 0 | ✅ |
| Antigravity 新會話真的觸發這些鉤子 | 真實宿主 | ❌ 未驗證（B2） |
| 主代理 `invoke_subagent` → `siltloop-agent-<name>` | 真實宿主 | ❌ 未驗證；產物與一方指引不符（S3） |
| Codex／OpenCode → `.agents/skills/` | 真實 CLI 列出兩個技能 | ✅ |
| WorkBuddy → `.workbuddy/skills/`、Gemini CLI → `.agents/skills/` | 磁碟層 | ⚠️ 宿主端未驗證 |
| CLI `--harness a,b,c` → `getAdapters` → `doctor`／`uninstall` | 沙箱實跑 | ✅；`doctor` 那半邊沒有測試（G1） |
| ZCode 鉤子與 Antigravity shim 共用 `.agents/guardrails.json` | 兩邊都直調 | ❌ 工具名語義不同步（B1） |

### 4.2 共享狀態

| 共享項 | 生產者／消費者 | 判定 |
|---|---|---|
| `.agents/skills/<name>`（四家共用一個 junction） | planner 的參考計數 ↔ 四家 adapter | ✅ `refs=4`；分批卸載保留、歸零移除 |
| `.agents/.siltloop-lock.json` | install／update／uninstall／doctor | ✅ 17 筆、`kind: "subagent"` 可登記；schema 欄位與 M1 相同 |
| `.agents/guardrails.json` | ZCode 鉤子 ↔ Antigravity shim | ❌ 同一份規則，兩種工具名（B1） |
| 技能落點（`.zcode/skills` 對 `.agents/skills`） | skill-forge 鉤子與降級技能（`.zcode`）↔ siltloop 安裝說明與 D-SK1（`.agents`） | ❌ S1 |
| `~/.gemini` | Antigravity（`config/`）↔ Gemini CLI（`settings.json`）↔ `gemini-cli` 的 `detect()` | ❌ S2 |
| `PLUGIN_DATA` → `ZCODE_PLUGIN_DATA` | Antigravity 宿主 ↔ skill-forge 狀態檔 | ✅ |
| `~/.zcode/hooks/plugin-telemetry.jsonl` | 三個插件的 `lib/io.mjs` 在 Antigravity 下也寫這裡 | 觀察 O3 |

### 4.3 驗證層級

| 層級 | 實作者 | 主審 |
|---|---|---|
| 單元／契約 | ✅ 165 筆 | ✅ 三格重現＋8 個變異 |
| 直調（CLI、shim） | ✅ E2E | ✅ 沙箱安裝、12 次直調、`doctor`、卸載 |
| 真實 CLI（Codex、OpenCode） | ✅ 聲稱 | ✅ 重現 |
| 安裝態產物 | 未量 | ✅ 檔數與 bytes（§3.1） |
| 新會話／真實宿主（Antigravity 四項） | ❌ 沒有 | ❌ **未驗證**，主審無法代跑 |
| 宿主端（WorkBuddy、Gemini CLI） | 沒有 | ❌ **未驗證**，本機無 CLI |

### 4.4 回歸與範圍

- 範圍內行為變更：antigravity adapter 從 2 個組件變 9 個；`update`、重跑 `install` 的結果筆數與 `diff` 的條目數隨之變 9（E2E 已改）；註冊表多 4 家，未知 harness 的錯誤訊息拿掉「Phase 1」字樣；`doctor`／`uninstall` 接受逗號分隔。
- 未動區域：`plugins/`、`skills/`、`subagents/` 來源檔、`src/core/{fs-ops,hash,lockfile,host-detect,agent-def}.mjs`、`bin/`、CI —— diff 未觸及；M1 的 163 筆測試在三格都還是綠的。
- 多做的部分：`doctor`／`uninstall` 的多 harness 修復不在任務單上，但規格 §3.2 的「同時安裝」閘門需要它，列為範圍內。
- 回歸面：ZCode 下三個插件的行為不受影響（來源檔未改）；Antigravity 下 `memory-loop` 的 shim 換了新版，同樣未經新會話驗證。

### 4.5 倉庫衛生

- 領先遠端 1 筆（`34dcf96`）、落後 0；工作樹乾淨。
- 重複內容（依 blob 雜湊）：`plugins/memory-loop/hooks/lib/io.mjs` 與 `plugins/project-guardrails/hooks/lib/io.mjs` 一對 —— M0 既有、刻意各自自帶，非本次引入。
- 私有標識與密鑰：對 1,124 行新增內容與提交說明各掃一次（守衛的雜湊詞清單＋掃描器、磁碟機絕對路徑、Windows 使用者目錄下的應用資料目錄名、私鑰與常見 token 型樣、密鑰指派），0 命中；掃描器的正向對照通過。`deident-guard` 三格綠。

---

## 5. 建議與觀察

### 5.1 建議

- **G1 新測試的鑑別力。** 變異表（§3.4）裡有五個改壞了還全綠：`doctor` 的多 harness 篩選（MU5）、子代理契約檢查（MU4）、skills-adapter 的 WARN（MU7）、codex 的 precedence 值（MU2）、D-SK1 註記（MU11）；E2E 的 deny 也守不住參數別名（MU1）。建議每處補一條會轉紅的測試，E2E 的守衛規則改用行首錨定。另：`tests/installer-adapters.test.mjs:326,338` 對可能是空陣列的結果做 `.every()`，`plan()` 回空時也會過，前面補長度斷言。
- **G2 `degraded[]` 沒有揭露實際的降級。** 規格 §4.3 要求降級記在 `degraded[]`，`doctor` D6 據此顯示。目前漏記三處：子代理（S3）、skill-forge 的 `SessionStart` matcher 失效（B2）、降級技能的正文仍是 ZCode 口徑（渲染出的 `guardrails/SKILL.md` 第 12 行還在解釋 ZCode 的工作區鉤子信任）。
- **G3 重複與硬編碼。** `detect()` 在 `skills-adapter.mjs` 與 `antigravity.mjs` 各一份；三份 `hooks.json` 是手抄來源的 `hooks/hooks.json`；逗號分隔的剖析現在散在六處（`cli.mjs:73-74`、`index.mjs`、`doctor.mjs` 兩處、`planner.mjs`）；技能名與版本清單兩份（`skills-adapter.mjs:9-12` 與 `antigravity.mjs` 的技能迴圈）；前言解析器三份；shim 的五段別名 `if` 與 `guard.mjs` 的 `KEYS` 是兩份手維清單。修 B1 時工具名映射務必單一來源，不要再長出第四份。
- **G4 `capabilities` 有宣告、沒有消費者。** `hookConfigLocation`、`hookTrustGate`、`subagentFormat`、`supportsJunction` 在 `src/core` 零讀者；技能層 adapter 宣告 `plugins: true`、`subagents: true` 與完整的 `hookEvents`，但什麼都沒實作，`siltloop list` 原樣輸出。規格 §2.1「由 planner 與 doctor 統一讀取」與調研 §4.3-2（安裝後印出宿主的授權指令、`doctor` 檢查是否待信任）對 codex、workbuddy 這兩家 `hookTrustGate: true` 都還沒落地；`gemini-cli` 的 `supportsJunction: "unverified"` 配預設 junction，`doctor` 一聲不吭。M2 任務只要求補欄位，所以列建議 —— 但請在規格寫清楚這些欄位描述的是「宿主能力」還是「已實作」。
- **G5 環境變數的語意與名稱。** Gemini CLI 官方文件（`docs/cli/enterprise.md`）：`GEMINI_CLI_HOME` 指向一個目錄，CLI 會**在它底下建 `.gemini`** —— 也就是家目錄覆寫；`skills-adapter.mjs` 把它直接當設定根，差一層。WorkBuddy 官方安裝頁（`workbuddy.ai/docs/cli/installation`）只列 `CODEBUDDY_CONFIG_DIR`，`WORKBUDDY_HOME` 沒有出現（本機的宿主確實用 `~/.workbuddy`，預設目錄無誤）。兩個都只在設了環境變數時才發作，列建議。
- **G6 README 對未實測宿主的聲明。** `README.md:40-41` 把 `gemini-cli` 與 `workbuddy` 和已實測的兩家並列，沒有標示宿主端未驗證（規格矩陣裡這兩家的 junction 是「unverified」）。建議加一句，或等實測後再並列。

### 5.2 觀察

- **O1** workbuddy 用顯式 `--mode junction` 仍可安裝，只發 WARN。D-SK3 寫「預設安裝模式強制為 `copy`」，是否連顯式覆寫也要擋，M1 審查的 O6 已寫明「M2 接 workbuddy adapter 前要拍板」；本張任務單與實作者報告都沒有提到這件事。沿用為待決項，不升級。
- **O2** 安裝態裡 shim 三份（每份 6,764 bytes）、`lib/io.mjs` 兩份 —— 插件各自自帶是 M0 的既定設計。
- **O3** 三個插件的 `lib/io.mjs:92` 把 fail-open 遙測寫到 `~/.zcode/hooks/` —— 只裝 Antigravity 的機器會長出這個目錄。M0 既有。
- **O4** `doctor` D2 只比插件來源目錄的雜湊，shim 單獨改版時不會被標成來源漂移 —— M0 既有設計，M2 把 shim 帶進三個插件後影響面變大；`update` 路徑本輪未驗證。
- **O5** 審查技能的 Owner 決定寫「審查報告內的本機路徑可接受」，與本倉公開倉的去識別化要求相反；依技能條款以較新的決定為準，本報告不含絕對路徑。
- **O6** 調研文件說 Codex 的專案層需要信任，規格矩陣給 codex `requiresProjectTrust: false`。本輪實測：隔離的全新 `CODEX_HOME`、未受信任的專案，技能照樣列出 —— 對技能層而言現值成立；調研那句講的是 `.codex/agents/*.toml`，留給 M3 以後的子代理層。

### 5.3 兩軸意見處置

| 軸 | 意見 | 處置 |
|---|---|---|
| Spec | 兩條退出閘門在 diff 零著落 | 採計 → B2；第二條（CLI 發現）主審已補驗為 ✅ |
| Spec | 子代理派發與兩個插件的 SessionStart 注入沒有測試 | 採計 → B2、G1；SessionStart 主審直調補驗 |
| Spec | §2.2 未逐格鎖值 | 採計 → G1（MU2 證實）；其餘欄位由契約迴圈與 `plan` 斷言覆蓋 |
| Spec | D-SK1 只做半套 | 採計 → S1 |
| Spec | D-SK3 顯式 junction 仍放行 | 查證無誤 → 觀察 O1（M1 已列，待 Owner） |
| Spec | 無範圍蔓延；矩陣全相符；`--mode copy` 退路與目錄級 junction 成立 | 採認（讀檔核對） |
| Standards | 三個新欄位與 `supportsJunction` 零讀者；宣告與行為不同步 | 採計 → G4 |
| Standards | `detect()`、JSON 檢查、`hooks.json`、別名 `if` 重複；技能名版本硬編碼兩份；split 六份 | 採計 → G3 |
| Standards | 前言解析器丟欄位卻報 `degraded: []` | 採計 → S3、G2 |
| Standards | 檔頭註解稱不寫死用戶級路徑，定位式仍取 `homedir()` | 查證：定位式在執行期才取 `homedir()`，不是寫死機器路徑 → 不採計 |
| Standards | E2E 斷言不具鑑別力；`.every()` 空過 | 採計 → G1（MU1 證實） |
| Standards | 硬違規：無；fail-open 寫 stderr、`hooks.json` 在根、輸出只有白名單鍵；新增行私有標識 0 | 採認（主審掃描同為 0） |

---

## 6. 併入結論與建議順序

**退回**：阻擋 2、應修 3、建議 6、觀察 6。M2 的安裝器部分（五家 adapter、共享技能層、多 harness 參數）在沙箱、真實 CLI 與三格 CI 上都成立；退回的是 Antigravity 全組件這一半 —— 頭號閘門沒有證據，而現有證據（沙箱直調與一方文件）已經指出守衛、落點、Stop 輸入、子代理前言四處會在真機上出問題。

建議順序：

1. **先做 B2 的實機驗收並留下真實載荷。** B1 與 S3 的修法都依賴它給出的工具名與 Stop 欄位；沒有它，下一輪還只能靠合成載荷。
2. **B1、S1、S3 一起修** —— 動的是同一批檔案（shim、`antigravity.mjs` 的渲染、skill-forge 的注入文字）。
3. **S2** 單獨修，順手補測試。
4. **G1 與修復同一提交**：每修一處補一條會轉紅的測試，不然 MU1、MU2、MU4、MU5、MU7、MU11 那幾個洞還在。
5. G2–G6 與觀察 O1–O6 交 Owner 排程或拍板；O1 沿用 M1 的待決項。
6. 下一張任務單請把「Antigravity 新會話四項」列為退出閘門，並寫明是否授權對真實家目錄安裝 —— 本張任務單沒有這一條。
