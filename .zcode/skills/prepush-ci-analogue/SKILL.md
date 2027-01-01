---
name: prepush-ci-analogue
description: 触发：CI 模拟、push 前验证、审查要重跑 CI、复审／修复复核、skipped 计数、Ubuntu 腿、Node 22、守卫测试有没有洞、变异、Antigravity 插件／钩子／子代理产物的一方文件对照与已安装 shim 直调、热更新／文件锁（EPERM／EBUSY）的真实句柄验证、提交历史里有没有残留、历史重写后核树等价。siltloop 的提交未 push 而要拿「GitHub CI 会不会绿」的证据，或要复审一笔修复提交时用：仓库外临时克隆里本地复现 ci.yml 三格矩阵（Windows + Node 24/22、WSL Ubuntu + Node 22），暴露跳过的测试、做变异、验证 tarball 安装态，复审时探守卫范围、沙箱走迁移路径、逐提交扫历史。
when_to_use: 审查或实现需要「双平台 CI 全绿」的退出门槛证据而 workflow run 还不存在（提交未 push）时；或复审修复提交、要验证「修好了且没引入新问题」时；或要审含文件锁、热更新、宿主运行检测的改动，需要真实句柄而不是假 ops 的证据时；或要审把插件、钩子、子代理渲染到 Antigravity 的改动，需要一方文件与已安装 shim 直调的证据时。
metadata:
  author: agent
  version: 1.9.0
---

# push 前的 CI 本地模拟

提交没 push 就没有 workflow run。门槛却往往写着「Ubuntu + Windows CI 全绿」。做法不是读 `ci.yml` 点头，而是在仓库外把它真的跑一遍，并专门看**哪些测试没跑**。

## 1. 先克隆到仓库外，别在原工作树跑

本机 `core.autocrlf=true`，而 `.gitattributes` 是 `* text=auto eol=lf`。旧工作树会混着 CRLF（M0 时 51 档是 CRLF），CI 与使用者拿到的是纯 LF —— 字节不同，哈希与包体积都不同（同一提交 `npm pack`：170.8 kB 对 169.6 kB）。

```bash
git clone "file:///<本仓绝对路径>" "$TMP/fresh"
git -C "$TMP/fresh" ls-files --eol | awk '{print $1,$2}' | sort | uniq -c   # 期望只有 i/lf w/lf
```

## 2. 三格矩阵怎么凑齐

| CI 格 | 本地替代 | 备注 |
|---|---|---|
| `windows-latest` + Node 24 | 本机 node | |
| `windows-latest` + Node 22 | 官方 win-x64 zip → 校验 `SHASUMS256.txt` → 解压到独立目录 → `PATH=<目录>:$PATH` | 取 `https://nodejs.org/dist/latest-v22.x/`。**目录必须是 POSIX 路径**（`cygpath -u`）：给「盘符加正斜线」那种 Windows 样式路径会被静默忽略，这一格会悄悄落回原来的 node。**前置时冒号不能少**：`PATH="<目录>:$PATH"`，写成 `PATH="<目录>$PATH"` 同样静默落回。每格开头断言 `node -v`，不是 22 就中止 |
| `ubuntu-latest` + Node 22 | WSL Ubuntu 里克隆到 ext4（`/tmp`），`HOME` 指向隔离目录 | WSL 默认没有 node，同样下载 linux-x64 tar.xz 并 `sha256sum -c`。解压出来的目录带版本号（`node-v22.x.y-linux-x64`），用 `ls -d …/node-v22*-linux-x64/bin` 取，别写死 |

环境变量照 CI 设：`PLUGIN_TELEMETRY=off CI=1`。每一步按 `ci.yml` 里该步骤的 **run 块原文**执行；语法步骤要用 `bash --noprofile --norc -eo pipefail -c "<原文>"` —— 这是 GitHub 对 `shell: bash` 的实际调用方式，少了 `-e` 就算 `node --check` 失败也不红。

run 块别手抄：按步骤名从 `ci.yml` 抽出来存成脚本再跑（抽取命令写在脚本文件里，别写在命令文本里）。`run:` 有两种写法 —— `run: |` 的多行块与 `run: node --test …` 的单行 —— 抽取脚本两种都要认；只认前者时，除语法步骤外的四步都会报 run block not found。还有两个坑：**判 `run: |` 要排在单行 `run:` 之前**（`run: |` 也匹配 `run: (.+)`，抽出来只剩一个 `|`，语法步骤假红）；**下一个 `- name:` 行会结束还没关闭的 run 块**，要先清掉 in-run 旗标再换步，否则误报 run block not terminated。抽完断言「带 run 块的步骤恰好 5 个」。在 node 里调 npm 必须走 shell 字符串（`execSync("npm pack --dry-run --json")`）；`execFileSync("npm", …)` 在 Windows 上 ENOENT，因为 npm 实际是 `npm.cmd`。

两格 Windows 共用同一个克隆，必须**先后**跑；WSL 用自己的克隆，可以并行。变异会弄脏克隆，永远排在最后，且用单独的克隆 —— 探针如果从同一个克隆 `import` 源码，变异进行中会被带偏。

## 3. 基线（2027-01-01，仅作比对用，改了测试就重测）

最新基线是 M3 修复提交 `5f1bda6`（2027-01-01 17:02–17:08 +0800；LF 克隆 108 档）。远端 `main` 在 2027-01-01 傍晚核对时停在 `4a254b4`（M2 功能、两份 M2 审查报告、修复与其后的 skill 修订都已在远端），该提交的 Actions 结果是 success；未推的笔数以 `git log origin/main..HEAD` 为准，别记在文档里 —— 先查 `/actions/runs?per_page=10` 的 `head_sha` 与 `conclusion`，别再假设「从未实跑」；只有未推的提交才需要本地模拟。

| 步骤 | Windows Node 24.15.0 | Windows Node 22.24.0 | WSL Ubuntu Node 22.24.0 |
|---|---|---|---|
| 语法（62 档） | exit 0 | exit 0 | exit 0 |
| `node --test tests/*.test.mjs` | 171 / 171 / skipped 0，29.0 s | 171 / 171 / 0，29.5 s | 171 / 170 / **1**（PowerShell），2.0 s |
| `entrypoints.test.sh`（只在 Linux 跑） | 不跑 | 不跑 | PASS=79 FAIL=0 |
| `check-md-links`（默认集） | 28 条可达（32 档） | 同左 | 同左 |
| tarball 对账 | 68 档 / 201,729 bytes | 同左 | 68 档 / 201,733 bytes |

历史数字（依次是 M0 `16bcf11` → `cb40f1d` → M0 终审 `875dbee` → M1 `5666ab0` → M1 修复 `7b992d5` → M2 `34dcf96` → M2 修复 `b952fc3` → M3 `399d643` → M3 修复 `5f1bda6`）：测试 135 → 138 → 151 → 161 → 163 → 165 → 165 → 170 → 171；连结 9 → 18 → 19 → 28 → 28 → 28 → 28 → 28 → 28；WSL 跳过 8 → 1 → 1 → 1 → 1 → 1 → 1 → 1 → 1；Windows 测试耗时 7.4 s → 20.7 s → 30.8 s → 28.6 s → 33.4 s → 29.5 s（M3 修复只多一个 e2e 案例、改写既有的单元案例，连结的档案数 31 → 32 是多了 M3 审查报告；M3 的 e2e 多了一次 antigravity＋zcode 同装、三次 doctor、两次 update；写入前探测宿主后，e2e 每次都真的呼叫 `tasklist`，单次约 400 ms；M2 的 e2e 又多了五家同装与几次 shim 实跑；M2 修复只加断言、没加案例，连结的档案数 29 → 30 是多了审查报告）。重写前的旧哈希（`d083722`、`dd81a12` 等）不在 `main` 上，只存在于本机 reflog，别再引用。

## 4. 看跳过，不只看绿

Windows 上把家目录指空再跑单个测试档，看到的就是全新 runner 的样子：

```bash
USERPROFILE="$(cygpath -w "$TMP/empty-home")" HOME="$TMP/empty-home" node --test tests/entrypoints.test.mjs
```

M0 时 `tests/entrypoints.test.mjs` 的 7 条跨侧 Python 用例只认**家目录里已安装**的 doc-protocol，CI 上恒跳过；`cb40f1d`（重写前为 `dd81a12`）改指随包的 `skills/doc-protocol/assets/check-doc-budget.py` 后，空家目录下 28/28、0 skipped。Ubuntu 另有 1 条 PowerShell 用例按平台跳过。

## 5. 变异检查：测试咬不咬得住

在临时克隆里故意改坏一处，看套件变不变红，再 `git checkout -- . && git clean -fdq` 还原。改动一律用 Write 落地的小脚本做（`mutate.mjs <档> replace|append|write`），别在命令文本里写 `sed`/`>>`。

**每个变异先断言两件事**：锚点找得到（`mutate.mjs` 找不到会 exit 2）、档案真的变了（`git diff --quiet -- <档>`）。少了这两步，锚点失配的变异会原样跑出绿色，读起来像「守得住」。脚本里调它写 `node "$T/mutate.mjs"`，别把 `node` 拼进变量再 `node $M`。锚点写进清单前先 `grep -n -F` 看一眼实际缩排：有一轮两条锚点多写了两个空格，WSL 那一轮直接记成锚点失败。**锚点是正则字面量原始码时（`\.md\|\\.zcode\[\\\\\/\]` 这种）别凭记忆手抄跳脱**：用 `JSON.stringify(行)` 印出来再抄，或改成「行号 + 内容断言」——有一轮同一条锚点错了三次（引号种类、漏一个反斜线、行尾的逗号）。runner 的输出目录要先建好（跑完才 ENOENT，纪录全失）。

**再加两条。** 结果笔数必须等于输入笔数，不等就以非零退出 —— 有一轮可选参数读错位置，33 个变异全被略过，只印出一行 `final clean=true`，看起来像跑完了。变异要真的关掉目标行为：把回滚循环的起点改成越界只多跑一轮空迭代，回滚照常发生；改成循环永不执行才算数。拿不准时先跑一个必定转红的对照（例如把退路条件判 false）。

每条新测试配一个变异，另配一个**必须保持绿的对照组**（例如「同一句放进被排除的目录」）。`875dbee`（重写前为 `8a30ab0`，同一棵树）上的结果：

- 锁档名：默认名或名称表任一条改掉 → `installer-core.test.mjs` 红。
- 随包的 `check-doc-budget.py` 弄成语法错误 → `entrypoints.test.mjs` 28 测 7 败。
- 迁移提示两种文案各改字、doctor 改回 `warnings: 0`、`diff` 的提示换掉 → 对应 e2e 测试红。
- 文件守卫：植入 `siltloop install --only nope`、或换成未知子命令 → 红；同一句放 `docs/review/` → 绿（对照组）。
- `docs/` 下断链 → 连结检查 exit 1。
- tarball：范围内多一个未追踪档、删掉 NOTICE → exit 1；范围外多一个档 → exit 0（对照组）。
- 扫描器忽略 `before` / `after` → 各红 2 条；守卫清单清空 → 红（自检）。
- 已知组件来源清空 → e2e 红 3 条、文件守卫红；追踪档函数跳过 `docs/` → 守卫红。

## 6. 复审一笔修复时

- **前次审查给的修复方向是线索，不是答案。** 修复方向里的指令、修法自己先跑一遍再引用：M0 复审时，前次建议的 CI 指令漏了 `docs/`，前次要求的守卫测试把禁用词写进了公开仓 —— 两条都是照做才出问题，报告里要明写「前次更正」。
- **给修复方向时多写两句：原本能走通的流程还能不能走，前提失败时会怎样。** M1 修复复审时，前次的「杂凑不同就拒绝」没区分「装的时候来源就不同」与「同源、另一个引用还没更新」，照做之后同源 copy 共享目标改源就无法 `update`；前次建议「对齐规格，第二次 rename 失败也降级」没写「还原成功才退回」这个前提，照做之后还原失败时会在空目录上完成热更新并回成功。两条都是这次修复自己带进来的回归。
- **每条新测试配一个变异。** 新测试通过不等于有鉴别力；把它守的东西改坏，看它红不红。
- **守卫类测试探三种位置。** 把禁用词分别放进「应该扫的路径」「被略过的路径」「未追踪的文件」，看三种结果 —— 前者该红，后者说明它扫的是工作树而不是追踪档。
- **守卫是杂凑清单时（`1e0dc32` 起，重写前为 `b83a46a`），明文只放仓外。** 探针脚本从暂存目录的明文清单读词，植入后跑守卫，只打印计数与词的序号。三个细节：runner 会在堆栈里印出克隆的绝对路径（本身含私有标识），做泄漏检查前先剥掉绝对路径；路径探针会连带命中整词的帐号名，预期里要写上；仓内验不了 digest 对不对（格式合法的错值照样全绿），所以**改清单后必须跑明文探针**。
- **digest 要对「独立来源」的明文验，并量一下短词要多久能反推。** 明文别从守卫或旧提交里取，从迁移计划、来源仓 LICENSE、git 作者栏各自导出再算 SHA-256 比对，长度与边界旗标一并核。未加盐的 SHA-256 对短词没有保护力：3 字母 0.0 秒、5 字母 7.9 秒就能还原唯一前像（单核 Node 1.50 MH/s），路径类只差末尾那个短名。给「只存杂凑」这种修复方向时必须把这个取舍讲明，留给 Owner 定（接受，或改 HMAC、密钥走环境变量）。
- **覆盖类改动（CI 指令换了参数）做前后对比。** 在退出范围的地方放一条会红的东西，新旧指令各跑一次比退出码。带明确目标的命令会整个取代默认集。
- **迁移／交接类改动走沙箱。** 旧工具克隆到临时目录，隔离家目录把文档步骤逐步走完，每步之后记录磁盘上留下什么（旧工具 `uninstall` 会留下一个空的旧锁档，文档没写要删）。**沙箱脚本会把文档的旧写法写死**：文档改了步骤就同步改脚本、重走一遍（有一轮是沙箱抓到「手动路径漏删插件目录 → exit 3」，才发现文档又少写一步）。
- **文档里的每条命令都实跑。** `--only <组件>` 可能根本不是 adapter 的已知组件，照做直接 exit 2。把 `USERPROFILE`／`HOME` 指向隔离目录，README 的指令就能逐字跑，不必给每条加 `--home`；跑完列出隔离家目录里还剩什么。
- **自己的预期被实测推翻时照实记。** 有一轮预期「只略过 `docs/review/` 时内建断言察觉不到」，实测是红的 —— 因为 `docs/` 底下当时只有 `review/`。带条件的弱点就写成带条件的建议，别写成现状缺陷。
- **历史也要扫，别只看 HEAD。** 守卫只扫追踪档，拦不住未推送提交里的旧版本。逐提交扫每棵树的全部 blob 与提交说明，再确认哪些提交已在远端（`git merge-base --is-ancestor <提交> origin/main`）—— 未推送的改写不用 force push，推送了就收不回来。
- **自写的扫描器先跑对照组，再采信它的 0。** 对已知有问题的旧历史先跑一遍，看得到已知命中才算数。有一轮把大写偏移写成 `+0x32`（应为 `+0x20`），旧历史也报 0 —— 没有对照组就是一份很漂亮的假绿。最好两套方法（仓内扫描器 + 自写字面扫描）各跑一次互证。
- **复审历史重写时核五件事。** ① 新旧提交逐对比树哈希（`git rev-parse <提交>^{tree}`），最终树相同比「diff 为空」强；改过树的只有该改的那几笔，差异逐对看得见。② 作者、提交者、时间戳、主旨 12/12 相同，说明本文只多该多的（如 `Origin:` 行）。③ 新做一个 `file://` 克隆，旧提交与旧守卫 blob 应当一个都不在 —— 那才是 push 会发布的范围。④ 旧对象只剩 reflog 与 `ORIG_HEAD` 可达；提醒 Owner push 之后清，期间别在旧提交上建分支。⑤ 检出每笔改过树的中间提交跑当时的套件（`git bisect` 才走得下去）。
- **实作者的数字逐项重现**（测试数、连结数、tarball 档数与 bytes），对得上才记 ✅。
- **实现完再派两轴审一轮**（standards + spec 并行）：重复来源、死代码、缺自检这类问题，实作者自己看不出来。两轴的每条意见都要有处置（改了／查证无误／移交 Owner）。
- **报告写完先自扫再 commit**：复用守卫的型样，再加整词人名、盘符绝对路径；只打印计数与行号，不打印命中内容。
- **审含热更新／文件锁的改动，别信注入假 ops 的模拟，用真句柄量一遍。** 持住方写成子进程，等 stdout 回报 `held` 再动，做完 kill 掉。2026-12-31 在 Windows 26300、Node 24 上量到的事实：子进程 `chdir` 进子目录 → 整目录 rename 报 EPERM；进目录本身 → EBUSY；Node `fs.openSync(档, "r")` 或 PowerShell `[System.IO.File]::Open(档, Open, Read, Read | None)` → 整目录 rename EPERM，对该档的 rename 覆盖 EPERM；同目录其他档的单档 rename 都成功。**Node 的 `fs.watch` 递归不挡整目录 rename** —— 规格若拿 fs.watch 当事故原因，沙箱重现不出来，只有实机能验。
- **实机闸门先看装态。** `siltloop diff` 报 `not-installed` 时，`update` 只会回 `skipped`，「不关宿主热更新」这类闸门在实机上根本跑不起来。先记为无证据，再查是谁的欠账；只有只读的 `doctor`／`diff`／`list`／`update --dry-run`（dry-run 不写锁档：`planner` 里写锁档带着 `!dryRun` 条件）可以对着真实家目录跑。
- **实机证据分两层看：状态层与动作层。** 状态层（锁档、安装态、时间戳、`doctor`）可以只读核对；动作层（宿主运行中真的换掉一档）只有对真实家目录跑 `update` 才能验，而审查红线不允许复审者这么做 —— 报告里写明哪层验了、哪层没有，并请 Owner 在任务档写明是否授权。
- **`update --force` 证明不了逐档热更新。** 来源没变时逐档阶段全部是「内容相同跳过」，一档都没换。目录有没有被换看时间戳：整目录 rename（走再搬回来）只改 **ctime**，birth 与 mtime 都不变（Windows 26300 实量）；ctime 停在安装那一刻，就表示 `update` 期间第一次 rename 就失败了。要验「真的换掉一档」，对安装态做一次漂移（给一个 owned 档多加一行）再跑不带 `--force` 的 `update`。
- **第二次目录 rename 没有注入缝。** `fsOps.renameDirSync` 只管第一次（目标 → 备份），第二次（暂存夹 → 目标）与还原是直接调 `renameSync`。要在暂存夹里放句柄，得在第一次 rename 的注入点里同步起一个持住方。
- **同步持住方要靠文件信号。** `executeActions` 是同步的，注入点里不能 await；`Atomics.wait` 会挡住主线程，收不到子进程的 stdout，永远等不到 `held`。让持住方拿到句柄后写一个 readyFile，注入点轮询它是否存在。
- **探针的「受害者」先对安装态选。** adapter 渲染出的档集不等于来源档集（memory-loop 来源里有 README.md，渲染出的那 11 档没有）；按来源目录挑档会读到 ENOENT。
- **持住方的共享模式决定后果。** Node `openSync` 的句柄允许删除：暂存夹清得掉、备份还原得了；PowerShell `FileShare.Read` 的不许删：暂存夹清不掉或备份还原不了。两种都要跑 —— 退路在「清不掉／还原不了」时的表现才是该报的。
- **里程碑提交对三份规格。** 本仓 `docs/spec/adapter-skills-spec.md` §3 只是摘要；里程碑表与退出闸门在来源仓迁移计划 §5；硬要求细则在来源仓 `MULTI_HARNESS_INSTALLER_SPEC.md` §8.1。摘要里看不到 `swapStrategy`、`hostRunning` 这些字段名，任务单也可能漏列闸门。
- **审「渲染到 Antigravity」的产物（插件、钩子、子代理）先对一方文件，再喂合成载荷。** 本机 Antigravity 随附的文件在 `~/.gemini/antigravity/builtin/skills/`：`agy-customizations/docs/hooks.md`（事件表、载荷与输出契约）、`docs/plugins.md`（插件布局）、`migrate-agent-settings/SKILL.md`（子代理前言与工具名映射）。M2 审查里三处「产物与一方文件对不上」都是读它读出来的，合成载荷喂不出来：`SessionStart` 不吃 matcher、Stop 输入没有 `lastAssistantMessage`、子代理要 `subagent: true` 加 `mainAgent: false`。主审自己不开新会话；真实宿主那一层改以核对实作者留下的会话纪录来验（见下），核对不到的照实记未验证。
- **Antigravity 有两套工具名词汇，别拿一套否定另一套。** PreToolUse 载荷的 `toolCall.name` 是 step type 名（`run_command`，matcher 范例 `view_file`）；子代理 `tools:` 用 `read_file`／`edit_file`／`write_file`。第一方 `firebase` 插件的子代理用的是前一套写法，别据此判新名字错了（M2 审查撤回过一次）。
- **shim 的工具名映射要用「文件教的规则格式」喂。** M2 时 shim 只转参数名不转工具名，规则写 `tool: "Bash"` 对 `run_command` 回 `{}`（B1）；`b952fc3` 起 shim 把 13 个宿主工具名正规化并保留原名，两边都拦。审映射时三种各喂一次：宿主原名规则（`run_command`，要拦）、同义别名（规则写 `write_file`、载荷给 `write_to_file`，**不拦**）、`WebFetch` 规则对 `search_web`（**不拦**）—— 后两处是映射不对称，别写成「都通」。
- **经「已安装的」shim 直调，别只读码。** 沙箱装好后 `node <插件>/shims/antigravity-hook.mjs <钩子>`，stdin 喂 camelCase 载荷，环境给 `PLUGIN_ROOT=<插件>`、`PLUGIN_TELEMETRY=off`、`PLUGIN_DATA=<沙箱>`；输出看 `decision` 与 `injectSteps`。Stop 与 SessionStart 的 `reason`／`systemMessage` 要读出声 —— M2 的提示把落点指向 `.zcode/skills`，只断言 `decision` 的话是绿的；修复后落点对了，但整句读下去才看得出「两个根」被改成了两个相同的根。
- **实作者宣称「实机验证过」时，去宿主的会话资料里只读核对。** Antigravity 的纪录在 `~/.gemini/antigravity/brain/<会话 id>/.system_generated/logs/transcript.jsonl`（每行一笔 step）：`source: SYSTEM_SDK` 的 `SYSTEM_MESSAGE` 是钩子注入的原文，`PLANNER_RESPONSE.tool_calls` 是真实工具名与参数键，`GENERIC` 的 `error` 是拦截结果，`Stop hook blocked termination` 那则系统讯息就是 Stop 钩子的输出；子代理在 `.system_generated/subagents/<子会话 id>.json`（`typeName`、`state`）。对话 `.db` 是 SQLite，`node:sqlite` 以 `readOnly` 开**仓外副本**，里面找不到系统提示或可用子代理清单。模型在回答里自述的「可用清单包含 …」会照提示复述，不算宿主侧证据。读的是使用者资料，副本放仓外、报告里的路径一律改写。
- **Stop 回填用实机 transcript 重播。** 取 transcript 的前 N 行（停在触发前那一步）当 `transcriptPath` 喂给已安装的 shim；再跑 `continuationActive: true` 与同会话第二次，看防震荡与节流。实机纪录只证明「提示触发了」，分不出讯息是载荷自带还是回填来的 —— 两条件沙箱都跑一次。
- **路径字串替换式的修法要连句子一起看。** 正则把 `.zcode/x` 换成 `.agents/x` 之后，会自己长出「两个根：A 与 A」「调高 X（在本宿主不适用）的 …」这类句子 —— 渲染档整份读一遍。测试型样 `\.zcode[\\/]…` 看不到 `join(root, ".zcode", "skills")` 与正则字面量两种写法；逐条拿掉替换做变异，才知道哪几条没人守（M2 修复复审：四条全绿）。
- **审共用档的改动做前后差分。** 守卫来源档是 ZCode 钩子与 shim 共用的：对父提交与修复提交各跑同一组 ZCode 形态载荷（deny、ask、大小写、camelCase、空工具名、非字串工具名），逐字比 stdout。
- **夹具自己喂的输入守不住契约。** M2 时 E2E 手喂 `lastAssistantMessage`、把规则写成 `run_command`，两边都是绿的（`b952fc3` 起已改成 `transcriptPath` 与文件格式的规则）。每条新测试配变异（M2 审查 8 个变异里 5 个全绿：doctor 的多 harness 筛选、子代理契约检查、copy 默认却 junction 的 WARN、codex 的 precedence、D-SK1 注记；复审时这五个都转红了）；断言还可能被别处满足 —— `\.agents\/skills\/` 连前言 description 都算。
- **共享层用真实 CLI 验发现。** `OPENCODE_CONFIG_DIR=<隔离目录> opencode debug skill --pure`（cwd 为沙箱专案）与 `CODEX_HOME=<隔离目录> codex debug prompt-input`（看 `<skills_instructions>`）；隔离目录要先建，否则两个都直接报错。这两个 debug 子命令不改设置，但会照常写自己的日志。
- **审「只读核查」类的交付，先跑还没安装的状态。** `doctor` 的 D5 只对锁档里有条目的 harness 调用，没有锁档时 D1 就 return —— M3 的预算核查与市场对账在实机上（锁档里没有 zcode 条目）一条都没输出，exit 0 看起来像通过。沙箱里把预算写成字符串：无锁档 exit 0，装进一个技能后 exit 1。（`5f1bda6` 起已修：无锁档、异家锁档都会对已安装的目标 harness 跑 D5；锁档损毁那条提前返回的路径仍跳过。）
- **估算类检查要把「能确定」与「上限」各量一次再采信。** M3 的预算核查把 `collectSkills` 的 `appDir` 写死成空串，应用自带的技能全漏（实机 8,002 对 18,610 字符）；同一台机器换成默认预算，结论会从 PASS 翻成 WARN。（`5f1bda6` 起缺应用目录降为 WARN、内建计入；连接形态的技能仍不计，见下。）
- **对账只比版本串时，自己拿缓存与仓库源做一次逐字节差分**（实机三个外挂版本全等、33 档里 26 档不同），再判断「一致」这句话站不站得住。（`5f1bda6` 起逐位元组对账并分类计数；缓存里有悬空连接时 `doctor` 会以原始堆叠结束。）
- **里程碑的退出闸门写在迁移计划 §5，任务单可能整段没列。** M3 的任务单只写「测试全绿 commit 不 push」，实作者报告因此零实机证据；首审也要把闸门逐句拿去实机量（含「含 junction 真实路径」「与旧仓 9 面体检零冲突」这类措辞），量之前先读清楚每个词指的是什么（「B 面」是旧体检的安装缓存逐字节比对）。
- **修复报告里的「与旧仓体检并列」也要核量法。** M3 修复报告的 B 面拿来源仓工作树（CRLF）量，结论与 LF 事实相反（报 `memory-loop` / `skill-forge` 一致、`project-guardrails` 12 处，LF 下其实是 9 / 10 / 0，且 19 处全部只差换行）—— 与首审自己记过的坑是同一个。复审时用 LF 导出重跑，做一张三方表（缓存↔来源仓 HEAD、缓存↔本仓），逐栏核修复报告。
- **`git archive` 也会照 `core.autocrlf` 转换换行。** 要提交内容的原始字节用 `git -c core.autocrlf=false -c core.eol=lf archive`，导出后断言 0 个含 CR 再用；拿 CRLF 的导出去改脚本的主流程，多行锚点会静默失配（有一轮九面全跑了一遍）。
- **ZCode 配生的 shell 自带 `ZCODE_WINDOWS_APP_INSTALL_DIR`。** 同一道 `doctor --harness zcode`，在 ZCode 对话里是 PASS（内建计入），在一般终端机恒 WARN「未找到应用安装目录」。沙箱里验「缺应用目录的 WARN」与 `--app-dir` 时，先把子进程环境里的这个变量删掉，并放一条「环境变量该生效」的对照组。e2e 在同进程吃 `process.env`：带着它跑「`--app-dir` 没接线」这类变异会量成绿，清掉才红 —— 变异结果与预期相反时，先查测试进程的环境，再查预期。
- **盲审可能撞报告路径。** 开工与提交前各看一眼 `git log` 和任务卡指定的路径；`git grep` 预设只搜追踪档，另一份报告要提交之后才搜得到。路径被占用时不要覆写，改用不冲突的档名并在报告里写明，那一份既不读也不扫。
- **预算估算的数字随两件事变。** 从哪个目录跑（工作区技能计不计：本仓根目录 8,355、无关目录 8,002），以及仓库路径多长（清单行里含文件路径，路径长 20 个字符就多 20）。对照实作者与前次的数字之前，先对齐这两点。
- **估算脚本不计连接形态的技能。** `listDirs` 只留 `isDirectory()`，junction / symlink 的技能目录整个被略过 —— siltloop 默认用 junction 装技能，装完再跑 `doctor`「可确定 N 条」不变（M3 既有，修复复审才抓到）。审估算类检查时，用 siltloop 实际的安装方式装一次再量。

## 7. tarball 安装态

源码树能跑不等于包能跑。真打包，装进一次性 prefix（不碰全局），从无关目录执行：

```bash
npm pack --pack-destination "$TMP/pack" --json
npm install -g --prefix "$TMP/npm-global" --no-audit --no-fund "$TMP/pack/siltloop-<版本>.tgz"
( cd "$TMP" && bash "$TMP/npm-global/siltloop" list )
```

跨平台别比 tgz 的 bytes，比**内容指纹**：对 `npm pack --dry-run --json` 每个条目的 `path + integrity + size` 排序后算 sha256，各平台跑一次比哈希。tgz 的 bytes 会因档案权限位（tar 头）与 zlib 而差几个字节，内容其实相同。

## 8. 踩过的坑

- **Git Bash 的 `cut -c` 会把中文截成半个字符**，整段输出随即乱码；要截断就不截，或用 Read 工具读文件。node 的中文输出经管道再 `cut`/`tr` 也会乱码（控制台代码页）：要读中文就落到日志档再用 Read 读，或只打印 ASCII 摘要。
- **只读命令也会被安全钩子拦**：命令文本里同时出现源码路径和 `>`、`sed 's/x/y/'`、或「`*.mjs` 通配 + 循环 + 重定向」，都会被判成「Bash 写源码」。读比对用 Read；语法检查交给从 `ci.yml` 抽 run 块的脚本；去 `git grep` 的提交前缀用 `cut -d: -f2-`，别用 `sed`。
- **Bash heredoc 落地 `.sh` / `.mjs` 会被拦**：脚本一律用 Write 工具写到临时目录再执行。
- **`wsl.exe -- bash -lc '<长命令>'` 的引号会中途被拆坏**（变量变成乱码、文件落到当前目录）。改为 Write 一份脚本再执行，且要同时设 `MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'` —— 只传路径的话 Git Bash 会把 `/mnt/c/…` 改写成 `<Git 安装目录>/mnt/c/…`，WSL 报找不到文件。`/mnt/c` 路径别用 sed 换：`W=$(cygpath -m "$TMP")`，再写 `"/mnt/c${W#C:}/x.sh"`。
- **WSL 里 PATH 尾端挂着 Windows 的 node/npm**（interop）：不把 Linux node 的 `bin` 放到 PATH 最前面，`npm` 会落到 Windows 那份。
- **GNU tar 把 `C:` 开头的路径当远程主机**（`Cannot connect to C: resolve failed`）：加 `--force-local`，或传 MSYS 路径。
- **`grep -cE '-----BEGIN|…'` 会报 unknown option**：型样以 `-` 开头被当成选项，要写 `-e '<型样>'`。
- **`gh` 不一定装了**：公开仓改用 `curl -s https://api.github.com/repos/<owner>/<repo>/actions/runs?per_page=1` 取 `total_count`，`/repos/<owner>/<repo>` 取 `visibility` 与 `pushed_at`。
- **`npm pack --dry-run --json` 在 Windows 打出的条目 mode 是 0644**：bin 的可执行位看 git（`git ls-files -s`）与安装后的档，别看 tar 列表。
- **清理含 junction 的临时目录不要 `rm -rf`**：junction 可能指向真实仓库。先用 `lstatSync` 逐个列出 `readlinkSync` 的目标并确认都在临时目录内，再用 `node -e "require('fs').rmSync(...,{recursive:true,force:true})"`。
- **沙箱里要复现旧安装态时，把来源仓也克隆到临时目录**，让 junction 指向临时副本而不是真仓。重走沙箱前先清掉上一轮的家目录。
- **`npm link` 会留在全局**（Windows 在 `~/AppData/Roaming/npm`）。验证前先 `npm ls -g --depth=0`，有现成链接就复用，不要重复创建；每笔提交后用只读命令（`list`/`diff`/`doctor`）对着真实家目录再跑一遍。
- **Edit 的 `old_string` 凭记忆打会「not found」**：上下文压缩恢复后，先 Read 那一段再改。同一批里对同一文件的多个 Edit 有一个失败时，其余照常落地，文件会停在半改状态 —— 改完立刻跑该文件的测试。
- **提交信息用 `-F <文件>` 时，标题与正文之间必须空一行**，否则 git 把正文前几行并进标题。提交后看一眼 `%s`；未 push 时用 `git commit --amend -F` 补救。
- **`git stash` 不带走未追踪的新文件**，`pop` 后原本暂存的删除会变成未暂存。拿它比对前后版本可以，之后要重新 `git add`。
- **`git rev-parse --short A B` 报 `Needed a single revision`**：一次只传一个版本。
- **Mimosa 的提交前扫描可能拿不到完整结论**（钩子会列缺失项）：报告只陈述型样扫描的事实，不宣称项目安全。
- **Write 工具落地的换行不固定**（M1 复审那轮是 CRLF，M2 复审这轮是 LF）：Git Bash 容忍，所以本机的 `.sh` 看不出问题；WSL 的真 bash 遇到 CRLF 会炸。进 WSL 的脚本一律先用 node 转成 LF（`s.replace(/\r\n/g,"\n")`），`grep -c $'\r'` 确认为 0 再跑。
- **`spawnSync` 不给 `encoding` 时 `stdout` 是 Buffer**（`.trim()` 直接炸）；读输出一律写 `encoding: "utf8"`。
- **`String.prototype.matchAll` 的正则必须带 `g`**，传空 flags 会炸。
- **筛 `node --test` 的摘要别只认 TAP 的 `# tests`**：直跑时是 spec 报告器的 `ℹ tests`，正则写 `(?:#|ℹ) tests (\d+)`，否则什么都筛不到、看起来像没跑。
- **`wsl.exe -l -v` 不会唤醒发行版，`wsl.exe -d Ubuntu -- ls` 会**：查 WSL 里的残留要在 terminate 之前做，或查完再 terminate 一次。
- **有先后依赖的工具调用别放同一批**：Read 抢在 Bash 写档之前执行，报「文件不存在」。
- **对差异行做 redact 前先确认键名**：有一轮按 `authorName` 去 mask，JSON 里其实是 `name`，私有标识原样印进了输出（没进仓，但白冒一次险）。更稳的是只看 `--stat`；要看内容就先把所有字面量整体 mask（`s/"[^"]*"/"<str>"/g`），除非确认要保留的那类是纯哈希。
- **公开仓里引用的提交哈希会随历史重写过期**：重写后把 skill、报告模板里的旧哈希换成新的，旧哈希只留在本机 reflog。
- **安全钩子会拦「Bash 写 `.sh`／`.mjs`」，连 `node -e` 转换换行也算**：用 Write 落一个 `lf.mjs`（读档、`\r\n` 换成 `\n`、写回），再 `node lf.mjs <档>…`。
- **`cpSync(join(to, ...rel))` 会把字符串展开成单字符**，建成 `p/l/u/g/i/n/s` 的嵌套目录而不报错。探针先跑对照组（无持住方、无变异），确认探针本身量得到预期差异，再信它的结果。
- **否定文案含肯定词时，`includes` 断言会被否定分支满足**：「未偵測到宿主運行中」含「運行中」，把「宿主运行中」那行拿掉，测试仍绿。断言比对完整文案或结构化字段。
- **WSL 的 `/tmp` 在发行版闲置关闭后清空**：进 WSL 的脚本要能现地重建克隆与 Node，别假设上一轮的还在；结果档在脚本结尾就 `cp` 到 `/mnt/c/…`，跑完再去取已经没了。
- **`tests/hook-fail-open.test.mjs` 的生产遥测守卫在本机会误红**：它比对 `~/.zcode/hooks/plugin-telemetry.jsonl` 前后大小，而正在运行的 ZCode 会话自己的钩子会往那个档写（有一轮多了 101 bytes）。只有它一条失败就重跑；跑测试的那 30 秒里别发任何工具呼叫（背景同时跑变异、下载也算 —— 有一轮档大了 202 bytes），两格 Windows 先后跑、期间不发工具呼叫最稳。失败的是档案层时，报告器会把它多算成一个测试（165 变 166），别据此以为多了新案例。Node 24 的 spec 报告器里失败标记是 `✖`，筛失败用例别只认 TAP 的 `not ok`。
- **探针自己组的 env 要先删再合并**：`runCli` 若先 `{ ...process.env, ...env }` 再 `delete`，会把探针设的环境变量也删掉，10 个案例全变成「没有环境变量」而且看起来合理。预期里放一条「应该选环境变量」的对照组，先看它。
- **查简体字**：PowerShell `Microsoft.VisualBasic.Strings.StrConv(字, TraditionalChinese, 2052)` 逐字比对，结果写 UTF-8 文件再 Read（直接印到控制台会乱码）；emoji、`台`、`−`、上下标数字是误报。本机 `grep -o -E` 带中文再加 `.{0,n}` 会报 complexity limits，取上下文改用 node。
- **对照组失败就直接退出，别接着印结果**：`createHash("sha256", s, "hex")` 的第三参不是 digest 编码，digest 不是字符串 → 对照组失败，后面的「0 命中」是假绿。要写 `createHash("sha256").update(s).digest("hex")`。
- **`node --test` 的输出格式跟着 TTY 走**：Windows 重定向是 spec 报告器（`ℹ tests`），WSL 里重定向却是 TAP（`# tests`、`ok N - 名字 # SKIP …`）。筛 skipped 用例两种都要认。
- **`cp -r` 给多个来源时目标目录必须先存在**，否则 `cp: target … is not a directory`。
- **在 Git Bash 里用 `sed` 遮蔽含反斜杠的 Windows 路径容易把式子写坏**（`unterminated 's' command`），整段输出跟着丢；要替换就用 node 读档改字串。
- **变异脚本里的「渲染检查」别塞进 `execSync` 的 shell 字串**：跳脱写坏后脚本在跑到测试前就中止，什么结果都没有。要在脚本内直接 `import` 克隆里的模块来渲染。
- **`git rev-list --short A..B` 不是数笔数的写法**（会印 usage），用 `git rev-list --count A..B`。
- **`node -e` 里写反斜线会被 shell 吃掉**（`.replace(/\//g,'\\\\')` 报 lexing error）：要产生含本机路径的对照档，落一个脚本档，运行时从 `os.homedir()`、`process.argv` 取路径，明文不进命令文本。
- **`git grep` 的输出含中文时主控台是乱码**（代码页）：看行号就好，内容用 Read 读档。
- **报告里写正则型样时，`]` 与 `(` 之间别贴着**：`[\\/]` 紧接 `(?:skills|commands)` 会被 `check-md-links` 当成 Markdown 连结，连结检查 exit 1（CI 的第四步）。拆成「`[\\/]` 加 `(?:…)`」或用全角括号。
- **守卫探针的对照组要从「独立来源」取明文并映射到词的序号**：工作室目录名、家目录名的三种写法、两个仓的 git 作者栏、来源仓 LICENSE 的词，各自算 SHA-256 对 `TERMS` 的 digest，只印「来源 → 词序号」。M2 修复复审那轮 12 个候选映到 6 / 8 个词，映不到的两个（私仓项目名、类名）在仓外也验不了，报告里要写明。
- **Windows 测试耗时会被背景子 agent 拉长。** 同一套件在两个子 agent 平行审查时跑了 49.6 s，收工后另一格 33.4 s；要量耗时先等子 agent 收工，别把并发当成回归。
- **探针脚本别把输出攒到最后才印。** 脚本中途在自己的 setup 上抛错，前面的结果一起没了（少建一个目录就全丢）。每行 `appendFileSync` 落地。
- **验环境变量那一格不能带 `--home`。** 探测优先序是 `--config-root` > 显式 `--home` > 环境变量，带了 `--home` 环境变量就被压掉，看起来像「没生效」。不带 `--home` 会读真实家目录 —— 只跑只读指令，`--root` 与 `--lock` 指向沙箱。
- **拿来源仓的工作树做逐字节比对会把 CRLF 当成内容差异**（`project-guardrails` 12/12），换成 LF 浅克隆后 0/12：比对前 `git clone --depth 1 -c core.autocrlf=false`。差异还要拆成「只差换行」与「内容不同」两栏再报。
- **旧仓体检入口（9 面）只跑其中几面的办法**：全量会跑回归测试（G 面）；浅克隆到仓外，把主流程块里的调用清单换成要跑的几面再执行，输出里的家目录路径当场改写。A／B／F 三面与 `zcode` doctor 的检查重叠。
- **查宿主认不认某个配置键或环境变量**：`grep -a` 应用安装目录的 `resources`（限 `*.js`、`*.cjs`、`*.mjs`），只印名称与文件数；应用目录从 `(Get-Process ZCode).Path` 取。2027-01-01 查到：`storage.dir` 与 `ZCODE_STORAGE_DIR` 是真的，`ZCODE_CONFIG_DIR` 零命中，用户级子代理目录是 `storageRoot/agents`、项目级是 `<专案>/.zcode/agents`。
- **持住已安装的单档再 `update`。** PowerShell `[System.IO.File]::Open(档, Open, Read, Read)` 持住期间，单档 `renameSync` 覆盖报 EPERM，包装讯息正确，但 `atomicWriteFile` 的 `.tmp.<pid>.<ts>` 留在目标目录。持住方用异步 `spawn`，等 stdout 的 `held` 再动，做完 kill 掉。
- **变异 runner 里预期会绿的变异会多跑一次全量**（约 35 s 一个），排时间时算进去；只跑三份相关档时案例数是 29，不是全量的 170。
- **`node -e` 里括号多的表达式容易写坏**（多一个右括号整段不跑）：比对逻辑落成脚本档再跑。
- **实机只读探针的前后指纹**：`cli/plugins` 全树的「路径、大小、mtime」排序后算 sha256，跑前跑后各一次（实机 2,991 档），这是「不篡改快取」最直接的证据。
- **由 node 直接起 `tar` 解包时，MSYS 的 GNU tar 看不懂 `C:\…`**（`Cannot open`）：改用系统内置的 `System32\tar.exe`（bsdtar，`-x -f - -C <dir>` 可吃 stdin）。封存与解包都走 `encoding: null`，不能用 utf8 解码。Windows 的 zip 同样用它解。
- **手抄的 SHA-256 会少一个字符**（63 位时 `sha256sum -c` 判「no properly formatted checksum lines」而中止 —— 这是它该有的行为）：一律从官方 `SHASUMS256.txt` 程序化取值，并断言是 64 位十六进制。
- **WSL 发行版闲置后不到一分钟就关闭、`/tmp` 跟着清空**：排好的后续探针会扑空。要在 WSL 里做的量测写进同一次脚本运行里（重建 → 量测 → 结果 `cp` 回 `/mnt/c`）。
- **`grep -o -E ".{0,70}NAME.{0,90}"` 对宿主安装目录（含 asar）跑不完**（超过 120 秒被转到背景）：取上下文用 node 读成 Buffer、`indexOf` 后截前后片段，两百多个文件几秒跑完。
- **报告自扫的「本机名称」别取通用的路径段**：取到 `Code` 去比 `ZCode`，几十行全是假命中。只取有辨识度的段（仓库上一层目录名、来源仓目录名、使用者目录名、「盘符＋上一层」）。
- **CI 执行器的 `shell: true` 要放进各步骤共用的 base**：步骤 2／4／5 是 shell 字符串，少了它会把整行当成可执行档名去 spawn，1 ms 回 ENOENT，看起来像测试没跑。

## 9. 收尾

删临时目录（含明文清单与探针脚本；先列出符号链接与 junction 的目标，全部落在临时目录内才删）；启动过 WSL 的话先删掉 WSL 里的克隆，再 `wsl.exe --terminate Ubuntu` 还原原状，并用 `wsl.exe -l -v` 确认回到开工前的状态；对两个仓库各跑一次 `git status --short` 确认与开工时一致。
