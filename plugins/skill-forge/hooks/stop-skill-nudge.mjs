// Hook — stop-skill-nudge.mjs  (Stop, 无 matcher)
//
// 作用（skill-forge v2）：每轮结束时优先结算高信噪比外部信号（user_correction > review_finding > test_red_to_green），
// 若无外部信号则退回既有的回复正则兜底（DONE_RE && LESSON_RE && PATH_RE）。
// 命中则用 decision:block 推模型继续一轮，产出待审草稿／沉淀建议；绝不静默直写 MEMORY.md 或 SKILL.md（D-SF1）。
//
// 防打扰四道闸（缺一不可）：
//   1. stop_hook_active === true → 放行（因 Stop block 而继续的那一轮，防重入震荡）
//   2. 每个 session 最多推 1 次（nudge-state.json 节流 + LRU 剪枝）
//   3. 工作区位于用户 home（target.isUserLevel）→ 放行，不污染全局库
//   4. 本轮已沉淀（提到 SKILL.md / 命令路径 / 已执行 memory-add 或缓冲标记 skillWritten/memoryAdded）→ 放行
//
// 整段包在 try/catch 里（与 project-guardrails 的 session-entrypoints.mjs 同构）：任何意外抛错都
// 退化为放行（空输出 + exit 0），遥测记成 fail_open 并带错误摘要。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { readStdinAsync, field, emitPass, emitBlockStop, emitFailOpen } from "./lib/io.mjs";
import { resolveSkillTarget } from "./lib/project.mjs";
import {
  detectAndRecordRepeatPitfall,
  detectUserCorrectionSignal,
  getSessionSignals,
  resolveStateDir,
  scanGitStatusReviewSignal,
  selectTopSignal,
} from "./lib/signals.mjs";

function formatSignalDraftPrompt(topSignal, allSignals, skillsDirForMsg, commandsDirForMsg) {
  const signalKinds = [...new Set(allSignals.map((s) => s.kind))];
  const filesLine =
    Array.isArray(topSignal.files) && topSignal.files.length > 0
      ? `相关文件：${topSignal.files.map((f) => `\`${f}\``).join("、")}`
      : null;
  const verifyFlags =
    topSignal.verify && topSignal.verify.kind && topSignal.verify.ref
      ? ` --verify-kind ${topSignal.verify.kind} --verify-ref ${JSON.stringify(topSignal.verify.ref)}`
      : "";
  const fileFlags =
    Array.isArray(topSignal.files) && topSignal.files.length > 0
      ? topSignal.files.slice(0, 3).map((f) => ` --file ${JSON.stringify(f)}`).join("")
      : "";
  const suggestedType = topSignal.kind === "user_correction" ? "convention" : "pitfall";
  const suggestedCmd =
    `/memory-add --type ${suggestedType} --signal ${topSignal.kind}` +
    (topSignal.confidence ? ` --confidence ${topSignal.confidence}` : "") +
    (topSignal.evidence ? ` --evidence ${JSON.stringify(topSignal.evidence)}` : "") +
    fileFlags +
    verifyFlags;

  return [
    `[skill-forge v2] 检测到高信噪比外部信号：\`${topSignal.kind}\`${signalKinds.length > 1 ? `（共 ${signalKinds.join(" / ")}）` : ""}。`,
    `摘要：${topSignal.summary}`,
    ...(topSignal.evidence ? [`证据：\`${topSignal.evidence}\``] : []),
    ...(filesLine ? [filesLine] : []),
    "",
    "本钩子只产待审草稿／提示，不会自动改写 `MEMORY.md` 或新建 `SKILL.md`（D-SF1）。请结束前做一次沉淀判断：",
    "",
    "A. 若属项目根因／踩坑／红线 → 用 `/memory-add` 写入待蒸馏候选（附 `--signal` 与 `--verify`）：",
    `   \`${suggestedCmd} "<一句话事实>"\``,
    "",
    "B. 若属可复用多步排错或检查流程 → 写入 `" + skillsDirForMsg + "/<kebab-name>/SKILL.md`，",
    "   这是**本项目**的 skill 目录。不要写 `~/.zcode/skills/` —— 那是全局库，会污染所有项目。",
    "   若只由用户显式触发，可改为命令 `" + commandsDirForMsg + "/<kebab-name>.md`。",
    "",
    "C. 确实无需沉淀（一次性问题或已有覆盖）→ 直接说明「本轮无需沉淀，原因：…」，不要写文件。",
  ].join("\n");
}

try {
  const payload = await readStdinAsync();
  const eventName = field(payload, "hook_event_name", "hookEventName");

  if (eventName !== "Stop") {
    emitPass();
  }

  // 闸 1：因 Stop block 而继续的那一轮，不再重复推
  if (field(payload, "stop_hook_active", "stopHookActive") === true) {
    emitPass();
  }

  const message = field(payload, "last_assistant_message", "lastAssistantMessage") || "";
  const sessionId = field(payload, "session_id", "sessionId") || "unknown";

  // ---- 落点：写进当前项目，不是全局库 ----
  // 插件是全局安装的，任何工作区都会跑这个钩子，所以路径必须按本次会话的 cwd 现算。
  // 保护：工作区就是 home 时，「项目级 skills」与用户级目录重合 —— 推了
  // 等于把 skill 写进全局库，与「项目专属」的初衷正好相反，直接放行。
  const target = resolveSkillTarget(field(payload, "cwd"));

  if (target.isUserLevel) {
    emitPass();
  }

  // 读取本会话外部信号暂存（PostToolUse 捕获得到）并汇总 Stop 阶段信号
  const stateDir = resolveStateDir();
  const buffered = getSessionSignals(sessionId, stateDir);
  const collectedSignals = [...buffered.signals];
  const userCorrectionSig = detectUserCorrectionSignal(payload);
  if (userCorrectionSig) collectedSignals.push(userCorrectionSig);
  if (!collectedSignals.some((s) => s.kind === "review_finding")) {
    const gitReviewSig = scanGitStatusReviewSignal(target.root);
    if (gitReviewSig) collectedSignals.push(gitReviewSig);
  }

  // 重复踩坑指标写入（v2 §6.1）：即使本轮已执行 /memory-add，只要 review_finding / test_red_to_green
  // 命中既有 MEMORY.md / SKILL.md 坑，即向 .metrics.jsonl 记一笔 repeat_pitfall（同 session 去重，fail-open）
  detectAndRecordRepeatPitfall(target.root, collectedSignals, { sessionId, skillsDir: target.skillsDir });

  // 闸 4：已经在沉淀了就不再推。命令也是一种沉淀落点 —— /skill-forge 会把只由人触发的流程写成命令
  // （.zcode/commands/<名>.md 或 .agents/commands/<名>.md），回复里报的是命令路径时同样算「已经沉淀」，
  // 否则会被再推一轮、逼出一个多余的 skill（2026-11-30 补）。
  if (/SKILL\.md|\.zcode[\\/](?:skills|commands)|skills[\\/][a-z0-9-]+[\\/]|commands[\\/][a-z0-9-]+\.md/i.test(message)) {
    emitPass();
  }
  if (/\/memory-add\b|已记入记忆候选|已記(?:入|錄)記憶候選|"added"\s*:\s*true/i.test(message)) {
    emitPass();
  }
  if (buffered.skillWritten || buffered.memoryAdded) {
    emitPass();
  }

  const topSignal = selectTopSignal(collectedSignals);

  // 无外部信号时，退回既有回复正则兜底（DONE_RE && LESSON_RE && PATH_RE）
  if (!topSignal) {
    if (message.trim().length < 80) {
      emitPass();
    }

    // ---- 信号 ----
    // 注意：中文不加 \b —— CJK 不属于 \w，\b 在中文边界不生效，会漏匹配
    const DONE_RE =
      /(?:已(?:完成|实现|修复|配置|跑通|接入|部署|创建|重构)|跑通了?|搞定了?|worked|wrote|implemented|configured|got it working)/i;

    const LESSON_RE =
      /(?:坑|踩坑|陷阱|注意[:：]|教训|关键点|要点|根因|绕(?:过|开)|而不是|正确的是|必须用|不能用|gotcha|pitfall|root cause|caveat)/i;

    const PATH_RE = /(?:[\w.-]+[\\/][\w.-]+[\\/][\w.-]+|[\w-]+\.(?:js|ts|kt|py|json|md|toml|ya?ml|gradle|exe))/;

    if (!(DONE_RE.test(message) && LESSON_RE.test(message) && PATH_RE.test(message))) {
      emitPass();
    }
  }

  const skillsDirForMsg = target.skillsDir.replace(/\\/g, "/");
  const commandsDirForMsg = join(target.root, ".zcode", "commands").replace(/\\/g, "/");

  // 闸 2：每 session 最多推 1 次
  // 状态落在插件数据目录（ZCode 会清掉临时目录，不能放那儿）；目录解析见 lib/signals.mjs。
  const statePath = join(stateDir, "nudge-state.json");

  // 状态文件只增不减会长大 —— 只保留最近这么多个会话
  const MAX_TRACKED = 200;

  let state = {};
  try {
    if (existsSync(statePath)) {
      const parsed = JSON.parse(readFileSync(statePath, "utf-8"));
      state = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    }
  } catch {
    state = {};
  }

  if ((state[sessionId] || 0) >= 1) {
    emitPass();
  }

  // 记账（先写再输出，避免写失败导致重复推送）
  state[sessionId] = (state[sessionId] || 0) + 1;

  // 剪枝：对象键保持插入序，所以砍头部就是砍最老的会话
  const tracked = Object.keys(state);
  if (tracked.length > MAX_TRACKED) {
    for (const k of tracked.slice(0, tracked.length - MAX_TRACKED)) delete state[k];
  }

  try {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify(state), "utf-8");
  } catch {
    // 记账失败不阻塞
  }

  if (topSignal) {
    emitBlockStop(formatSignalDraftPrompt(topSignal, collectedSignals, skillsDirForMsg, commandsDirForMsg));
  }

  emitBlockStop(
    [
      "本轮像是走通了某条非显然的流程（检测到完成动作 + 经验信号 + 具体路径）。",
      "",
      "结束前做一次沉淀判断，二选一：",
      "",
      "A. 有可复用的做法 → 写入 `" + skillsDirForMsg + "/<kebab-name>/SKILL.md`，",
      "   这是**本项目**的 skill 目录。不要写 `~/.zcode/skills/` —— 那是全局库，会污染所有项目。",
      "   frontmatter 只写 name / description / when_to_use / license / metadata。",
      "   description 写清「什么时候用」（250 字符截断后注入上下文，触发条件放最前面）。",
      "   写完一句话报路径。",
      "   若这条东西只会在用户明确下令时才跑（多步、有副作用），改写成命令 `" +
        commandsDirForMsg + "/<kebab-name>.md` —— 命令只能人调，不占 skill 清单预算。",
      "",
      "B. 确实没什么可复用（纯一次性操作 / 项目特有细节 / 已在其他 skill 覆盖）→ ",
      "   直接说明「本轮无需沉淀，原因：…」，不要写文件。",
      "",
      "不要因为被催就硬写低质量 skill —— 每条都占每轮注入的预算。",
    ].join("\n")
  );
} catch (err) {
  emitFailOpen(err); // fail-open：提醒发不出去就算了，绝不阻塞会话收尾；遥测里留一笔
}
