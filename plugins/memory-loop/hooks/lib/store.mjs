// 事实候选收件箱的读写。全部同步 IO —— 命令退出前必须已经写完。
//
// 形态：一条事实一个文件，放在 <memoryDir>/inbox/<内容指纹>.json。
//
// 为什么不是追加式 jsonl：收件箱要随仓库在多台设备之间同步（私人仓入库）。两台设备
// 各自往同一个文件尾追加，合并时必冲突；各写各的文件永不冲突。
// 文件名 = 类型 + 事实正文的指纹：同一条事实写两次落在同一个文件上，天然去重
// （重复写入不覆盖已有记录，只补它缺的来源 —— 见 addFact）。

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 事实类型。 */
export const FACT_TYPES = ["convention", "pitfall", "fact", "preference", "pointer"];
export const CONFIDENCE_LEVELS = ["high", "medium", "low"];
export const SIGNAL_TYPES = ["test_red_to_green", "review_finding", "user_correction"];
export const VERIFY_KINDS = ["file_exists", "commit", "command"];
export const FACT_MAX_CHARS = 600;
export const EVIDENCE_MAX_CHARS = 300;
export const SUPERSEDES_MAX_CHARS = 300;
export const FILE_MAX_CHARS = 200;
export const VERIFY_REF_MAX_CHARS = 200;

const INBOX_DIR = "inbox";
const COMMIT_SHA_RE = /^[0-9a-fA-F]{7,40}$/;

const DESTRUCTIVE_CMD_PATTERNS = [
  // 多行注入、命令替换、反引号子壳
  /[\r\n`]|\$\(/,
  // 破坏性文件/目录/权限命令（含路径前缀、引号包裹、Windows 后缀与子壳括号）
  /(?:^|[;&|(\s])(?:["']?(?:[A-Za-z]:)?(?:[^\s"'/\\]*[/\\])*["']?)?(?:rm|rmdir|del|erase|rd|shred|mkfs|dd|format|diskpart|remove-item|clear-content|set-content|add-content|new-item|out-file|truncate|mv|move-item|rename-item|copy-item|cp|chmod|chown|tee|touch|xargs|eval|exec|iex|invoke-expression)(?:\.exe|\.cmd|\.bat|\.ps1)?\b/i,
  // 二次外壳调用（bash -c / sh -c / cmd /c / powershell -c 等）
  /(?:^|[;&|(\s])(?:["']?(?:[A-Za-z]:)?(?:[^\s"'/\\]*[/\\])*["']?)?(?:(?:ba|z|da|a)?sh(?:\.exe)?\s+-[a-z]*c\b|cmd(?:\.exe)?\s+\/[ck]\b|(?:powershell|pwsh)(?:\.exe)?\s+-(?:c|command|enc|encodedcommand)\b)/i,
  // sed 原地修改
  /(?:^|[;&|(\s/\\])sed(?:\.exe)?\b[^\n;|&]*\s-i\b/i,
  // git 破坏性子命令（允许中间夹带 -C / -c / --git-dir 等全局参数）
  /\bgit(?:\.exe)?(?:\s+(?:-[A-Za-z](?:\s+\S+)?|--[a-z-]+(?:=\S+)?))*\s+(?:push|reset|clean|checkout|restore|branch\s+-[dD]|rebase|cherry-pick|revert|commit|merge|tag\s+-d|stash\s+(?:drop|clear|pop)|switch\s+-f|am|apply|rm|mv)\b/i,
  // 包发布/撤销
  /\b(?:npm|pnpm|yarn)(?:\.cmd)?\s+(?:publish|unpublish|deprecate)\b/i,
  // 重定向写文件（含 1> / 2> / &> / >| / 无空格 >file，放行 2>&1 / 1>&2 / => / ->）
  /(?<![=-])>>?\|?(?!&\d)/,
  // 内联脚本（如 node -e / python -c）中的破坏性文件系统或子进程调用
  /\b(?:rmSync|unlinkSync|unlink|rmdirSync|writeFileSync|writeFile|appendFileSync|truncateSync|renameSync|execSync|spawnSync|child_process)\b/,
  /\b(?:os\.remove|os\.unlink|shutil\.rmtree|subprocess\.)\b/,
];

/** 检查 command 类 verify 指令是否包含破坏性写入。 */
export function isDestructiveCommand(cmd) {
  const s = String(cmd ?? "").trim();
  if (!s) return false;
  return DESTRUCTIVE_CMD_PATTERNS.some((re) => re.test(s));
}

/** 校验并规整 verify 声明。 */
export function normalizeVerify(verify) {
  if (verify === undefined || verify === null) return { value: undefined };
  if (typeof verify !== "object" || Array.isArray(verify)) {
    return { error: "verify 必须是 { kind, ref } 对象" };
  }
  const kind = typeof verify.kind === "string" ? verify.kind.trim().toLowerCase() : "";
  if (!VERIFY_KINDS.includes(kind)) {
    return { error: `未知 verify.kind「${verify.kind}」—— 只认 ${VERIFY_KINDS.join(" / ")}` };
  }
  const rawRef = typeof verify.ref === "string" ? verify.ref.trim() : "";
  if (!rawRef) return { error: "verify.ref 不能为空" };
  if (rawRef.length > VERIFY_REF_MAX_CHARS) {
    return { error: `verify.ref 超过上限 ${VERIFY_REF_MAX_CHARS} 字符` };
  }
  if (kind === "file_exists") {
    const normRef = rawRef.replace(/\\/g, "/");
    if (normRef.startsWith("/") || /^[a-zA-Z]:/.test(normRef) || normRef.split("/").includes("..")) {
      return { error: `verify.ref 非法相对路径（禁止绝对路径与 .. 逃逸）：${rawRef}` };
    }
    return { value: { kind, ref: normRef } };
  }
  if (kind === "commit") {
    if (!COMMIT_SHA_RE.test(rawRef)) {
      return { error: `verify.ref 必须是 7-40 位十六进制 Git commit SHA：${rawRef}` };
    }
    return { value: { kind, ref: rawRef } };
  }
  if (isDestructiveCommand(rawRef)) {
    return { error: `verify.ref 拒绝破坏性写入指令：${rawRef}` };
  }
  return { value: { kind, ref: rawRef } };
}

/** 内容指纹：只取类型与事实正文，首尾空白不计。 */
export function factId(type, fact) {
  return createHash("sha256").update(`${type}\u0000${String(fact).trim()}`).digest("hex").slice(0, 16);
}

/** 校验并规整一条事实。成功返回 { record }，否则 { error }（绝不抛错）。 */
export function normalizeFact({ type, fact, evidence, files, confidence, supersedes, signal, verify } = {}) {
  if (!FACT_TYPES.includes(type)) {
    return { error: `未知类型「${type}」—— 只认 ${FACT_TYPES.join(" / ")}` };
  }
  const text = typeof fact === "string" ? fact.split(/\r?\n/).map((l) => l.trim()).join("\n").trim() : "";
  if (!text) return { error: "事实正文为空" };
  if (text.length > FACT_MAX_CHARS) {
    return { error: `事实正文 ${text.length} 字符，超过上限 ${FACT_MAX_CHARS} —— 收成一句话，细节留给来源说明` };
  }
  const record = { type, fact: text };
  if (typeof evidence === "string" && evidence.trim()) {
    if (evidence.trim().length > EVIDENCE_MAX_CHARS) {
      return { error: `来源说明超过上限 ${EVIDENCE_MAX_CHARS} 字符` };
    }
    record.evidence = evidence.trim();
  }
  if (Array.isArray(files)) {
    const list = [...new Set(files
      .filter((f) => typeof f === "string" && f.trim())
      .map((f) => f.trim().replace(/\\/g, "/"))
      .filter((f) => f.length <= FILE_MAX_CHARS))];
    if (list.length) record.files = list;
  }
  if (confidence !== undefined && confidence !== null && String(confidence).trim() !== "") {
    const c = String(confidence).trim().toLowerCase();
    if (!CONFIDENCE_LEVELS.includes(c)) {
      return { error: `未知信心等级「${confidence}」—— 只认 ${CONFIDENCE_LEVELS.join(" / ")}` };
    }
    record.confidence = c;
  }
  if (typeof supersedes === "string" && supersedes.trim()) {
    if (supersedes.trim().length > SUPERSEDES_MAX_CHARS) {
      return { error: `supersedes 超过上限 ${SUPERSEDES_MAX_CHARS} 字符` };
    }
    record.supersedes = supersedes.trim();
  }
  if (signal !== undefined && signal !== null && String(signal).trim() !== "") {
    const s = String(signal).trim().toLowerCase();
    if (!SIGNAL_TYPES.includes(s)) {
      return { error: `未知信号类型「${signal}」—— 只认 ${SIGNAL_TYPES.join(" / ")}` };
    }
    record.signal = s;
  }
  if (verify !== undefined && verify !== null) {
    const v = normalizeVerify(verify);
    if (v.error) return { error: v.error };
    if (v.value) record.verify = v.value;
  }
  return { record };
}

export function inboxDir(ctx) {
  return join(ctx.memoryDir, INBOX_DIR);
}

/** 收件箱里的有效候选及其文件名（按写入时间排序）。坏文件、非 .json 一律跳过。 */
function readInbox(ctx) {
  const dir = inboxDir(ctx);
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    try {
      const v = JSON.parse(readFileSync(join(dir, name), "utf-8"));
      if (v && typeof v === "object" && typeof v.fact === "string" && v.fact) out.push({ name, record: v });
    } catch {
      // 坏文件跳过
    }
  }
  return out.sort((a, b) => String(a.record.ts).localeCompare(String(b.record.ts)));
}

/** 待蒸馏的候选（按写入时间排序）。 */
export function listInbox(ctx) {
  return readInbox(ctx).map((e) => e.record);
}

/** 读一个候选文件；不存在、坏文件、形状不对 → null。 */
function readRecord(file) {
  if (!existsSync(file)) return null;
  try {
    const v = JSON.parse(readFileSync(file, "utf-8"));
    return v && typeof v === "object" && typeof v.fact === "string" && v.fact ? v : null;
  } catch {
    return null;
  }
}

/**
 * 写入一条候选。同指纹已存在时不覆盖：保留先写的那份（原时间戳），
 * 只把它缺的来源说明 / 文件补上 —— 去重不能以丢信息为代价。
 * 先写临时文件再改名 —— 原子落盘，不会留下半截文件被当成候选读到。
 */
export function addFact(ctx, input) {
  const n = normalizeFact(input);
  if (n.error) return { error: n.error };
  const id = factId(n.record.type, n.record.fact);
  const dir = inboxDir(ctx);
  const file = join(dir, `${id}.json`);
  try {
    mkdirSync(dir, { recursive: true });
    const existing = readRecord(file);
    let record = { id, ts: new Date().toISOString(), ...n.record };
    if (existing) {
      record = { ...existing };
      if (!record.evidence && n.record.evidence) record.evidence = n.record.evidence;
      if (!record.files && n.record.files) record.files = n.record.files;
      if (!record.confidence && n.record.confidence) record.confidence = n.record.confidence;
      if (!record.supersedes && n.record.supersedes) record.supersedes = n.record.supersedes;
      if (!record.signal && n.record.signal) record.signal = n.record.signal;
      if (!record.verify && n.record.verify) record.verify = n.record.verify;
      if (JSON.stringify(record) === JSON.stringify(existing)) {
        return { added: false, id, duplicate: true, pending: listInbox(ctx).length }; // 没有新信息，不写
      }
    }
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, "utf-8");
    renameSync(tmp, file);
    return { added: true, id, duplicate: !!existing, pending: listInbox(ctx).length };
  } catch (e) {
    return { error: `写入收件箱失败：${String(e?.message ?? e)}` };
  }
}

/**
 * 清空收件箱（蒸馏完成后调用）。只清有效候选；坏文件与其它文件原样留着，
 * 所以目录清不空时也不删目录。返回清掉的条数。
 */
export function clearInbox(ctx) {
  const dir = inboxDir(ctx);
  if (!existsSync(dir)) return { cleared: 0, pending: 0 };
  let cleared = 0;
  for (const { name } of readInbox(ctx)) {
    try {
      rmSync(join(dir, name));
      cleared += 1;
    } catch {
      // 单个删不掉不影响其余；留到下次
    }
  }
  try {
    rmdirSync(dir); // 只能删空目录；抛错说明里面还有别的文件，留着
  } catch {
    // 目录非空：保留
  }
  return { cleared, pending: listInbox(ctx).length };
}

/**
 * 按 ID 列表移除指定收件箱候选（供 Delta 蒸餾只清已併入條目）。
 * 忽略非法 ID 或不存在的文件；目录清空后自动删除。
 */
export function removeInboxIds(ctx, ids) {
  const dir = inboxDir(ctx);
  if (!existsSync(dir)) return { removed: 0, pending: 0 };
  const idSet = new Set(
    (Array.isArray(ids) ? ids : [])
      .map((id) => String(id ?? "").trim())
      .filter((id) => /^[A-Za-z0-9_-]+$/.test(id)),
  );
  if (idSet.size === 0) return { removed: 0, pending: listInbox(ctx).length };
  let removed = 0;
  for (const { name, record } of readInbox(ctx)) {
    const fileStem = name.slice(0, -5);
    if (!idSet.has(record.id) && !idSet.has(fileStem)) continue;
    try {
      rmSync(join(dir, name));
      removed += 1;
    } catch {
      // 单个删不掉不影响其余
    }
  }
  try {
    rmdirSync(dir);
  } catch {
    // 目录非空：保留
  }
  return { removed, pending: listInbox(ctx).length };
}
