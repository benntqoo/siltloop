---
description: 把记忆收件箱里的事实候选蒸馏进项目长期记忆（支持 --dry-run 两阶段确认、status、audit [--metrics]、feedback、search、archive、view）
argument-hint: "[--dry-run | status | audit [--metrics] | feedback <id> <upvote|downvote> | search <词> | view]"
---

把收件箱里 `/memory-add` 写入的事实候选，蒸馏成 `MEMORY.md` 里的长期记忆。

## 为什么需要这一步

收件箱里的候选是 agent 在收尾时随手记下的单条事实：可能重复、可能过时、也可能其实不值得留。
**哪些该留、怎么归并、哪些已被推翻，是语义判断** —— 脚本做不了，由你（模型）来做。

## 路径从哪来（不要自己拼路径）

记忆目录**不要在本文档里写死**。仓库可以用 `guardrails.json` 的 `memory.dir` 改它，
钩子解析时用的就是那套规则。路径的唯一真源是钩子模块，一律调它：

```bash
# 插件根从安装注册表取（当前激活版本；不写死版本号，也不去猜缓存目录）
ML=$(node -e "const p=require(require('os').homedir()+'/.zcode/cli/plugins/installed_plugins.json').plugins.find(x=>x.name==='memory-loop');if(!p)process.exit(1);process.stdout.write(p.installPath)")/hooks/lib/project.mjs
node "$ML" status                        # → JSON: {root, memoryDir, pending, memory}
```

第一行取不到（命令报错退出）= 插件没装或注册表结构变了 —— **停下报告**，不要改用仓库源或自己拼的路径。

`memoryDir` 是绝对路径，后面所有读写都用它的输出，不要改用相对路径（从子目录触发时会落空）。
出现 `error` 字段就是失败 —— **停下来报告，不要回退到自己猜的路径**。

## 步骤

1. **取现状**：

   ```bash
   node "$ML" status
   ```

   记下 `memoryDir`（下文记作 `$MEM`）。`pending` 为 0 → 没有可蒸馏的，汇报后结束。

2. **快捷只读子模式**：
   - `$ARGUMENTS` 是 `status` → 只汇报待蒸馏条数、截断率（`usageRatio`）、专题/归档数，到此为止。
   - `$ARGUMENTS` 是 `audit`（或 `audit --metrics`）→ 跑 `node "$ML" audit`（需要执行 `command` 类 `verify` 重验时显式加 `--run-verify`；需要 5 项品质与 ROI 指标及退役候选清单时加 `--metrics`），汇报断径、超限、长寿未复核、收件箱 `VERIFIED`/`UNVERIFIED` 状态、冲突清单、负效用／90 天零命中退役清单与 SNR 指标。
   - `$ARGUMENTS` 以 `feedback ` 开头 → 跑 `node "$ML" feedback <id|key> <upvote|downvote|hit> [--reason "<原因>"]`，记录至独立的 `<memoryDir>/.utility.json`（不改写 `MEMORY.md` 正文）。
   - `$ARGUMENTS` 以 `search ` 开头 → 跑 `node "$ML" search <关键词>`（支持 `--topic` / `--path` / `--include-archive` / `--json`；注意：带 `--topic` 时只搜该专题、不扫 `archive/`；搜以 `--` 开头的词请先加 `--` 分隔）。
   - `$ARGUMENTS` 是 `view` → 跑 `node "$ML" view`，生成单档 HTML 检视器（默认 `<memoryDir>/.viewer.html`；本仓 `.gitignore` 已忽略，**其它仓库请自行将 `.agents/memory/.viewer.html`、`.agents/memory/.MEMORY.md.bak`、`.agents/memory/.utility.json` 与 `.agents/memory/.metrics.jsonl` 加入 `.gitignore` 或 `.git/info/exclude`**）并汇报路径。

3. **读现有记忆与全部候选**：

   ```bash
   cat "$MEM/MEMORY.md" 2>/dev/null || echo "(无)"
   node "$ML" pending                    # 每行一条候选（JSON）
   ```

4. **逐条判断（含 `supersedes` 强制取代）**：
   - **强制取代** —— 候选带 `supersedes` 字段时，**必须**定位 `MEMORY.md` 或 `topics/*.md` 里的对应旧条目并替换或调用 `node "$ML" archive --match "<旧关键词>" --reason "<原因>"` 软删归档，不得让矛盾事实并存。
   - **并入** —— 值得长期保留：可复用的口径、非显然的坑（含根因）、外部系统与环境事实、用户偏好、真值指针。大项目长专题可拆至 `$MEM/topics/<slug>.md`，在 `MEMORY.md` 留一行专题索引。
   - **丢弃** —— 已被 `MEMORY.md`、`AGENTS.md` 或 docs 覆盖（该留指针时只留一条指针）；已失效或被后来的
     事实推翻；其实是进度或数字；一次性细节。
   - **候选之间相互矛盾** —— 以来源更新、证据更硬的那条为准，并在记忆里写明日期。
   - 拿不准某条是否仍然成立 → 去仓库里核实（文件还在不在、代码是否已改），**不要凭印象**。

5. **两阶段确认与结构化 Delta（必须）**：
   - 蒸馏与维护统一采结构化 **Delta Plan**（`ADD` / `EDIT` / `SUPERSEDE` / `ARCHIVE`），**禁止整档重写**（未点名条目必须逐字原样保留）。
   - 正式写入前**必须**先通过 `node "$ML" delta --dry-run` 预检并输出分类表、`[VERIFIED]`/`[UNVERIFIED]`/`[CONFLICT]` 标记与逐条 diff，等待用户明确确认（`--dry-run` 模式即停在此步）；用户确认前不得改文件、不得清空收件箱。
   - 含 `UNVERIFIED` 候选时禁止无确认并入（须由用户决定更新证据、丢弃或显式 `--force-unverified`）；含 `CONFLICT` 候选禁止直接 `ADD`，须裁决为 `SUPERSEDE`、`EDIT` 或丢弃。

6. **原子套用 Delta（必须，先归档后改写、校验后再清对应收件箱条目）**：
   - 首行保留 `<!-- memory-loop -->`；高优先必留项可标 `[pin]`。
   - 整份 `MEMORY.md` 尽量控制在 4000 字符内（`status` 的 `usageRatio` < 80%）；长专题下沉到 `topics/*.md`；超限且无对应 `ARCHIVE` 动作时预检自动阻挡。
   - **优先**通过 `delta` 子命令原子套用（`SUPERSEDE`/`ARCHIVE` 先原子写入 `archive/YYYY-MM.md` 并校验，再原子更新 `MEMORY.md` 并仅清已并入的 `inboxIds`）：

   ```bash
   node "$ML" delta <<'EOF'
   { "operations": [ ... ] }
   EOF
   ```

   - 若须初始化空 `MEMORY.md`，可经 `node "$ML" write-memory` 原子写入（自动备份 `.MEMORY.md.bak` → `.tmp` → `rename` → 内容校验）。

7. **清空剩余收件箱**（若第 6 步已通过 `delta` 的 `inboxIds` 清掉已并入条目，仅在确认丢弃其余候选后才执行 `clear-inbox`）：

   ```bash
   node "$ML" clear-inbox
   ```

8. **报告**：读了几条 / 并入几条 / 取代或归档几条 / 丢弃几条（及主要原因） / `MEMORY.md` 当前字符数与占比。

## 铁律

- **别把候选原样堆进 `MEMORY.md`** —— 那是转录，不是蒸馏。
- **`MEMORY.md` 每个会话都会被注入。** 它只放「文档没写、但会复发」的东西；多一条噪音就多一分成本。
- **不写密钥、内网地址、账号**；路径写仓库相对路径。
- 某条**不确定** → 核实或问用户，不要默认保留。
- **只改 `memoryDir` 下的文件**。不动 `AGENTS.md`、不动源码。
- **路径只信 `node "$ML" status` 的输出。** 钩子与命令读的不是同一个目录时，蒸馏会**静默失效**
  （候选写进 A、命令去 B 读，两边都不报错）。
