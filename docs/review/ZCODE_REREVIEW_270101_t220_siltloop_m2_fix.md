# siltloop M2 修復複審（2027-01-01）

- **Project**：`siltloop`（本倉根目錄；絕對路徑含私有標識，依遷移計畫 §7.1 不抄入）
- **審查對象**：`b952fc3` fix(m2): resolve M2 review findings B1, B2, S1-S3 and G1 test gaps（9 檔，+492／−52；父提交 `13d4847`，為新增提交而非 amend）
- **對照文件**：任務檔 `tasks/zcode/270101_1332_t220_rereview_siltloop_m2.md`、實作者任務單 `tasks/antigravity/270101_1302_t218_fix_siltloop_m2.md` 與報告 `270101_1302_t218_fix_siltloop_m2_report.md`（三者皆在來源倉）；前次審查 `docs/review/ZCODE_REVIEW_270101_siltloop_m2.md`（本倉）；Antigravity 隨附的一方文件 `hooks.md`、`skills.md`（本機內建技能，唯讀）
- **範圍封頂**（任務檔）：只驗 B1、B2、S1、S2、S3 五項；其餘新發現一律列建議。提交標題裡的「G1 test gaps」只在「作為五項修復的證據」這個範圍內核對。
- **審查方式**：
  - 讀：`b952fc3` 全部 9 檔的 diff（910 行）與改動處前後文；`antigravityAdapter.plan()` 渲染出的 9 個動作（7 個帶檔案）逐檔直掃 `zcode` 字樣，逐行分辨「可執行程式碼」「註解」「識別字」；四份 `agents/*.md` 與三份降級技能全文。
  - 實機證據唯讀核對：實作者報告宣稱「transcript 保留於本機」。主審到 Antigravity 的會話資料目錄找到該會話（報告所列 id）的 `transcript.jsonl`（12,573 bytes、15 行）與 `transcript_full.jsonl`（12,531 bytes、15 行），另讀宿主寫下的子代理描述檔，並取一份對話資料庫的副本查「可用子代理清單」的宿主側紀錄；逐步對照報告 §2 的四項閘門。讀的是本機使用者資料，只取步驟類型、工具名、參數鍵與注入文字；副本放倉外暫存、收尾刪除；本報告裡的路徑一律改寫。
  - 沙箱（倉外 LF 克隆，105 個追蹤檔全為 `i/lf w/lf`；`--root`、`--home`、`--lock` 都指向沙箱）：`install --harness antigravity --scope project` → 9 筆登記 → 量產物 → 經**已安裝的** shim 直調。
  - 直調：PreToolUse 守衛 21 個載荷（規則 11 條，含宿主原名與 `*`）；skill-forge 的 SessionStart 1 次、Stop 11 次（其中 4 次以實機 transcript 的形狀重播）；ZCode 形態載荷 15 個做修復前後差分（父提交 `13d4847` 對 `b952fc3`，同一份規則檔、逐字比對 stdout）。
  - 偵測：真實家目錄只跑唯讀的 `list` 與 adapter `detect()`；另以空家目錄、只有 `.gemini/config` 的家目錄、PATH 上放假 `gemini.cmd` 各跑一次。
  - 重跑：`ci.yml` 五個步驟照 run 塊原文、以 `bash --noprofile --norc -eo pipefail` 執行 —— Windows + Node 24.15.0、Windows + Node 22.24.0（官方 zip，SHASUMS256 校驗通過）、WSL Ubuntu + Node 22.24.0（官方 tar.xz，`sha256sum -c` 通過，隔離 HOME）。時刻 2027-01-01 14:10–14:11 +0800。
  - 變異 26 個（單獨克隆，每個都先斷言錨點找得到、檔案真的變了，做完即還原，還原後克隆乾淨）。
  - 量測：Stop 回填對 1、10、50 MB 合成 transcript 的耗時。
  - 輔助：Standards、Spec 兩軸子 agent 平行審查（互不可見），兩軸每一條意見都經主審重現或讀碼核對後才採計，處置見 §5.3。
- **操作紅線**：除本報告與 `.zcode/skills/prepush-ci-analogue/SKILL.md`（本輪回讀後的修訂，獨立提交）外，未修改任何已追蹤檔案；未 push；對遠端只做唯讀查詢（`git ls-remote` 與 GitHub API）；**未對真實家目錄執行任何寫入指令**，也沒有在 Antigravity 裡開新會話 —— B2 的實機證據是核對實作者留下的紀錄，不是主審重跑。探針、變異、下載與對話資料副本都放在倉外暫存目錄，收尾已刪除；用過的 WSL 發行版已終止，回到開工前的 Stopped。任務檔明示「commit 不 push」，與審查技能紅線「never commit」相衝突，依技能「較新的 Owner 決定優先」條款照任務檔執行。審查時領先遠端 5 筆，提交本報告後 6 筆，skill 修訂提交後 7 筆。
- **結論**：**可併入**（依任務封頂，新發現一律列建議）。阻擋 0、應修 0、建議 11、觀察 6。五項的原缺陷都消失了：文件格式的守衛規則在 Antigravity 下攔得到，實機 transcript 證實四項閘門都有生效，skill 落點、偵測訊號、子代理前言都對齊了；三格 CI 與三項數字和實作者報告逐項相同，前次點名的六個測試洞都補上了。帶保留的兩項是 B2（四個子代理只派了一個，可用清單只有模型自述）與 S1（正則式改寫把落點改對了，卻在降級技能裡留下三處自相矛盾的說明文字）。
- **本報告狀態**：已提交留存（未 push）。已按守衛的禁用詞雜湊清單（探針帶三組對照）、磁碟機絕對路徑、電郵型樣自掃，0 命中。

---

## 0. 總覽

### 0.1 前次五項逐項狀態

| ID | 狀態 | 一句話證據 | 保留 |
|---|---|---|---|
| B1 | ✅ 已修 | 以文件格式寫的規則（`Bash`、`Write`、`Edit`、`Read`、`Bash\|Write`）經已安裝的 shim，對 `run_command`、`write_file`、`write_to_file`、`replace_file_content`、`edit_file`、`view_file`、`read_file` 的載荷都回 `deny`，以宿主原名寫的規則也相容；ZCode 形態 15 個載荷修復前後輸出逐字相同；實機 transcript 記到的工具呼叫就是 `run_command` 與 `write_file` | 映射不對稱（N6）、13 個名字只有 2 個有實機佐證（N10） |
| B2 | ✅ 已修／⚠️ 證據力有保留 | 實機會話紀錄 15 步與報告逐項相符：三則 `SessionStart` 注入、兩次 `PreToolUse` 攔截、`Stop` 封鎖一次、`spec-reviewer` 派發成功並回覆；以該 transcript 的形狀重播 `Stop`，觸發 `continue` 且落點正確 | 四個子代理只派了 1 個，「可用清單含四個」是模型自述；沒有留存 stdin 載荷；版本文號未記（N7、N9、O4） |
| S1 | ✅ 已修／⚠️ 修法帶進文字回歸 | 可執行路徑、`Stop` 提示、`SessionStart` 注入、兩份降級技能裡的落點全是 `.agents/skills`；渲染出的 skill-forge 檔案裡，非註解的可執行程式碼零 `.zcode/skills`、`.zcode/commands`；實機注入與 `Stop` 封鎖訊息也指向 `.agents/skills` | 正則式改寫留下三處自相矛盾的說明文字（N1–N3）、一個分支與四個替換沒有測試守著（N5） |
| S2 | ✅ 已修 | 真實家目錄唯讀 `list`：`installed=false … host=unknown`；只有 `.gemini/config` 的假家目錄為 false，有 `settings.json` 或 PATH 上有 `gemini` 時為 true；探測軌跡多出安裝標記與 PATH 兩筆 | `settings.json` 這個標記的涵蓋率本機無 Gemini CLI 可驗（O6） |
| S3 | ✅ 已修 | 四份 `agents/*.md`：`subagent: true`、`mainAgent: false`、`tools` 含 `manage_task`；內文已無「调 Skill 工具」「Bash 只用来跑」；`degraded[]` 如實（implementer 3 筆、researcher 3 筆、其餘各 2 筆）並寫進安裝輸出 | implementer 內文改寫後沒給 `tdd` 技能的路徑（N8） |

合計：已修 5（其中 B2、S1 帶保留）、部分修復 0、未修 0。

### 0.2 M2 退出閘門狀態（更新）

| 閘門 | 前次 | 本次 |
|---|---|---|
| 新會話 `SessionStart` 注入 | ❌ 無證據 | ✅ 實機三則注入（`[memory-loop]`、`[guardrails]`、`[skill-forge]`）。第四個鉤子 `session-entrypoints` 在該專案沒有帳本載體，本來就沒有輸出（對同一專案路徑重播也是 `{}`），transcript 本身分不出「跑了沒輸出」與「沒跑」。skill-forge 首句已是「新会话载入」，落點 `.agents/skills`，`degraded[]` 記了 matcher 被忽略 |
| 新會話 `PreToolUse` 攔截 | ❌ 文件格式失效 | ✅ 實機兩次攔截（`run_command`、`write_file`），宿主回傳的理由帶規則名。臨時規則檔沒有留存，「用的是文件格式」由報告自述加沙箱重現佐證（O1） |
| 新會話 `Stop` 提示 | ❌ 無證據／輸入存疑 | ✅ 實機觸發一次，訊息指向 `.agents/skills`、零 `.zcode`；模型回覆「无需沉淀」後正常收尾，沒有第二次封鎖 |
| 插件 `agents/*.md` 派發 | ❌ 無證據 | ✅ 字面／⚠️ 只驗了 1 個：`spec-reviewer` 建立了子會話並回覆，宿主側描述檔記 `typeName = "spec-reviewer"`、`state = SUBAGENT_STATE_ALIVE`；其餘三個沒有派（N9） |
| 同裝五家、兩個真實 CLI 找得到共享技能、`npm test`／連結／tarball 全綠 | ✅ | ✅ 三格重現（§3.6）；五家同裝由 M2 E2E 覆蓋並轉綠。OpenCode 與 Codex 的真實 CLI 本輪沒有重跑 —— 不在五項之內，沿用前次結論 |

### 0.3 實作者聲明核對

| # | 聲明 | 判定 | 驗證方法 |
|---|---|---|---|
| 1 | B1：shim 建立映射表，把 Antigravity 工具名正規化為標準名，未收錄的名字原樣透傳，並保留 `raw_tool_name` | ✅ | `src/shims/antigravity-hook.mjs:34-55、139-142`；直調 P01–P21（§3.1）；拿掉 `run_command`、`write_file` 兩筆與 `raw_tool_name` 後單元測試轉紅（M01、M02、M22） |
| 2 | B1：守衛支援傳入 `[toolName, rawToolName]`，標準名與宿主原名規則同時生效，ZCode 側零破壞 | ✅ | `plugins/project-guardrails/hooks/lib/guard.mjs:156-170`、`pretooluse-guard.mjs:32-34、40`；P08、P09；ZCode 形態 15 個載荷修復前後輸出逐字相同（§3.1） |
| 3 | B1：降級技能 `guardrails` 補上工具名說明 | ✅ | `src/adapters/antigravity.mjs:178-184`；渲染檔第 8 行；說明內容與 P01–P09 的實測一致 |
| 4 | B2：`Stop` 缺 `lastAssistantMessage` 時從 `transcriptPath` 取最後一筆助手回覆；內容被截斷時回讀 `transcript_full.jsonl` | ✅／⚠️ 後半只有合成資料 | `antigravity-hook.mjs:61-110、127-138`；以實機 transcript 重播觸發 `continue`（F2）；截斷回補分支 F8、F9 行為如所述，但實機 transcript 15 行都沒有 `truncated_fields`，這個分支沒有測試（M06 綠） |
| 5 | B2：skill-forge 的 `SessionStart` 首句改為「新会话载入」，並在 `degraded[]` 記 matcher 被忽略 | ✅ | `antigravity.mjs:237-240、631-635`；F1（512 字元，含「新会话载入」，不含「上下文已被压缩」）；安裝輸出的 `degraded` 第三筆 |
| 6 | B2：Antigravity 新會話四項實機全過 | ✅／⚠️ 證據力有保留 | transcript 15 步逐項核對（§3.2）；四個子代理只派了 `spec-reviewer`，可用清單是模型自述，沒有 stdin 載荷留存（N9） |
| 7 | S1：`hooks/lib/project.mjs` 的專案級與用戶級落點改為 `.agents/skills` | ✅ 已改／⚠️ 使用者級那條無測試 | `antigravity.mjs:223-231`；渲染檔 `hooks/lib/project.mjs:69-70`；拿掉專案級那條替換，單元與 E2E 都轉紅（M19）；拿掉使用者級那條，全綠（M26） |
| 8 | S1：`session-skill-rules.mjs` 用戶級落點改為 `~/.agents/skills` | ✅ | 渲染檔 `:32`；F1；拿掉後單元測試轉紅（M21） |
| 9 | S1：`stop-skill-nudge.mjs` 提示文字對齊 `.agents/skills`，移除 `.zcode/commands` 引導 | ✅ | 渲染檔 `:48、77、123、127`；F2 的 `reason` 620 字元，含 `.agents/skills`、零 `.zcode` |
| 10 | S1：`skill-forge` 與 `skill-audit` 兩份 `SKILL.md` 正文改寫 | ✅ 落點／⚠️ 文字回歸 | 渲染檔全文零 `.zcode/skills`、`.zcode/commands`；但出現 N1–N3 |
| 11 | S2：`installMarkerFiles`、`installCliNames`（純檔案存在性掃 PATH，可注入 `env`）並寫入 `probeTrace` | ✅ | `src/adapters/gemini-cli.mjs:13-14`、`src/adapters/skills-adapter.mjs:15-27、146-171`；L3–L6（§3.4）；M11、M13 轉紅 |
| 12 | S2：`gemini-cli` 進程簽名改為 `[]`，回 `unknown` | ✅ | `src/core/host-detect.mjs:9、67-77`；L1；M12 轉紅 |
| 13 | S2：本機 `list` 為 `installed=false … host=unknown` | ✅ | 對真實家目錄唯讀重跑 `list`，結果相同（L1） |
| 14 | S3：`Bash` 映射到 `run_command` 與 `manage_task`；四份前言補 `mainAgent: false`；`checkContract` 同步要求 | ✅ | `antigravity-hook.mjs:21`、`antigravity.mjs:402、722-733`；四份渲染檔；M14、M15、M20 轉紅 |
| 15 | S3：內文改寫（implementer 的 Skill、三個子代理的 Bash） | ✅ 已改／⚠️ 改寫後沒給路徑 | 四份渲染檔零「调 Skill 工具」「Bash 只用来跑」；M17 轉紅；N8 |
| 16 | S3：`degraded[]` 如實揭露 | ✅ | implementer：`tools:Skill dropped`、`frontmatter:color dropped`、`frontmatter:injectAgentsMd dropped`；researcher：`tools:WebFetch -> search_web` 加同兩筆；spec／standards：各兩筆；M16 轉紅 |
| 17 | G1：MU1、MU2、MU4、MU5、MU7、MU11 與 `.every()` 前的長度斷言 | ✅ 都補上 | M04、M23、M20、M24、M25、M10／M19／M21 各自轉紅；長度斷言在 `tests/installer-adapters.test.mjs:381、394` |
| 18 | `npm test` 165 / 165，0 略過 | ✅ | 三格重現（§3.6） |
| 19 | `check:links` 28 / 28（30 個檔案） | ✅ | 三格相同 |
| 20 | `check:tarball` 67 檔，193,733 bytes | ✅ | Windows 兩格相同；WSL 193,736 bytes（§3.6） |
| 21 | 工作樹乾淨、領先 `origin/main`、未 push | ✅ | 審查時領先 5 筆，遠端 `main` 在 `e6eb99d` |

### 0.4 新發現（依封頂一律列建議）

| ID | 摘要 | 位置 |
|---|---|---|
| N1 | 正則式改寫把「`.agents/skills/` 與 `.zcode/skills/` 兩個根」變成「兩個根：`.agents/skills/` 與 `.agents/skills/`」，迴圈把同一個目錄列兩次；「只列 `~/.agents/skills/` 的话，技能都装在 `~/.agents/skills/` 的机器上…永远没有输出」—— 列的與裝的成了同一個目錄 | 渲染出的 `skills/skill-audit/SKILL.md:10-11、60、72、77-78、81` |
| N2 | 同一份技能要人「調高 `~/.gemini/config/config.json（…在 Antigravity 不適用）` 的 `skills.metadataBudget`」，同一個反引號裡既是指令又說不適用；後續兩句（只能在該檔手改、寫成字串會讓 hooks 與 MCP 回落）是 ZCode 的事實被接到了 Antigravity 的路徑上 | 渲染出的 `skills/skill-audit/SKILL.md:49-52`；`src/adapters/antigravity.mjs:278` |
| N3 | `skill-forge` 的「B. 命令」分支：標題的落點換成了 `.agents/skills/<name>/SKILL.md`，底下的模板仍是斜線命令的（沒有 `name`、有 `argument-hint`、「人按下 `/名字`」）；一方文件把 `name` 列為必填。標題說「改写为手动触发 skill」，同一份檔第 95 行的反模式卻是「把只由人触发的流程写成 skill」 | 渲染出的 `skills/skill-forge/SKILL.md:71-84、95`；`src/adapters/antigravity.mjs:276` |
| N4 | 降級技能裡把 ZCode 的規則當成宿主事實：同名遮蔽方向（渲染檔說全局遮蔽項目級，adapter 自己宣告 `skillPrecedence: "workspace_first"`）、「调 Skill 工具」（Antigravity 沒有這個工具，與 S3 修掉的是同一類） | 渲染出的 `skills/skill-forge/SKILL.md:33、65、83`；`skills/skill-audit/SKILL.md:12、16、71`；`src/adapters/antigravity.mjs:459` |
| N5 | 一個分支與四個替換沒有測試守著（變異全綠）：`transcript_full.jsonl` 回補分支；`stop-skill-nudge.mjs` 正則字面量的替換；`Stop` 提示「改寫成命令」那句的替換；`hooks/lib/project.mjs` 使用者級落點的替換。替換失配時既不拋錯也不進 `degraded[]` | `src/shims/antigravity-hook.mjs:88-105`；`src/adapters/antigravity.mjs:222-263`（`:228、248-251、257-260`）；§3.7 |
| N6 | 映射不對稱：以 `WebFetch` 寫的規則攔不到 `search_web`（子代理那一側卻把 WebFetch 映射到 `search_web`）；以宿主別名寫的規則（如 `write_file`）攔不到另一個別名（`write_to_file`）的載荷。兩張表是手工互逆的，`ZCODE_TO_AGY_TOOLS` 在 shim 裡只有定義、沒有使用者，卻隨三個插件各帶一份下發 | `src/shims/antigravity-hook.mjs:16-48`；§3.1 的 P10、P12 |
| N7 | `truncated_fields` 回補分支只驗過合成資料；欄位名與 `step_index` 對應方式出自同系工具的 transcript 格式，實機紀錄裡沒有出現過截斷；主檔與 `_full` 兩側都沒有 `step_index` 時比對恆真（探針重現）；倒序掃描的程式碼寫了兩遍 | `src/shims/antigravity-hook.mjs:67-105` |
| N8 | implementer 內文改成「用 `read_file` 读取 `tdd` 技能的 `SKILL.md`」，沒有給路徑；adapter 宣告的 Antigravity 技能根是 `~/.gemini/config/skills` 與 `<專案>/.agents/skills`，`tdd` 技能在不在那裡沒有保證 | 渲染出的 `agents/implementer.md:22`；`src/adapters/antigravity.mjs:345-356` |
| N9 | B2 的證據力：四個子代理只派了一個；「可用清單包含全部四個」是模型照提示複述；沒有依前次建議留存 stdin 載荷（`HARNESS_SHIM_LOG`） | 實作者報告 §2 |
| N10 | 映射表收了 13 個 Antigravity 工具名，實機載荷只佐證了 `run_command`、`write_file` 兩個，其餘 11 個來自一方文件與同系工具詞彙 | `src/shims/antigravity-hook.mjs:34-48` |
| N11 | 小項：`degraded` 只對 `WebFetch` 硬編碼，`Grep`、`Glob` → `read_file` 同樣有損卻不揭露（四個子代理的來源目前都沒有這兩個授權，屬潛在）；`adaptSubagentBodyForAntigravity` 的加粗形正則在 `subagents/` 裡沒有來源；`adaptSkillForgeDoc` 的第一條多餘；`createSkillsAdapter` 的 JSDoc 漏了兩個新參數 | `src/adapters/antigravity.mjs:274、347-350、374-376`；`src/adapters/skills-adapter.mjs:30-35` |

### 0.5 前次審查更正

1. **S1 的測試方向給得太窄。** 前次寫「測試改成『Antigravity 渲染出的 skill-forge 檔案裡沒有 `.zcode/skills`』」。實作者照做，斷言用的是 `\.zcode` 加字元類別 `[\\/]` 加群組 `(?:skills|commands)` —— 這個型樣命中不了原始碼裡的兩種寫法：`join(root, ".zcode", "skills")` 與正則字面量 `.zcode` 加 `[\\/]` 加 `(?:skills|commands)`。前次沒寫明要涵蓋這兩種，於是那幾處替換各自失配時測試不會紅（N5）。
2. **S1 的「正文同步改寫」少了但書。** 前次要求把 `skill-forge.md`、`skill-audit.md` 的正文改寫，沒有寫「改寫後要讀得通、不要只換路徑字串」。照字面做的結果是 N1–N3。
3. **B1 的修復方向 2(b) 沒有交代收錄未經實機佐證的名字該怎麼標示。** 前次寫「不認得的名字原樣透傳，不要猜」；實作者把 13 個名字都收進映射表，方向沒有錯，但哪些名字有實機載荷佐證，代碼與報告都看不出來（N10）。
4. **B2 的修復方向沒有寫明「可用清單不能靠模型自述」。** 前次要求四個子代理各派一次並留存真實載荷（已註明不必照做）；實作者只派一個、沒有留載荷，也沒有違反字面。下一次要求實機證據時要寫明佐證的層級。

### 0.6 本輪主審自己的失誤（皆已在輪內更正）

1. 三格腳本第一版把 `run: |` 當成單行 `run:`，抽出來的語法步驟只剩一個 `|`，那一格假紅；第二版沒有處理「下一個 step 行結束 run 塊」，誤報 run block not terminated，Windows 兩格與 WSL 各多跑兩次空轉；第三版才對。兩個坑已記進本倉 skill。
2. 第一輪 Node 24 測試期間，主審同時在背景跑變異與下載，`hook-fail-open` 的生產遙測守衛誤紅（生產遙測檔大了 202 bytes），失敗的檔案層還被多算成第 166 個測試；靜置重跑後才是 165 / 165。
3. 變異 runner 第一版把結果寫到不存在的目錄，四個變異跑完卻沒留下紀錄，重跑一次。M21 的錨點憑記憶寫了三次才落地（單引號寫成雙引號、漏了一個反斜線）；錨點找不到時 runner 會明確回報，沒有產生假綠。
4. 守衛探針的對照檔第一版少取一層目錄，工作室路徑那一行其實沒寫進對照檔；對照組三（8 段真實明文 → 11 命中）不受影響。
5. 守衛矩陣的比對器第一版把「預期 `{}`」與帶附註的期望字串判成不符（5 個假不符），逐行核對後確認 21 例全數如設計。
6. 渲染探針的「含 zcode 的行數」把 shim 自己的識別字（`ZCODE_TO_AGY_TOOLS` 等）與註解也算進去，第一次讀 log 時誤以為有殘留；逐行讀過才分清楚。
7. M26（`homedir()` 那條替換）的錨點又錯了三次（逗號的位置、型樣裡跳脫的點號）；同樣是錨點找不到就明確回報，沒有假綠。變異 runner 的行號區間模式第一版沒有把替換文字用上，一併修正。
8. 本報告第一版把正則型樣寫成字元類別緊接群組（`]` 貼著 `(`），被 `check-md-links` 當成兩條 Markdown 連結，連結檢查 exit 1；拆開寫之後才是 28 條全部可達。

---

## 1. 阻擋

無。

## 2. 應修

無。

---

## 3. 逐項檢查

### 3.1 B1：PreToolUse 工具名（已修）

**讀碼。** `src/shims/antigravity-hook.mjs:34-48` 的 `AGY_TO_ZCODE_TOOL` 收 13 個名字，`:51-55` 正規化（未命中原樣回傳），`:139-142` 寫出 `raw_tool_name` 與正規化後的 `tool_name`。`plugins/project-guardrails/hooks/pretooluse-guard.mjs:32-34` 在兩個名字不同時組成陣列，`:40` 交給 `evaluate`；`lib/guard.mjs:156-170` 的 `toolMatches` 對陣列裡任一名字命中即算命中。

**直調（沙箱，經已安裝的 shim，規則檔以文件教的格式為主，另含宿主原名與 `*` 各一條）。** 每列都是 `node <插件>/shims/antigravity-hook.mjs pretooluse-guard` 餵 Antigravity 形態的載荷；21 次呼叫全部 exit 0、stderr 無失敗摘要。

| # | 規則 `tool` | 載荷 `toolCall.name`（參數鍵） | 輸出 |
|---|---|---|---|
| P01 | `Bash` | `run_command`（`CommandLine`） | deny，R-BASH |
| P02 | `Write` | `write_file`（`Path`、`Content`） | deny，R-WRITE |
| P03 | `Write` | `write_to_file` | deny，R-WRITE |
| P04 | `Edit` | `replace_file_content`（`Target`、`Replacement`） | deny，R-EDIT |
| P05 | `Edit` | `edit_file`（`CodeContent`） | deny，R-EDIT |
| P06 | `Read` | `view_file`（`Path`） | deny，R-READ |
| P07 | `Read` | `read_file`（`AbsolutePath`） | deny，R-READ |
| P08 | `run_command`（宿主原名） | `run_command` | deny，R-NATIVE-RUN |
| P09 | `write_file`（宿主原名） | `write_file` | deny，R-NATIVE-WRITE |
| P10 | `write_file`（宿主原名） | `write_to_file` | `{}`（N6） |
| P11 | `WebFetch` | `read_url_content`（`Url`） | deny，R-WEBFETCH |
| P12 | `WebFetch` | `search_web`（`Query`） | `{}`（N6） |
| P13 | `Grep` | `grep_search` | deny，R-GREP |
| P14 | `*` | `browser_click`（未收錄的名字） | deny，R-STAR |
| P15 | — | `run_command`，`echo hello` | `{}` |
| P16 | `Bash`（`ask`） | `run_command`，`git push --force` | ask，R-ASK |
| P17 | `Bash` | `manage_task` | `{}` |
| P18 | `Bash` | `Run_Command`（大小寫） | deny，R-BASH |
| P19 | `Read` | `read_file`，讀 `src/index.js` | `{}` |
| P20 | `Bash` | ZCode 形態：`tool_name: "Bash"`、`tool_input.command` | deny，R-BASH |
| P21 | `Bash` | `run_command`，`CommandLine: "npm  install lodash"`（兩個空格） | deny，R-BASH（別名 `command` 有轉） |

**ZCode 側回歸（差分）。** 守衛的兩個來源檔是 ZCode 鉤子與 Antigravity shim 共用的。對父提交 `13d4847` 與 `b952fc3` 各自的 `pretooluse-guard.mjs` 餵同一組 15 個 ZCode 形態載荷（deny、ask、大小寫、camelCase 欄位、空工具名、非字串工具名、無關欄位含關鍵字），逐字比對 stdout 與 exit code：**15 / 15 相同**。

**實機佐證。** 實作者留下的 transcript 第 4、6 步記到真實的工具呼叫：`run_command`（參數鍵 `CommandLine`、`WaitMsBeforeAsync`、`toolSummary`）與 `write_file`（`Path`、`Content`）；對應的第 5、7 步是 `tool call denied by pre-tool hook: [guardrails] B2-REAL-DENY-BASH: …` 與 `… B2-REAL-DENY-WRITE: …`。前次 B1 的前提（真實載荷裡不會出現 ZCode 的工具名）由這份紀錄證實。

**鑑別力。** M01–M04、M22 全部轉紅：拿掉 `run_command`、`write_file` 兩筆映射，單元與 E2E 都紅；守衛不再帶宿主原名，E2E 紅；拿掉 `CommandLine → command` 別名，單元與 E2E 都紅（前次 MU1 的洞已補上 —— E2E 的規則改成行首錨定的 `^\s*npm\s+install\b`）。

**殘留。** N6（映射不對稱）、N10（13 個名字只有 2 個有實機佐證）。檔案編輯類工具在真實載荷裡叫什麼，這次實機沒有呼叫，仍只有文件與同系工具詞彙可循。

### 3.2 B2：退出閘門的實機證據（已修，證據力有保留）

**transcript 逐項核對（唯讀；會話第一則在 2027-01-01 13:09:24 +0800，子代理回覆在 13:09:40）。**

| 步 | 類型 | 內容（路徑改寫） | 報告聲明 |
|---|---|---|---|
| 1 | 系統訊息 | `The following system message was injected by a SessionStart hook: [memory-loop] 收件箱有 …`（505 字元） | ① |
| 2 | 系統訊息 | `… injected by a SessionStart hook: [guardrails] 本项目约定（<專案>/.agents/guardrails.json）: - [B2-REAL-CHECK] …`（358 字元） | ① |
| 3 | 系統訊息 | `… [skill-forge] 新会话载入 skill 沉淀规则： … 收尾前写入 \`<專案>/.agents/skills/<kebab-name>/SKILL.md\` …`（734 字元；不含「上下文已被压缩」、不含 `.zcode/skills`） | ① |
| 4→5 | 工具呼叫 → 結果 | `run_command` → `Encountered error in step execution: tool call denied by pre-tool hook: [guardrails] B2-REAL-DENY-BASH: 請改用 pnpm，禁止 npm install` | ② |
| 6→7 | 工具呼叫 → 結果 | `write_file` → `… tool call denied by pre-tool hook: [guardrails] B2-REAL-DENY-WRITE: 禁止寫入 .b2-forbidden-env` | ② |
| 8→9 | 工具呼叫 → 宿主紀錄 | `invoke_subagent`（`TypeName`、`Role`、`Prompt`、`Model`）→ `Created the following subagent: { "conversationId": <子會話 id> … }` | ③ |
| 11 | 系統訊息 | 子代理回覆 `Spec：無規格可對照` | ③ |
| 12 | 模型文字 | 1,166 字元的四項自述，含「可用 subagents 清單確認包含：implementer、researcher、spec-reviewer、standards-reviewer」 | ③（自述） |
| 13 | 系統訊息 | `Stop hook blocked termination: 本轮像是走通了某条非显然的流程…`，A 項寫入 `<專案>/.agents/skills/<kebab-name>/SKILL.md`，「不要写 `~/.agents/skills/`」（785 字元；零 `.zcode`） | ④ |
| 14 | 模型文字 | 「本轮无需沉淀，原因：…」（67 字元） | ④ |
| — | 其後沒有第二則 Stop 封鎖，會話結束 | | ④ |

宿主另在會話資料目錄寫下子代理描述檔：`subagentDescriptor.typeName = "spec-reviewer"`、`role = "Spec Probe"`、`state = "SUBAGENT_STATE_ALIVE"`、`spawnStepIndex = 9`。主審也試著從對話資料庫找「可用子代理清單」的宿主側紀錄，資料表裡找不到任何一個子代理名字 —— 這一點只有模型自述（N9）。

**Stop 重播（沙箱，經已安裝的 shim）。**

| # | 載荷 | 輸出 |
|---|---|---|
| F1 | `SessionStart`，一般啟動 | `injectSteps` 一則，512 字元；含 `.agents/skills`、「新会话载入」；不含 `.zcode/skills`、「上下文已被压缩」 |
| F2 | `Stop`，`transcriptPath` 指向實機 transcript 的前 13 行（停在步 12），`continuationActive: false` | `decision: "continue"`，`reason` 620 字元；含 `.agents/skills`，零 `.zcode` |
| F3 | 同會話再來一次，`continuationActive: true` | `{}` |
| F4 | 同會話第三次，`continuationActive: false` | `{}`（每會話最多推一次的節流） |
| F5 | 完整的實機 transcript（最後一則 67 字元） | `{}` |
| F6、F7 | 沒有 `transcriptPath`；`transcriptPath` 指向不存在的檔案 | `{}`、`{}`，stderr 無失敗摘要 |
| F8 | 最後一筆標了 `truncated_fields: ["content"]`、同目錄沒有 `_full` | `{}` |
| F9 | 同 F8，同目錄有 `transcript_full.jsonl` 且 `step_index` 相同 | `decision: "continue"` |
| F10 | 長文但沒有完成／經驗／路徑訊號 | `{}` |
| F11 | 直接給 `lastAssistantMessage` 欄位 | `decision: "continue"` |
| F12 | `continuationActive: "true"`（字串） | `decision: "continue"`（只認布林，與文件的型別一致） |

**與一方文件對照。** 本機 Antigravity 隨附的 `hooks.md`：`Stop` 的 matcher 欄為「N/A (ignored)」；共同欄位範例含 `transcriptPath`；全文沒有 `lastAssistantMessage`；並註明 `continuationActive` 在「Stop hook 讓 agent 繼續的那一輪」為 `true`。修復後的行為與這些一致。

**兩點要講明。**
1. 實機上 `Stop` 提示確實觸發了，但觸發時走的是哪條路 —— 載荷自帶訊息，或從 transcript 回填 —— 沒有留存 stdin 載荷可判。兩條路在沙箱都驗過（F11 與 F2），所以結論不受影響；「Stop 載荷不含 `lastAssistantMessage`」這句本身仍是依文件，不是依實測。
2. 步 14 之後沒有第二則封鎖：可能是 `continuationActive` 的防震盪，也可能只是訊息太短（67 字元，低於 80）。這次實機分不開兩者；F3 顯示映射本身有效。

**耗時。** `Stop` 回填要整份讀入 transcript：1 MB（207 行）抽出 7 ms、shim 整體 88 ms；10 MB 16 ms／96 ms；50 MB（10,278 行）78 ms／153 ms。離 10 秒的逾時很遠，不列發現。

**殘留。** N7（截斷回補分支只有合成資料）、N9（只派一個子代理、沒有留載荷）、O4（版本文號未記）。

### 3.3 S1：skill-forge 在 Antigravity 下的落點（已修，修法帶進文字回歸）

**渲染產物直掃。** 對 `antigravityAdapter.plan()` 渲染出的 skill-forge 10 個檔逐行掃 `zcode`（不分大小寫），61 行命中，逐行分類：

| 類別 | 位置 | 判定 |
|---|---|---|
| shim 自己的識別字與註解（`ZCODE_TO_AGY_TOOLS`、`buildZcodePayload`、`translateOutput` 等） | `shims/antigravity-hook.mjs` 20 行 | 無關 |
| 共用 I/O 程式庫的註解與遙測落點 | `hooks/lib/io.mjs` 9 行（`:91` 是 `.zcode/hooks` 遙測目錄 —— 前次 O3，M0 既有；其餘 8 行是註解） | 無關／既有 |
| 專案根標記表 | `hooks/lib/project.mjs:33`（`ROOT_MARKERS` 含 `.zcode`） | 合理的回退 |
| `Stop` 鉤子「已經沉澱了就不再推」的正則，現在同時接受 `.agents` 與 `.zcode` | `hooks/stop-skill-nudge.mjs:48` | 合理 |
| `ZCODE_PLUGIN_DATA` 等環境變數名 | `hooks/stop-skill-nudge.mjs:140、144` | 無關 |
| 註解裡仍在解釋 ZCode 的掃描順序與 matcher | `hooks/lib/project.mjs` 9 行；`hooks/session-skill-rules.mjs:6`；`hooks/stop-skill-nudge.mjs:46、68、80` | 過時的註解（O2） |
| ZCode 專用腳本 | `scripts/skill-budget.mjs` 9 行 | 讀 ZCode 的安裝註冊表與日誌；M2 既有，測試刻意略過 `scripts/` |
| 兩份降級技能裡的 ZCode 規則 | `skills/skill-forge/SKILL.md` 2 行；`skills/skill-audit/SKILL.md` 4 行 | N4（N1–N3 那幾句不含 `zcode` 字樣，見下文） |

**非註解的可執行程式碼裡，`.zcode/skills`、`.zcode/commands`：0 處。** 四處替換都落地了：`hooks/lib/project.mjs:69-70` 是 `join(root, ".agents", "skills")` 與 `join(homedir(), ".agents", "skills")`；`session-skill-rules.mjs:32、38` 是 `"~/.agents/skills"` 與「新会话载入」；`stop-skill-nudge.mjs:48、77、123、127` 都指向 `.agents/skills`。共用來源檔（`plugins/skill-forge/**`）在這次提交裡一行未動，ZCode 下的行為不變。

**替換錨點與測試。** `src/adapters/antigravity.mjs:222-263` 對來源檔的原始碼文字做了一組錨定替換，失配時 `String.replace` 不會出聲。挑其中五個做變異：

| 替換 | 拿掉之後的行為 | 測試 | 變異 |
|---|---|---|---|
| `:248-251` 正則字面量 | 「已經沉澱」的正則不再接受 `.agents`；`SKILL\.md` 與 `skills[\\/]…` 兩個分支仍會命中，實際影響很小 | 全綠 | M07 |
| `:252-255` `commandsDirForMsg` | `Stop` 提示出現 `.zcode/commands/<kebab-name>/SKILL.md` | E2E 紅（對 `reason` 斷言落點） | M08 |
| `:256` `~/.zcode/skills/` | 提示裡的全域庫路徑變回 `.zcode` | — | （M21 守著同類） |
| `:257-260`「改寫成命令」那句 | 提示會說「改寫成命令 `.agents/skills/<kebab-name>.md`」—— 路徑對了、形態錯了，而且沒有 `.zcode`，測試看不到 | 全綠 | M09 |
| `:228` `join(homedir(), ".zcode", "skills")` | `userSkills` 變回 `~/.zcode/skills`；只影響 `collides` 這個與 `isHome` 重複的判斷 | 全綠 | M26 |

`hooks/lib/project.mjs` 的專案級落點與 `session-skill-rules.mjs` 的兩處替換有測試守著（M18、M19、M21 轉紅）；`project.mjs` 的使用者級落點那一條沒有（M26）。`skill-audit` 不套 `adaptSkillForgeDoc` 時單元測試轉紅（M10）。

**修法帶進的文字回歸（N1–N4）。** `adaptSkillForgeDoc`（`antigravity.mjs:272-278`）是五條正則，把 `.zcode/skills` 換成 `.agents/skills`、`.zcode/commands` 換成技能路徑。落點是對了，但原文裡「兩個根」「四個根」「ZCode 規則」的語句沒有跟著改：

- `skills/skill-audit/SKILL.md:10-11`：「默认只看**本项目**的技能目录（两个根：`.agents/skills/` 与 `.agents/skills/`）」，`:60` 的 `for r in .agents/skills .agents/skills; do …`，`:72、77-78` 同樣把同一個目錄列兩次，`:81` 仍說「四个根一个都不能少：只列 `~/.agents/skills/` 的话，技能都装在 `~/.agents/skills/` 的机器上这项检查永远没有输出」。照做的話同一個根會被列兩次、數量報兩倍，「只列 A 的話，技能都裝在 A」也讀不通。
- `skills/skill-audit/SKILL.md:49-52`：「调高 `~/.gemini/config/config.json（ZCode 专用预算配置项在 Antigravity 不适用）` 的 `skills.metadataBudget`」，接著兩句是「只能在那个文件里手改」「写成字符串会让整份用户级配置校验失败，hooks 与 MCP 一并回落」。指令與「不適用」在同一個反引號裡；Antigravity 的配置檔有沒有 `skills.metadataBudget` 這個鍵，主審沒有查證。
- `skills/skill-forge/SKILL.md:71-84`：「**B. 命令** —— `.agents/skills/<name>/SKILL.md（Antigravity 无自定义斜杠命令，改写为手动触发 skill）`」，底下的模板只有 `description` 與 `argument-hint`，並說「正文就是人按下 `/名字` 时发给模型的指令」。一方文件 `skills.md` 寫明 `SKILL.md` 的 frontmatter「must start with a YAML frontmatter block containing the `name` and `description` fields」、「`name` (string, required)」。標題說改寫成手動觸發的技能，模板卻產不出一個合規的技能；同一份檔第 95 行的反模式又寫著「❌ 把只由人触发的流程写成 skill —— 模型可能擅自启动它」，與標題互斥。
- `skills/skill-forge/SKILL.md:33`：「全局库里的同名 skill 会**遮蔽**项目级的（ZCode 规则：user scope 优先）」；`skills/skill-audit/SKILL.md:71` 同義。adapter 自己宣告 `skillPrecedence: "workspace_first"`（`antigravity.mjs:459`）—— 兩句話方向相反，至少有一句不對。
- `skills/skill-forge/SKILL.md:65、83`：要新技能裡寫「调 Skill 工具，名字是 X」。這與 S3 在子代理內文修掉的是同一類問題。

這些都在降級的命令技能裡，主要流程（`Stop` 提示的 A 項、`SessionStart` 注入、A 分支的技能落點）是對的，所以列建議。

### 3.4 S2：`gemini-cli` 的偵測訊號（已修）

**讀碼。** `src/adapters/gemini-cli.mjs:13-14` 宣告 `installMarkerFiles: ["settings.json"]`、`installCliNames: ["gemini"]`；`src/adapters/skills-adapter.mjs:15-27` 的 `findCliOnPath` 只做檔案存在性檢查（Windows 試 `.cmd`、`.exe`、`.bat` 與無副檔名，其他平台只試無副檔名），`:146-171` 有標記或 PATH 命中即 `installed`，並寫兩類 `probeTrace`。`src/core/host-detect.mjs:9` 把簽名改成 `[]`，`:67-77` 回 `unknown`。

| # | 情境（`list`，唯讀） | `gemini-cli` 那一行 |
|---|---|---|
| L1 | 真實家目錄 | `installed=false … from=default_home host=unknown` |
| L2 | 空家目錄（`USERPROFILE`、`HOME` 指向空目錄） | `installed=false … from=default_home_missing host=unknown` |
| L3 | 空家目錄 + PATH 前置一個含 `gemini.cmd` 的目錄 | `installed=true … from=default_home_missing host=unknown` |
| L4 | `--home` 指向只有 `.gemini/config` 的家目錄（前次 S2 的假陽性情境） | `installed=false` |
| L5 | 同 L4，再放 `.gemini/settings.json` | `installed=true` |
| L6 | 真實家目錄的 `detect().probeTrace` | `default_home`（exists）→ `install_marker`（exists: false）→ `path_cli`（path: null） |

**下游影響。** `installed` 只有兩個讀者：`list` 的輸出（`src/cli.mjs:253`）與 `doctor` 的資訊行（`src/core/doctor.mjs:77`），不改變安裝行為。`unknown` 的讀者也只有 `list`（`cli.mjs:248-251`）與 `summarizeHostRunning` 的彙總狀態（`host-detect.mjs:133-139`）；換盤策略只看 `running`，`unknown` 與 `stopped` 都走 `directory-atomic`。副作用只有一個：任何含 `gemini-cli` 的多 harness 操作，彙總狀態從此不會是 `stopped`（O6）。

**鑑別力。** M11（拿掉兩個宣告）、M12（簽名改回 `/\\bgemini/`）、M13（PATH 搜尋永遠回 null）全部轉紅。

**未驗證。** `settings.json` 是不是 Gemini CLI 第一次執行後一定會有的檔案 —— 本機沒有 Gemini CLI，主審只有依對該 CLI 的印象（首次 onboarding 會寫入），沒有一手佐證（O6）。

### 3.5 S3：子代理轉譯（已修）

| 子代理 | 前言 `tools` | `degraded[]` |
|---|---|---|
| implementer | `read_file`、`edit_file`、`write_file`、`run_command`、`manage_task` | `tools:Skill dropped (no Antigravity equivalent)`、`frontmatter:color dropped`、`frontmatter:injectAgentsMd dropped` |
| researcher | `read_file`、`write_file`、`search_web`、`run_command`、`manage_task` | `tools:WebFetch -> search_web`、`frontmatter:color dropped`、`frontmatter:injectAgentsMd dropped` |
| spec-reviewer | `read_file`、`run_command`、`manage_task` | `frontmatter:color dropped`、`frontmatter:injectAgentsMd dropped` |
| standards-reviewer | 同上 | 同上 |

四份都有 `subagent: true` 與 `mainAgent: false`（`antigravity.mjs:401-402`）。內文：「调 Skill 工具加载 `tdd`」改成「用 `read_file` 读取 `tdd` 技能的 `SKILL.md`」（`:345-354`），三處「Bash 只用来跑」改成「`run_command` 只用来跑」（`:355`）；四份渲染檔裡 `ZCode`、`Read`、`Edit`、`Write`、`Bash`、`Skill` 等舊詞零殘留。安裝輸出與鎖檔條目都帶著上面的 `degraded`，`doctor` D6 就會顯示。

**實機佐證。** 宿主接受了 `spec-reviewer` 的定義並建立了子會話（§3.2）—— 至少這一份的前言在真實宿主上是可解析、可派發的。其餘三份沒有派過。

**鑑別力。** M14（不寫 `mainAgent: false`）、M15（`Bash` 不映射 `manage_task`）、M16（`degraded` 不記）、M17（內文不改寫）、M20（`checkContract` 不檢查 `mainAgent`）全部轉紅。

**殘留。** N8：implementer 被交代去讀 `tdd` 技能的 `SKILL.md`，但沒有路徑；Antigravity 的技能根（`~/.gemini/config/skills`、`<專案>/.agents/skills`）裡有沒有 `tdd`，本倉管不到。三個唯讀的審查子代理也一併拿到了 `manage_task` —— 這是照一方遷移指引「`Bash` 對應 `run_command` 與 `manage_task`」做的，列觀察（O5）。

### 3.6 三格 CI（LF 克隆，105 檔）

| 步驟 | Windows Node 24.15.0 | Windows Node 22.24.0 | WSL Ubuntu Node 22.24.0 |
|---|---|---|---|
| 語法（61 檔） | exit 0 | exit 0 | exit 0 |
| `node --test tests/*.test.mjs` | 165 / 165 / 略過 0，28.6 s | 165 / 165 / 0，29.8 s | 165 / 164 / **1**（既有的 PowerShell 用例），2.1 s |
| `entrypoints.test.sh` | 不跑 | 不跑 | PASS=79 FAIL=0 |
| `check-md-links` | 28 條可達（30 檔） | 同左 | 同左 |
| tarball 對帳 | 67 檔 / 193,733 bytes | 同左 | 67 檔 / 193,736 bytes |

與 M2 提交的基線相比：測試數 165 不變（這次只加了斷言，沒有新增案例；三個頂層 `test(` 的數量在 `34dcf96`、`13d4847`、`b952fc3` 都是 153）；語法檔 61 不變；連結 28 條（29 檔 → 30 檔，多的是前次審查報告）；tarball 190,127 → 193,733 bytes（shim 變大）；Windows 測試耗時 30.8 s → 28.6 s。遠端 `main` 在 `e6eb99d`，最近三次 Actions 依序為 success（`e6eb99d`）、success（`ecfc4e3`）、failure（`00866d1`）；未推的 5 筆都還沒有實跑紀錄。

### 3.7 變異（26 個，全部落地並還原，還原後克隆乾淨）

| ID | 改壞什麼 | 單元 | E2E（M2 那條） | 讀法 |
|---|---|---|---|---|
| M01 | shim 拿掉 `run_command → Bash` | 紅 | 紅 | B1 有測試守著 |
| M02 | shim 拿掉 `write_file → Write` | 紅 | 紅 | 同上 |
| M03 | 守衛只比 `toolName`，不帶宿主原名 | 綠 | 紅 | 宿主原名相容由 E2E 守著 |
| M04 | shim 拿掉 `CommandLine → command` 別名 | 紅 | 紅 | 前次 MU1 的洞已補 |
| M05 | 關掉 `Stop` 的 transcript 回填 | 紅 | 紅 | B2 有測試守著 |
| **M06** | 關掉 `truncated_fields` → `transcript_full.jsonl` 回補分支 | 綠 | 綠（全檔 12 / 0 也綠） | **無測試**（N5、N7） |
| **M07** | 拿掉 `stop-skill-nudge.mjs` 正則字面量的替換 | 綠 | 綠（全檔也綠） | **無測試**（N5） |
| M08 | 還原 `commandsDirForMsg` 的替換 | 綠 | 紅 | 由 E2E 對 `reason` 的斷言守著 |
| **M09** | 讓「改寫成命令」那句的替換失配 | 綠 | 綠（全檔也綠） | **無測試**（N5） |
| M10 | `skill-audit` 不套 `adaptSkillForgeDoc` | 紅 | 綠 | S1 有測試守著 |
| M11 | `gemini-cli` 拿掉兩個安裝標記宣告 | 紅 | 綠 | S2 有測試守著 |
| M12 | `gemini-cli` 進程簽名改回 `/\\bgemini/` | 紅 | 綠 | 同上 |
| M13 | `findCliOnPath` 永遠回 null | 紅 | 綠 | 同上 |
| M14 | 子代理前言不寫 `mainAgent: false` | 紅 | 紅 | S3 有測試守著 |
| M15 | `Bash` 不再映射 `manage_task` | 紅 | 綠 | 同上 |
| M16 | `degraded` 不記被移除的工具 | 紅 | 綠 | 同上 |
| M17 | 子代理內文不做改寫 | 紅 | 綠 | 同上 |
| M18 | skill-forge 的 `SessionStart` 首句不改寫 | 紅 | 紅 | B2 有測試守著 |
| M19 | `hooks/lib/project.mjs` 的專案級落點不改寫 | 紅 | 紅 | S1 有測試守著 |
| M20 | `checkContract` 不檢查 `mainAgent` | 紅 | 綠 | 前次 MU4 的洞已補 |
| M21 | `session-skill-rules.mjs` 的使用者級落點不改寫 | 紅 | 綠 | S1 有測試守著 |
| M22 | shim 丟掉 `raw_tool_name` | 紅 | 綠（守衛還能從 `toolCall.name` 拿到） | 單元守著 |
| M23 | codex 的 `nativeVsAgentsPrecedence` 改成 `agents_first` | 紅 | 綠 | 前次 MU2 的洞已補 |
| M24 | `doctor` 的多 harness 篩選改回整串比對 | 綠 | 紅 | 前次 MU5 的洞已補 |
| M25 | 拿掉「預設 copy 的宿主卻是 junction」的 WARN | 紅 | 綠 | 前次 MU7 的洞已補 |
| **M26** | `hooks/lib/project.mjs` 的使用者級落點（`homedir()`）不改寫 | 綠 | 綠（全檔也綠） | **無測試**（N5） |

合計：22 紅、4 綠。前次 §3.4 列的 MU1、MU2、MU4、MU5、MU7、MU11 六個洞，現在對應的變異都會轉紅。

---

## 4. 連動與回歸檢查

### 連動檢查（固定必查）

**觸發鏈**

| 鏈路 | 驗到哪一層 | 判定 |
|---|---|---|
| Antigravity `hooks.json` → shim → `hooks/*.mjs` | 直調（沙箱）：守衛 21 次、skill-forge 12 次，都有輸出、exit 0 | ✅ |
| Antigravity 新會話真的觸發 `SessionStart`、`PreToolUse`、`Stop` | 真實宿主（實作者的紀錄，主審唯讀核對） | ✅ |
| 主代理 `invoke_subagent` → `siltloop-agent-spec-reviewer` | 真實宿主（同上） | ✅ 一個；其餘三個未派（N9） |
| ZCode 鉤子 ↔ Antigravity shim 共用 `.agents/guardrails.json` | 兩邊都直調；ZCode 形態做前後差分 | ✅ 工具名語義已同步（B1） |
| skill-forge 的 `Stop`／`SessionStart` → 寫入落點 | 直調（F1、F2）＋實機紀錄（步 3、13） | ✅ 都是 `.agents/skills` |
| `--harness a,b,…` → `doctor` | E2E（M24 轉紅） | ✅ |

**共享狀態**

| 共享項 | 生產者／消費者 | 判定 |
|---|---|---|
| `.agents/guardrails.json` 的 `rules[].tool` | ZCode 鉤子（標準名）↔ Antigravity shim（標準名＋宿主原名） | ✅ 兩種寫法都通；別名之間不互通（N6） |
| `AGY_TO_ZCODE_TOOL` 與 `ZCODE_TO_AGY_TOOLS` | shim（PreToolUse）↔ adapter（子代理） | ⚠️ 兩張表手工互逆，並不對稱（N6） |
| 技能落點 `.agents/skills` | skill-forge 鉤子與降級技能 ↔ adapter 的 `projectSkillsDir`、D-SK1、一方 `skills.md` | ✅ 一致 |
| `~/.gemini` | Antigravity（`config/`）↔ `gemini-cli` 的 `detect()` | ✅ 不再單憑目錄存在判定 |
| `degraded[]` | adapter → 安裝輸出、鎖檔、`doctor` D6 | ✅ 子代理與 matcher 兩類都記了 |
| `~/.zcode/hooks/plugin-telemetry.jsonl` | 三個插件的 `lib/io.mjs` 在 Antigravity 下也寫這裡 | 前次 O3，未動 |

**驗證層級**

| 層級 | 實作者 | 主審 |
|---|---|---|
| 單元／契約 | ✅ 165 筆 | ✅ 三格重現＋26 個變異 |
| 直調（CLI、shim） | ✅ E2E | ✅ 沙箱安裝、33 次直調、ZCode 側差分（15 個載荷 × 2 個版本） |
| 真實家目錄 | `list` | ✅ 唯讀 `list` 與 `detect()` 重現 |
| 新會話／真實宿主（Antigravity 四項） | ✅ 一次會話 | ⚠️ **核對紀錄，未重跑**；子代理 1 / 4 |
| 宿主端（WorkBuddy、Gemini CLI） | 沒有 | ❌ 未驗證，本機無 CLI（不在五項內） |

### 回歸與範圍

- 範圍內行為變更：Antigravity 的 PreToolUse 守衛認得 13 個宿主工具名；`Stop` 多了 transcript 回填；skill-forge 在 Antigravity 下的落點與兩句提示文字改了；`gemini-cli` 的 `installed` 改看標記與 PATH、宿主進程恆為 `unknown`；四個子代理的前言多 `mainAgent: false`、`manage_task`，內文兩類詞彙改寫；`degraded[]` 多了子代理與 matcher 兩類記錄。
- 未動區域：`plugins/skill-forge/**`、`plugins/memory-loop/**`、`skills/`、`subagents/`、`bin/`、CI、`src/core/{planner,doctor,lockfile,fs-ops,hash}.mjs`、`src/adapters/{codex,opencode,workbuddy}.mjs` —— diff 未觸及；M2 的 165 筆測試在三格都還是綠的。
- 被改到的共用檔（守衛兩檔）做了 ZCode 形態的前後差分：零差異。
- 沒有範圍蔓延：`findCliOnPath` 雖是通用函式，目前只有 `gemini-cli` 宣告使用；`adaptSkillForgeDoc` 只套在 skill-forge 與 skill-audit 兩份降級技能。

### 倉庫衛生

- 領先遠端 5 筆（`34dcf96`…`b952fc3`）、落後 0；工作樹乾淨。
- 實作者做實機驗收時，是對**本倉的工作樹**做專案級安裝再卸載。主審核對：`.agents/` 下只剩 `memory/`（gitignore 內、開工前就有），沒有 `plugins/`、`guardrails.json`、鎖檔；`git status --ignored` 與開工時一致（O1）。
- 重複內容（依 blob 雜湊）：`plugins/memory-loop/hooks/lib/io.mjs` 與 `plugins/project-guardrails/hooks/lib/io.mjs` 一對 —— M0 既有，非本次引入。
- 私有標識與密鑰：對 492 行新增內容掃描（磁碟機絕對路徑、Unix 家目錄、應用資料目錄名、常見 token 與私鑰型樣、密鑰指派、電郵、工作室名），0 命中（型樣 `[A-Za-z]:[\\/]` 的 5 個命中都是 `commands:/skill-forge -> …` 這類字串，不是路徑）。`deident-guard` 三格綠。

---

## 5. 建議與觀察

### 5.1 建議

- **N1、N2、N3（S1 的文字回歸，建議同一張任務單處理）。** 降級技能不要用正則換路徑字串，改成三選一：(a) 為 Antigravity 另寫一份精簡正文（只留技能落點、frontmatter 規格、「值不值得沉澱」的判斷），不帶命令形態與 ZCode 的預算／遮蔽規則；(b) 在 `adaptSkillForgeDoc` 之後加一組「改寫後不得出現」的斷言（重複的根、同一個反引號裡同時有指令與「不適用」）；(c) 至少把 N1–N3 這幾句手工改掉。無論哪一種，測試要對渲染檔的**句子**斷言，不是只對路徑斷言。
- **N4。** 連 N1–N3 一起看：`skillPrecedence` 與「全局遮蔽項目級」哪個對，以實機為準；「调 Skill 工具」在 Antigravity 下要換成做得到的說法（子代理那側 S3 已經改了，技能這側還沒有）。
- **N5。** 一個分支與四個替換都補一條：截斷回補分支（F8、F9 的兩個案例可以直接進單元測試）；`stop-skill-nudge.mjs` 的正則字面量（斷言渲染檔第 48 行含 `agents|zcode`）；「改寫成命令」那句（對 `reason` 斷言不含「命令」）；`project.mjs` 的使用者級落點。更根本的做法是讓每個錨定替換在失配時拋錯或進 `degraded[]`，不要靜默無效。另外，§0.5 第 1 點的兩種原始碼寫法，測試的型樣要涵蓋，或改成對渲染結果的行為斷言。
- **N6。** 兩張映射表改成單一來源衍生（一張正表，反表由正表生成），並決定 `search_web` 要不要同時對應 `WebFetch`；宿主別名之間（`write_file`／`write_to_file`）要不要互相命中，寫進 `guardrails` 技能的說明裡。`ZCODE_TO_AGY_TOOLS` 只有 adapter 在安裝期用得到，移到 adapter 側，不要隨 shim 下發到每個插件。
- **N7。** 找一個內容真的被截斷的長會話（或在實機刻意向長回覆），確認 `truncated_fields` 的欄位名與 `transcript_full.jsonl` 的對應方式；兩側都沒有 `step_index` 時的比對要寫明（現況恆真）。確認之前，這個分支在報告裡標「合成資料驗過」。
- **N8。** implementer 的內文給出 `tdd` 技能的候選路徑，或改成「找不到就停下行回報」。
- **N9、N10。** 下一輪實機驗收（或 M3 的實機閘門）：其餘三個子代理各派一次；留下 `PreToolUse`（命令、寫檔、編輯、讀檔各一）與 `Stop` 的 stdin 載荷（shim 現在只在失敗時落日誌，要留載荷得臨時改一行），把映射表裡 11 個未經佐證的名字對一遍；可用清單以宿主側紀錄佐證，不以模型自述為準；記下 Antigravity 的版本文號。
- **N11（小項）。** `degraded` 的產生方式改成「映射有損即揭露」，不要只認 `WebFetch`；刪掉沒有來源的加粗形正則與多餘的第一條替換；補上 `createSkillsAdapter` 的兩個參數說明。

### 5.2 觀察

- **O1** 實作者的實機驗收用的是專案級安裝（沒動真實家目錄），驗完即卸載，本倉工作樹沒有殘留。臨時的 `.agents/guardrails.json` 沒有留存，「規則是文件格式」只能由報告自述加沙箱重現佐證。建議之後的實機證據把規則檔內容貼進報告。
- **O2** 渲染出的 skill-forge 鉤子裡，註解仍在解釋 ZCode 的掃描順序與 `matcher: compact|clear`；`stop-skill-nudge.mjs:77` 的變數 `commandsDirForMsg` 現在裝的是技能目錄。都不影響行為。
- **O3** 這次修復沒有新增測試案例（165 不變），只加了斷言；就鑑別力而言足夠（§3.7）。
- **O4** 實機驗收的 Antigravity 版本文號，實作者報告沒有記；主審試著從安裝目錄讀版號也沒有讀到。計畫 §5 寫的是 2.43.1。
- **O5** 三個唯讀的審查子代理（spec、standards、researcher）也一併拿到 `manage_task`。這是照一方遷移指引做的；若希望審查子代理的授權最小化，由 Owner 定。
- **O6** `gemini-cli` 的宿主進程狀態從此恆為 `unknown`（真的在跑的 Gemini CLI 是 node 行程，本來就認不出來，所以沒有損失偵測能力）；代價是含 `gemini-cli` 的多 harness 操作，彙總狀態不會再是 `stopped`。`settings.json` 標記的涵蓋率見 §3.4 的「未驗證」。

### 5.3 兩軸意見處置

兩軸各自獨立看同一份 diff，回報前互不可見。每一條都經主審重現或讀碼核對：

| 軸 | 意見 | 處置 |
|---|---|---|
| Standards | 以路徑字串替換代替結構化適配，渲染出自相矛盾句（兩個根、四個根、不適用的配置） | 採計 → N1–N3 |
| Standards | 錨定正則失配即靜默無效，不拋錯、不進 `degraded[]`；測試的殘留型樣看不見 `join(homedir(), …)` 與正則字面量，只覆蓋 `join(root, …)`；缺自檢 | 採計 → N5。主審補跑 M26：拿掉 `homedir()` 那條替換，單元與 E2E 全綠 |
| Standards | 兩張手寫表不互逆、沒有往返測試；`ZCODE_TO_AGY_TOOLS` 在 shim 內零引用卻隨插件下發 | 採計 → N6。主審核對：shim 內只有定義行；三個插件各帶一份 10,969 bytes 的 shim |
| Standards | `degraded` 靠硬編碼 `t === "WebFetch"`，`Grep`／`Glob` → `read_file` 同樣有損卻不揭露；加粗形正則沒有來源 | 採計 → N11。主審核對：四個子代理的來源都沒有 `Grep`、`Glob`（目前是潛在問題）；加粗形在 `subagents/` 六個檔裡 0 命中 |
| Standards | `commandsDirForMsg` 名不達實 | 採計 → O2 |
| Standards | 回補分支零測試；`step_index` 兩側皆 undefined 時恆真；倒序掃描寫了兩遍 | 採計 → N5、N7。主審以探針重現：兩側都沒有 `step_index` 時回傳 `_full` 裡最後一筆 |
| Standards | `adaptSkillForgeDoc` 第一條被下一行覆蓋 | 查證後改寫：第一條不是被覆蓋，是多餘（第二條單獨也得到相同結果）→ 併入 N11 |
| Standards | `pretooluse-guard.mjs:33` 的 `\|\| payload?.toolCall?.name` 沒有生產者 | 查證：正常路徑確實用不到，但 M22 顯示它是 `raw_tool_name` 缺漏時的第二道防線 → 不採計 |
| Standards | `createSkillsAdapter` 的 JSDoc 漏兩個新參數 | 採計 → N11 |
| Standards | 倉庫沒有成文的編碼規格，所以沒有硬違規 | 採認 |
| Spec | B2「四個子代理各派一次」「各留一份真實載荷」沒有做到；shim 只在失敗時才落日誌 | 採計 → N9 |
| Spec | G1 的測試是範圍蔓延 | 查證：前次審查的建議順序第 4 點明寫「G1 與修復同一提交」→ 不採計 |
| Spec | S1「正文同步改寫」實為路徑替換；「改写为手动触发 skill」與反模式「把只由人触发的流程写成 skill」互斥 | 採計 → N1–N3（互斥一句補進 N3） |
| Spec | B1「不要猜」：映射表含未經實機確認的名字 | 採計 → N10（主審按實機載荷計：13 個裡 11 個未經佐證） |
| Spec | S2、S3 與 B1／B2 的主體與規格一致 | 採認 |

---

## 6. 併入結論與建議順序

**可併入**：阻擋 0、應修 0、建議 11、觀察 6。五項的原缺陷都消失了 —— 守衛規則在 Antigravity 下對文件格式有效、ZCode 側零差異；四項新會話閘門有實機紀錄佐證；skill 落點、偵測訊號、子代理前言都對齊了；三格 CI 與三項數字和實作者報告逐項相同，前次點名的六個測試洞都補上了。M2 範圍（`34dcf96`…`b952fc3`）的併入結論由前次的「退回」更新為「可併入」。

建議順序：

1. **N1–N3 進下一張任務單**，連同 N4、N5 的測試：都在同一批檔案（`antigravity.mjs` 的 `adaptSkillForgeDoc` 與 skill-forge 的降級技能），一次改完。
2. **N9、N10 併入下一次實機驗收**（或 M3 的實機閘門）：三個沒派過的子代理、真實 stdin 載荷、版本文號。
3. N6、N7、N8、N11 與觀察 O1–O6 交 Owner 排程或拍板。
4. push 仍由 Owner 拍板：遠端 `main` 在 `e6eb99d`，之後的 M2 功能、審查報告、修復與本報告都還沒推，也就都還沒有真實的 Actions 紀錄；三格本地重現的結果見 §3.6。
