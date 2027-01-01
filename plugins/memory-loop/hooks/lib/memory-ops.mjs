// memory-loop P0+P1 核心操作（零外部依赖，纯 Node 内置模块）：
//   - 蒸馏门槛预警（数量 / 最旧天数，摘要上限 800 字符）
//   - 注入相关性排序（[pin] / 路径亲和 / 类型 / 时效，解析失败回退按行截断）
//   - 确定性 audit（断径 / 超限 / 积压 / 长寿未复核，过滤示例路径）
//   - 零依赖 search（跨 MEMORY.md / topics/*.md / 可选 archive/*.md）
//   - 软删 archive（必填 reason，先原子写 archive/YYYY-MM.md 再原子更新活跃档）
//   - 原子写 MEMORY.md（备份 → tmp → rename → 校验）

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDestructiveCommand, listInbox, normalizeVerify, removeInboxIds } from "./store.mjs";
import {
  computeUtilityScore,
  loadUtilityLedger,
  lookupMemoryUtility,
  markUtilityArchived,
  memoryEntryKey,
  migrateUtilityKey,
} from "./utility.mjs";
import {
  RETIREMENT_ZERO_HIT_DAYS,
  appendMetricsEvent,
  collectRetirementCandidates,
  computeMemoryMetrics,
} from "./metrics.mjs";

export const DEFAULT_CLI_PATH = fileURLToPath(new URL("./project.mjs", import.meta.url));

export const DEFAULT_MAX_CHARS = 4000;
export const DEFAULT_DISTILL_THRESHOLD = 5;
export const DEFAULT_DISTILL_MAX_AGE_DAYS = 14;
export const DEFAULT_STALE_DAYS = 180;
export const DISTILL_SUMMARY_MAX_CHARS = 800;
export const WARN_USAGE_RATIO = 0.8;
export const DEFAULT_VERIFY_GIT_TIMEOUT_MS = 1500;
export const DEFAULT_VERIFY_CMD_TIMEOUT_MS = 10000;
export const DELTA_OPS = ["ADD", "EDIT", "SUPERSEDE", "ARCHIVE"];
export const VERIFY_STATUS = {
  VERIFIED: "VERIFIED",
  UNVERIFIED: "UNVERIFIED",
  NO_VERIFY: "NO_VERIFY",
};

const DATE_RE = /\b(20\d{2}-\d{2}-\d{2})\b/g;
const KNOWN_ROOT_DIRS = new Set([".agents", ".zcode", ".minimax", ".github", "plugins", "skills", "subagents", "scripts", "tests", "docs", "src", "app", "packages", "lib", "cmd", "internal"]);

/** 原子写文本：先写同目录 .tmp，再 renameSync 覆盖目标。 */
export function writeTextAtomic(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, content, "utf-8");
  renameSync(tmp, filePath);
}

/** 原子写 MEMORY.md：先备 .MEMORY.md.bak → tmp → rename → 校验。 */
export function writeMemoryAtomic(ctx, content) {
  const text = String(content ?? "");
  if (!text.trim()) return { error: "MEMORY.md 内容为空，拒绝写入" };
  if (!text.includes("<!-- memory-loop -->")) {
    return { error: "MEMORY.md 缺少首行标记 <!-- memory-loop -->，拒绝写入" };
  }
  const memFile = join(ctx.memoryDir, "MEMORY.md");
  const bakFile = join(ctx.memoryDir, ".MEMORY.md.bak");
  try {
    mkdirSync(ctx.memoryDir, { recursive: true });
    if (existsSync(memFile)) {
      writeTextAtomic(bakFile, readFileSync(memFile, "utf-8"));
    }
    writeTextAtomic(memFile, text);
    const verified = readFileSync(memFile, "utf-8");
    if (verified !== text) return { error: "写入校验失败：落盘内容不一致" };
    return {
      written: true,
      file: memFile,
      backup: existsSync(bakFile) ? bakFile : null,
      chars: verified.length,
      bytes: Buffer.byteLength(verified, "utf-8"),
    };
  } catch (e) {
    return { error: `写入 MEMORY.md 失败：${String(e?.message ?? e)}` };
  }
}

/** 列出子目录下全部 .md 文件（按文件名排序）。 */
export function listLayerFiles(ctx, subdir) {
  const dir = join(ctx.memoryDir, subdir);
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .sort()
      .map((name) => ({ name, rel: `${subdir}/${name}`, abs: join(dir, name) }));
  } catch {
    return [];
  }
}

/** 计算收件箱最旧条目的天数（无有效 ts 返回 0）。 */
export function oldestPendingDays(records, now = Date.now()) {
  let oldestMs = Infinity;
  for (const r of records) {
    const ms = Date.parse(r?.ts);
    if (Number.isFinite(ms) && ms < oldestMs) oldestMs = ms;
  }
  if (!Number.isFinite(oldestMs)) return 0;
  return Math.max(0, Math.floor((now - oldestMs) / 86400000));
}

/** 生成 SessionStart 的收件箱提示（达门槛时附 ≤800 字符摘要，引导 --dry-run 两阶段确认）。 */
export function formatInboxHint(records, { memoryDir, cliPath = DEFAULT_CLI_PATH, threshold = DEFAULT_DISTILL_THRESHOLD, maxAgeDays = DEFAULT_DISTILL_MAX_AGE_DAYS, now = Date.now() } = {}) {
  const pending = records.length;
  if (pending === 0) return null;
  const ageDays = oldestPendingDays(records, now);
  const overThreshold = pending >= threshold || ageDays >= maxAgeDays;
  const inboxPath = join(memoryDir, "inbox");

  if (!overThreshold) {
    return (
      `[memory-loop] 收件箱有 ${pending} 条待蒸馏的事实候选（${inboxPath}）。` +
      `需要时运行 /memory-loop 蒸馏进 MEMORY.md —— 不运行也没关系，不影响当前任务。`
    );
  }

  const reason = pending >= threshold
    ? `已达 ${pending}/${threshold} 条门槛`
    : `最旧候选已积压 ${ageDays} 天（门槛 ${maxAgeDays} 天）`;
  const header =
    `[memory-loop] 收件箱有 ${pending} 条待蒸馏预警（${reason}，${inboxPath}）。` +
    `建议运行 /memory-loop --dry-run 先生成 MEMORY.md 变更 diff，待确认后再原子写入并清空收件箱：\n`;

  const lines = [];
  let used = 0;
  let omitted = 0;
  for (const r of records) {
    const date = typeof r.ts === "string" ? r.ts.slice(0, 10) : "unknown";
    const sup = r.supersedes ? ` [supersedes: ${r.supersedes.slice(0, 40)}]` : "";
    const oneLine = `- [${r.type}] ${r.fact.replace(/\s+/g, " ").slice(0, 110)}${sup} (${date})`;
    if (used + oneLine.length + 1 > DISTILL_SUMMARY_MAX_CHARS) {
      omitted += 1;
      continue;
    }
    lines.push(oneLine);
    used += oneLine.length + 1;
  }
  const normCli = String(cliPath).replace(/\\/g, "/");
  if (omitted > 0) lines.push(`…另有 ${omitted} 条候选（运行 node '${normCli}' pending 查看全部）`);
  return header + lines.join("\n");
}

/**
 * 解析 Markdown 记忆文件为「头部 + 分节 + 多行列表条目」。
 * 条目边界：列首 `- ` / `* ` 为新条目，其后的缩进延续行（含缩进子列表）归属同一条目，
 * 直到空行、下一个列首列表项或标题为止。
 * 供排序注入、archive 软删与 HTML 检视器共用同一模型。
 * 当没有列表条目时返回 null（默认要求含 ##/### 标题；allowNoHeading=true 时允许无标题文件）。
 */
export function parseMemoryEntries(markdown, { allowNoHeading = false } = {}) {
  const normalized = String(markdown ?? "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const headerLines = [];
  const sections = [];
  let currentSection = null;
  let currentEntry = null;
  let entryCount = 0;

  const ensureImplicitSection = () => {
    if (!currentSection) {
      currentSection = { heading: "", title: "", entries: [], preamble: [] };
      sections.push(currentSection);
    }
  };

  const flushEntry = () => {
    if (currentEntry && currentSection) {
      currentSection.entries.push(currentEntry);
      entryCount += 1;
    }
    currentEntry = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const hMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (hMatch && (hMatch[1].length >= 2 || allowNoHeading)) {
      flushEntry();
      currentSection = { heading: line, title: hMatch[2].trim(), entries: [], preamble: [] };
      sections.push(currentSection);
      continue;
    }
    if (!currentSection && !allowNoHeading) {
      headerLines.push(line);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      flushEntry();
      ensureImplicitSection();
      currentEntry = { lines: [line], startLine: i + 1, endLine: i + 1, sectionTitle: currentSection.title };
    } else if (currentEntry) {
      if (line.trim() === "") {
        flushEntry();
      } else {
        currentEntry.lines.push(line);
        currentEntry.endLine = i + 1;
      }
    } else if (currentSection && line.trim() !== "") {
      currentSection.preamble.push(line);
    } else if (!currentSection) {
      headerLines.push(line);
    }
  }
  flushEntry();

  if (sections.length === 0 || entryCount === 0) return null;
  return { header: headerLines.join("\n").trimEnd(), sections, entryCount };
}

/** 提取一条文本里最新日期（毫秒），无日期返回 0。 */
function latestDateMs(text) {
  let max = 0;
  for (const m of String(text).matchAll(DATE_RE)) {
    const ms = Date.parse(m[1]);
    if (Number.isFinite(ms) && ms > max) max = ms;
  }
  return max;
}

/** 判斷單條記憶是否命中工作樹異動路徑（供排序加權與 SessionStart HIT 計分共用）。 */
export function matchesChangedPath(raw, changedPaths) {
  if (!Array.isArray(changedPaths) || changedPaths.length === 0) return false;
  const lower = String(raw ?? "").toLowerCase();
  for (const p of changedPaths) {
    const norm = String(p).replace(/\\/g, "/").toLowerCase();
    if (!norm) continue;
    const base = basename(norm);
    const top = norm.split("/")[0];
    if (lower.includes(norm) || (base.length >= 4 && lower.includes(base)) || (top.length >= 3 && lower.includes(`${top}/`))) {
      return true;
    }
  }
  return false;
}

/** 给单条记忆打相关性分数（baseScore + utilityDelta）。 */
function scoreEntry(raw, sectionTitle, changedPaths, now, utilityLedger = null) {
  let score = 0;
  if (/\[pin\]/i.test(raw) || /核心|必读|索引|topics\//i.test(sectionTitle) || /topics\/[\w.-]+\.md/.test(raw)) {
    score += 10;
  }
  if (matchesChangedPath(raw, changedPaths)) {
    score += 3;
  }
  if (/pitfall|坑|根因|挂人|convention|口径|约定|红线/i.test(raw)) score += 2;
  else if (/fact|实测|实证|环境/i.test(raw)) score += 1;

  const dMs = latestDateMs(raw);
  if (dMs > 0 && now - dMs <= 30 * 86400000) score += 1;

  if (utilityLedger) {
    const lookup = lookupMemoryUtility(utilityLedger, raw);
    if (lookup?.entry) {
      score += computeUtilityScore(lookup.entry).utilityDelta;
    }
  }
  return score;
}

/**
 * 注入相关性排序与裁剪：
 * - 未超 maxChars 原样返回；
 * - 超限时按 [pin]/topics 索引 > 路径亲和 > 类型 > 时效 + Utility Ledger 降权选入条目，保留原分节顺序；
 * - 解析失败时回退按行截断；
 * - 被裁条目在尾部附索引提示。
 */
export function rankAndSelectMemory(markdown, { maxChars = DEFAULT_MAX_CHARS, changedPaths = [], now = Date.now(), memFile = "MEMORY.md", utilityLedger = null } = {}) {
  const mem = String(markdown ?? "").trim();
  if (!mem) return { text: "", truncated: false, droppedCount: 0, droppedTopics: [], fallback: false, selectedEntries: [] };
  if (mem.length <= maxChars) {
    const parsedAll = parseMemoryEntries(mem, { allowNoHeading: true });
    const selectedEntries = parsedAll
      ? parsedAll.sections.flatMap((sec) => sec.entries.map((ent) => ent.lines.join("\n")))
      : [];
    return { text: mem, truncated: false, droppedCount: 0, droppedTopics: [], fallback: false, selectedEntries };
  }

  const parsed = parseMemoryEntries(mem);
  if (!parsed) {
    const cut = mem.lastIndexOf("\n", maxChars);
    const body = mem.slice(0, cut > maxChars * 0.8 ? cut : maxChars);
    return {
      text: `${body}\n…（已截断，完整内容见 ${memFile}）`,
      truncated: true,
      droppedCount: 0,
      droppedTopics: [],
      fallback: true,
      selectedEntries: [],
    };
  }

  const flat = [];
  parsed.sections.forEach((sec, sIdx) => {
    sec.entries.forEach((ent, eIdx) => {
      const raw = ent.lines.join("\n");
      flat.push({
        sIdx,
        eIdx,
        sectionTitle: sec.title,
        heading: sec.heading,
        raw,
        score: scoreEntry(raw, sec.title, changedPaths, now, utilityLedger),
      });
    });
  });

  // 按分数降序，同分保留原文档顺序
  const ranked = [...flat].sort((a, b) => b.score - a.score || a.sIdx - b.sIdx || a.eIdx - b.eIdx);

  const footerReserve = 120;
  const budget = Math.max(200, maxChars - footerReserve);
  const headerPart = parsed.header ? `${parsed.header}\n` : "";
  let used = headerPart.length;
  const selected = new Set();
  const usedSections = new Set();

  for (const item of ranked) {
    const headingCost = usedSections.has(item.sIdx) ? 0 : item.heading.length + 2;
    const cost = headingCost + item.raw.length + 1;
    if (used + cost <= budget) {
      selected.add(item);
      usedSections.add(item.sIdx);
      used += cost;
    }
  }

  // 如果因为单条超长导致 0 条入选，回退按行截断
  if (selected.size === 0) {
    const cut = mem.lastIndexOf("\n", maxChars);
    const body = mem.slice(0, cut > maxChars * 0.8 ? cut : maxChars);
    return {
      text: `${body}\n…（已截断，完整内容见 ${memFile}）`,
      truncated: true,
      droppedCount: flat.length,
      droppedTopics: [...new Set(flat.map((x) => x.sectionTitle))],
      fallback: true,
      selectedEntries: [],
    };
  }

  const dropped = flat.filter((x) => !selected.has(x));
  const droppedTopics = [...new Set(dropped.map((x) => x.sectionTitle))];

  const outLines = [];
  const selectedEntries = [];
  if (parsed.header) outLines.push(parsed.header);
  parsed.sections.forEach((sec, sIdx) => {
    const picked = flat.filter((x) => x.sIdx === sIdx && selected.has(x));
    if (picked.length === 0) return;
    outLines.push("", sec.heading);
    for (const p of picked) {
      outLines.push(p.raw);
      selectedEntries.push(p.raw);
    }
  });

  const topicNote = droppedTopics.length ? `（主题：${droppedTopics.slice(0, 3).join("、")}${droppedTopics.length > 3 ? "等" : ""}）` : "";
  outLines.push(`…（已按相关性裁剪，另有 ${dropped.length} 条未注入${topicNote}；可用 /memory-loop search 检索或查看 ${memFile}）`);

  return {
    text: outLines.join("\n").trim(),
    truncated: true,
    droppedCount: dropped.length,
    droppedTopics,
    fallback: false,
    selectedEntries,
  };
}

/** 过滤示例/占位符/外部路径，只保留像「仓库内真实相对路径」的候选。 */
export function isRepoPathCandidate(raw, rootEntries) {
  if (typeof raw !== "string") return false;
  const p = raw.trim().replace(/\\/g, "/");
  if (!p || p.length > 200) return false;
  if (/[<>?*{}|"\s]/.test(p) || p.includes("…") || p.includes("...")) return false;
  if (p.startsWith("/") || p.startsWith("~") || p.startsWith("$") || /^[a-zA-Z]:/.test(p)) return false;
  if (/^https?:\/\//i.test(p)) return false;
  if (/(^|\/)(foo|bar|baz|example|sample|your-|xxx|path\/to)\b/i.test(p)) return false;
  if (!p.includes("/")) return false;
  const first = p.split("/")[0];
  if (first === "." || first === "..") return false;
  return rootEntries.has(first) || KNOWN_ROOT_DIRS.has(first);
}

/** 从 Markdown 正文中抽取反引号里的仓库相对路径（跳过围栏代码块）。 */
function extractBacktickPaths(text, rootEntries) {
  const found = new Set();
  let inFence = false;
  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const m of line.matchAll(/`([^`\n]+)`/g)) {
      const candidate = m[1].trim().replace(/\/+$/, "");
      if (isRepoPathCandidate(candidate, rootEntries)) found.add(candidate);
    }
  }
  return [...found];
}

/** 确定性审计：断径 / 超限 / 积压 / 长寿未复核 / 收件箱 verify 重验、矛盾侦测、退役清单与可选 SNR 指标。 */
export function auditMemory(ctx, {
  maxChars = DEFAULT_MAX_CHARS,
  threshold = DEFAULT_DISTILL_THRESHOLD,
  maxAgeDays = DEFAULT_DISTILL_MAX_AGE_DAYS,
  staleDays = DEFAULT_STALE_DAYS,
  zeroHitDays = RETIREMENT_ZERO_HIT_DAYS,
  runVerify = false,
  includeMetrics = false,
  now = Date.now(),
} = {}) {
  const memFile = join(ctx.memoryDir, "MEMORY.md");
  const memExists = existsSync(memFile);
  const memText = memExists ? readFileSync(memFile, "utf-8") : "";
  const chars = memText.trim().length;
  const usageRatio = maxChars > 0 ? Number((chars / maxChars).toFixed(3)) : 0;
  const truncated = chars > maxChars;
  const nearLimit = usageRatio >= WARN_USAGE_RATIO;

  const inbox = listInbox(ctx);
  const ageDays = oldestPendingDays(inbox, now);
  const pendingOverThreshold = inbox.length >= threshold || ageDays >= maxAgeDays;

  const topics = listLayerFiles(ctx, "topics");
  const archive = listLayerFiles(ctx, "archive");

  const rootEntries = new Set();
  try {
    for (const n of readdirSync(ctx.root)) rootEntries.add(n);
  } catch {}

  const brokenPaths = [];
  const staleEntries = [];
  const scanFiles = [];
  if (memExists) scanFiles.push({ rel: "MEMORY.md", text: memText });
  for (const t of topics) {
    try {
      scanFiles.push({ rel: t.rel, text: readFileSync(t.abs, "utf-8") });
    } catch {}
  }

  for (const f of scanFiles) {
    for (const ref of extractBacktickPaths(f.text, rootEntries)) {
      if (!existsSync(join(ctx.root, ref))) {
        brokenPaths.push({ file: f.rel, ref });
      }
    }
    const lines = f.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!/^\s*[-*]\s+/.test(lines[i])) continue;
      const dMs = latestDateMs(lines[i]);
      if (dMs > 0) {
        const days = Math.floor((now - dMs) / 86400000);
        if (days > staleDays) {
          staleEntries.push({ file: f.rel, line: i + 1, ageDays: days, preview: lines[i].trim().slice(0, 100) });
        }
      }
    }
  }

  for (const rec of inbox) {
    for (const ref of rec.files ?? []) {
      if (isRepoPathCandidate(ref, rootEntries) && !existsSync(join(ctx.root, ref))) {
        brokenPaths.push({ file: `inbox/${rec.id}.json`, ref });
      }
    }
  }

  const inboxVerification = verifyInbox(ctx, inbox, { runCommand: runVerify });
  const conflicts = detectConflicts(ctx, inbox);
  const ledger = loadUtilityLedger(ctx);
  const activeEntries = loadActiveMemoryEntries(ctx);
  const { candidates: retirementCandidates, pinWarnings } = collectRetirementCandidates({
    activeEntries,
    ledger,
    brokenPaths,
    conflicts,
    inboxVerification,
    now,
    zeroHitDays,
  });

  const warnings = [];
  if (truncated) warnings.push(`MEMORY.md 已超出注入上限（${chars}/${maxChars} 字符，${Math.round(usageRatio * 100)}%），将触发相关性裁剪`);
  else if (nearLimit) warnings.push(`MEMORY.md 接近注入上限（${chars}/${maxChars} 字符，${Math.round(usageRatio * 100)}% ≥ 80%）`);
  if (pendingOverThreshold) warnings.push(`收件箱待蒸馏积压：${inbox.length} 条（最旧 ${ageDays} 天）`);
  if (brokenPaths.length > 0) warnings.push(`发现 ${brokenPaths.length} 处引用路径已不存在（疑似过时）`);
  if (staleEntries.length > 0) warnings.push(`发现 ${staleEntries.length} 条超过 ${staleDays} 天未复核的条目`);
  if (inboxVerification.unverified > 0) {
    warnings.push(`发现 ${inboxVerification.unverified} 条收件箱候选 verify 重验未通过（UNVERIFIED）`);
  }
  if (conflicts.length > 0) {
    warnings.push(`发现 ${conflicts.length} 处收件箱候选与活跃记忆冲突（CONFLICT）`);
  }
  for (const pw of pinWarnings) {
    warnings.push(pw.message);
  }
  const negUtilityCount = retirementCandidates.filter((c) =>
    c.reasons.some((r) => r.code === "negative_utility"),
  ).length;
  if (negUtilityCount > 0 && pinWarnings.length < negUtilityCount) {
    warnings.push(`发现 ${negUtilityCount} 条负效用过高条目（downvotes >= 2 且 downvotes > upvotes），建议复检或 ARCHIVE`);
  }

  let metrics = null;
  if (includeMetrics) {
    metrics = computeMemoryMetrics(ctx, {
      activeEntries,
      memoryChars: chars,
      maxChars,
      ledger,
      now,
    });
    if (metrics.snr.status === "RED") {
      warnings.push(
        `沉淀信噪比（SNR）偏低：${Math.round(metrics.snr.value * 100)}% < 60%（${metrics.snr.mergedCount}/${metrics.snr.inboxTotal}），建议收紧外部信号触发门槛`,
      );
    }
    if (metrics.repeatPitfall30d.status === "RED") {
      warnings.push(`30 天内发生 ${metrics.repeatPitfall30d.count} 次重复踩坑，请检查既有规则描述触发词或转为强约束测试`);
    }
  }

  return {
    ok: warnings.length === 0,
    warnings,
    memory: { exists: memExists, chars, maxChars, usageRatio, truncated, nearLimit },
    inbox: { pending: inbox.length, oldestPendingDays: ageDays, threshold, maxAgeDays, overThreshold: pendingOverThreshold },
    inboxVerification,
    conflicts,
    topics: { count: topics.length, files: topics.map((t) => t.rel) },
    archive: { count: archive.length, files: archive.map((a) => a.rel) },
    brokenPaths,
    staleEntries,
    retirementCandidates,
    pinWarnings,
    ...(includeMetrics ? { metrics } : {}),
  };
}

/** 零依赖全文检索（支持空格分词 AND、topic 过滤、路径过滤、可选包含 archive）。 */
export function searchMemory(ctx, { query = "", topic = "", pathFilter = "", includeArchive = false } = {}) {
  const terms = String(query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const pathNorm = String(pathFilter ?? "").trim().replace(/\\/g, "/").toLowerCase();
  const topicNorm = String(topic ?? "").trim().replace(/\.md$/i, "").toLowerCase();

  const targets = [];
  const memFile = join(ctx.memoryDir, "MEMORY.md");
  if (!topicNorm && existsSync(memFile)) {
    targets.push({ rel: "MEMORY.md", abs: memFile, layer: "memory" });
  }
  for (const t of listLayerFiles(ctx, "topics")) {
    const slug = t.name.replace(/\.md$/i, "").toLowerCase();
    if (topicNorm && slug !== topicNorm) continue;
    targets.push({ rel: t.rel, abs: t.abs, layer: "topics" });
  }
  if (includeArchive && !topicNorm) {
    for (const a of listLayerFiles(ctx, "archive")) {
      targets.push({ rel: a.rel, abs: a.abs, layer: "archive" });
    }
  }

  const hits = [];
  for (const t of targets) {
    let text = "";
    try {
      text = readFileSync(t.abs, "utf-8");
    } catch {
      continue;
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const lower = line.toLowerCase();
      if (terms.length > 0 && !terms.every((term) => lower.includes(term))) continue;
      if (pathNorm && !lower.includes(pathNorm)) continue;
      hits.push({ file: t.rel, line: i + 1, layer: t.layer, text: line.trim() });
    }
  }

  return { query: String(query ?? "").trim(), count: hits.length, hits };
}

/**
 * 软删归档（删除 = supersede/archive，非真删，永不自动 commit）：
 *   1. 先原子追加到 <memoryDir>/archive/YYYY-MM.md
 *   2. 再原子更新原活跃档移除该行
 */
export function archiveEntry(ctx, { match, from = "MEMORY.md", reason, replacedBy = "", now = Date.now() } = {}) {
  const mText = String(match ?? "").trim();
  const rText = String(reason ?? "").trim();
  if (!mText) return { error: "缺少 --match（要归档的条目关键词或原文片段）" };
  if (!rText) return { error: "缺少 --reason（软删归档必须说明淘汰或取代原因）" };

  const relFrom = String(from || "MEMORY.md").trim().replace(/\\/g, "/");
  if (relFrom.startsWith("/") || /^[a-zA-Z]:/.test(relFrom) || relFrom.split("/").includes("..")) {
    return { error: `非法的 --from 路径：${relFrom}` };
  }
  const srcAbs = resolve(ctx.memoryDir, relFrom);
  if (!srcAbs.startsWith(resolve(ctx.memoryDir))) {
    return { error: `来源文件超出 memoryDir：${relFrom}` };
  }
  if (!existsSync(srcAbs)) return { error: `找不到来源文件：${relFrom}` };

  const raw = readFileSync(srcAbs, "utf-8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const parsed = parseMemoryEntries(raw, { allowNoHeading: true });
  const allEntries = parsed ? parsed.sections.flatMap((s) => s.entries) : [];
  const matchedEntry = allEntries.find((e) => e.lines.join("\n").toLowerCase().includes(mText.toLowerCase()));
  if (!matchedEntry) return { error: `在 ${relFrom} 中未匹配到含「${mText}」的列表条目` };

  const startIdx = matchedEntry.startLine - 1;
  const endIdx = matchedEntry.endLine - 1;
  const removedBlock = lines.slice(startIdx, endIdx + 1);
  const removedLine = removedBlock.join("\n");
  const d = new Date(now);
  const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  const ymd = `${ym}-${String(d.getUTCDate()).padStart(2, "0")}`;
  const archiveRel = `archive/${ym}.md`;
  const archiveAbs = join(ctx.memoryDir, "archive", `${ym}.md`);
  const rep = replacedBy && String(replacedBy).trim() ? ` | replaced_by: ${String(replacedBy).trim()}` : "";
  const firstCleaned = removedBlock[0].replace(/^[-*]\s+/, "");
  const contLines = removedBlock.slice(1).map((l) => (l.startsWith("  ") ? l : `  ${l}`));
  const archiveLine = [
    `- [superseded ${ymd} | from: ${relFrom} | reason: ${rText}${rep}] ${firstCleaned}`,
    ...contLines,
  ].join("\n");

  try {
    // 第 1 步：先原子写归档文件
    const existingArchive = existsSync(archiveAbs)
      ? readFileSync(archiveAbs, "utf-8").replace(/\s*$/, "")
      : `# Memory Archive (${ym})`;
    writeTextAtomic(archiveAbs, `${existingArchive}\n${archiveLine}\n`);

    // 第 2 步：再原子更新原活跃档（整段移出，不留孤儿延续行）
    const remaining = [...lines.slice(0, startIdx), ...lines.slice(endIdx + 1)].join(eol);
    writeTextAtomic(srcAbs, remaining);

    // 第 3 步：Utility Ledger 标记 archived（fail-open，账本无该键时静默略过）
    markUtilityArchived(ctx, memoryEntryKey(removedLine), { now });

    return {
      archived: true,
      from: relFrom,
      archiveFile: archiveRel,
      removedLine: removedLine.trim(),
      removedLines: removedBlock.length,
      archiveLine,
    };
  } catch (e) {
    return { error: `归档失败：${String(e?.message ?? e)}` };
  }
}

// ---------------------------------------------------------------------------
// skill-forge v2 Phase 1：Verify 重验、矛盾侦测与结构化 Delta 原子套用
// ---------------------------------------------------------------------------

/**
 * 对单条收件箱候选执行 verify 重验：
 * - 无 verify 字段 → NO_VERIFY
 * - file_exists → 检查仓库内相对路径存在性（防逃逸）
 * - commit → `git cat-file -e <ref>^{commit}`（超时 1,500ms）
 * - command → 仅在 runCommand=true 时执行，拒绝破坏性写入指令（默认超时 10,000ms）
 */
export function verifyCandidate(ctx, record, {
  runCommand = false,
  gitTimeoutMs = DEFAULT_VERIFY_GIT_TIMEOUT_MS,
  commandTimeoutMs = DEFAULT_VERIFY_CMD_TIMEOUT_MS,
} = {}) {
  const id = record?.id ?? null;
  if (!record || record.verify === undefined || record.verify === null) {
    return { status: VERIFY_STATUS.NO_VERIFY, id, reason: "未附 verify 字段" };
  }
  const normalized = normalizeVerify(record.verify);
  if (normalized.error) {
    return {
      status: VERIFY_STATUS.UNVERIFIED,
      id,
      kind: record.verify?.kind ?? null,
      ref: record.verify?.ref ?? null,
      reason: normalized.error,
    };
  }
  const { kind, ref } = normalized.value;
  if (kind === "file_exists") {
    const rootAbs = resolve(ctx.root);
    const targetAbs = resolve(rootAbs, ref);
    const inside = targetAbs === rootAbs || targetAbs.startsWith(`${rootAbs}${process.platform === "win32" ? "\\" : "/"}`);
    if (!inside) {
      return { status: VERIFY_STATUS.UNVERIFIED, id, kind, ref, reason: `路径超出仓库根：${ref}` };
    }
    if (existsSync(targetAbs)) {
      return { status: VERIFY_STATUS.VERIFIED, id, kind, ref };
    }
    return { status: VERIFY_STATUS.UNVERIFIED, id, kind, ref, reason: `路径不存在：${ref}` };
  }
  if (kind === "commit") {
    const r = spawnSync("git", ["cat-file", "-e", `${ref}^{commit}`], {
      cwd: ctx.root,
      encoding: "utf-8",
      timeout: gitTimeoutMs,
    });
    if (!r.error && r.status === 0) {
      return { status: VERIFY_STATUS.VERIFIED, id, kind, ref };
    }
    return {
      status: VERIFY_STATUS.UNVERIFIED,
      id,
      kind,
      ref,
      reason: r.error ? `git 校验失败：${String(r.error.message ?? r.error)}` : `commit 不存在：${ref}`,
    };
  }
  if (isDestructiveCommand(ref)) {
    return { status: VERIFY_STATUS.UNVERIFIED, id, kind, ref, reason: `拒绝破坏性写入指令：${ref}` };
  }
  if (!runCommand) {
    return {
      status: VERIFY_STATUS.UNVERIFIED,
      id,
      kind,
      ref,
      skipped: true,
      reason: "command 类验证需显式启用 --run-verify 执行",
    };
  }
  const r = spawnSync(ref, {
    cwd: ctx.root,
    shell: true,
    encoding: "utf-8",
    timeout: commandTimeoutMs,
  });
  if (!r.error && r.status === 0) {
    return { status: VERIFY_STATUS.VERIFIED, id, kind, ref, exitCode: 0 };
  }
  return {
    status: VERIFY_STATUS.UNVERIFIED,
    id,
    kind,
    ref,
    exitCode: r.status ?? null,
    reason: r.error ? `指令执行异常：${String(r.error.message ?? r.error)}` : `指令退出码 ${r.status}`,
  };
}

/** 批量重验收件箱候选。 */
export function verifyInbox(ctx, records, opts = {}) {
  const list = Array.isArray(records) ? records : listInbox(ctx);
  let verified = 0;
  let unverified = 0;
  let noVerify = 0;
  const results = [];
  for (const rec of list) {
    const res = verifyCandidate(ctx, rec, opts);
    results.push(res);
    if (res.status === VERIFY_STATUS.VERIFIED) verified += 1;
    else if (res.status === VERIFY_STATUS.UNVERIFIED) unverified += 1;
    else noVerify += 1;
  }
  return { verified, unverified, noVerify, results };
}

const NEGATIVE_ASSERTION_RE = /(?:遗失|遺失|不存在|缺少|缺失|禁用|禁止|不能|不可|不再|移除|已删|已刪|无效|無效|\bmissing\b|\bremoved\b|\bdisabled\b|\bforbidden\b|\bnever\b)/i;
const POSITIVE_ASSERTION_RE = /(?:已回填|已补齐|已補齊|存在|默认|預設|启用|啟用|允许|允許|改为|改為|改用|必须|必須|\bdefault\b|\benabled\b|\badded\b|\brequired\b|\buse\b)/i;

function extractConfigKeys(text) {
  const keys = new Set();
  const s = String(text ?? "");
  for (const m of s.matchAll(/\b[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*\b/g)) keys.add(m[0].toLowerCase());
  for (const m of s.matchAll(/\b[A-Z][A-Z0-9_]{2,}\b/g)) keys.add(m[0].toLowerCase());
  for (const m of s.matchAll(/(?:^|\s)(--[a-z][a-z0-9-]+)/gi)) keys.add(m[1].toLowerCase());
  for (const m of s.matchAll(/`([A-Za-z_][A-Za-z0-9_.-]{2,})`/g)) {
    if (!m[1].includes("/")) keys.add(m[1].toLowerCase());
  }
  return keys;
}

function tokenizeForOverlap(text) {
  const tokens = new Set();
  const s = String(text ?? "").toLowerCase();
  for (const m of s.matchAll(/[a-z0-9_.-]{3,}/g)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(m[0])) continue;
    tokens.add(m[0]);
  }
  for (const m of s.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const seg = m[0];
    for (let i = 0; i < seg.length - 1; i++) tokens.add(seg.slice(i, i + 2));
  }
  return tokens;
}

function overlapRatio(a, b) {
  const minSize = Math.min(a.size, b.size);
  if (minSize < 3) return { ratio: 0, shared: 0 };
  let shared = 0;
  for (const t of a) if (b.has(t)) shared += 1;
  return { ratio: shared / minSize, shared };
}

function loadActiveMemoryEntries(ctx) {
  const active = [];
  const memFile = join(ctx.memoryDir, "MEMORY.md");
  const sources = [];
  if (existsSync(memFile)) sources.push({ rel: "MEMORY.md", abs: memFile });
  for (const t of listLayerFiles(ctx, "topics")) sources.push({ rel: t.rel, abs: t.abs });

  for (const src of sources) {
    let text = "";
    try {
      text = readFileSync(src.abs, "utf-8");
    } catch {
      continue;
    }
    const parsed = parseMemoryEntries(text, { allowNoHeading: true });
    if (!parsed) continue;
    for (const sec of parsed.sections) {
      for (const ent of sec.entries) {
        const raw = ent.lines.join("\n");
        active.push({
          file: src.rel,
          section: sec.title,
          line: ent.startLine,
          endLine: ent.endLine,
          raw,
          lower: raw.toLowerCase(),
          keys: extractConfigKeys(raw),
          tokens: tokenizeForOverlap(raw),
        });
      }
    }
  }
  return active;
}

/**
 * 矛盾侦测：比对收件箱候选与活跃记忆（MEMORY.md + topics/*.md）。
 * 命中以下任一即标 CONFLICT：
 *   1. 显式 supersedes 宣告（建议 SUPERSEDE）
 *   2. 同档 + 同键重叠或正反断言冲突（建议 SUPERSEDE）
 *   3. 同主题高重叠重复（建议 EDIT）
 */
export function detectConflicts(ctx, candidates) {
  const list = Array.isArray(candidates) ? candidates : listInbox(ctx);
  if (list.length === 0) return [];
  const active = loadActiveMemoryEntries(ctx);
  const conflicts = [];

  for (const rec of list) {
    const inboxId = rec.id ?? null;
    const recText = `${rec.fact ?? ""}\n${rec.evidence ?? ""}`;
    const recFiles = (rec.files ?? []).map((f) => String(f).trim().replace(/\\/g, "/").toLowerCase()).filter(Boolean);
    const recKeys = extractConfigKeys(recText);
    const recTokens = tokenizeForOverlap(rec.fact ?? "");
    const recNeg = NEGATIVE_ASSERTION_RE.test(recText);
    const recPos = POSITIVE_ASSERTION_RE.test(recText);
    const matchedActive = new Set();

    if (typeof rec.supersedes === "string" && rec.supersedes.trim()) {
      const sup = rec.supersedes.trim().toLowerCase();
      const supTokens = tokenizeForOverlap(sup);
      let foundTarget = false;
      for (const ent of active) {
        const direct = ent.lower.includes(sup);
        const byTok = !direct && supTokens.size >= 3 && overlapRatio(supTokens, ent.tokens).ratio >= 0.5;
        if (!direct && !byTok) continue;
        foundTarget = true;
        matchedActive.add(ent);
        conflicts.push({
          inboxId,
          kind: "explicit_supersedes",
          suggestedOp: "SUPERSEDE",
          targetFile: ent.file,
          targetLine: ent.line,
          targetEntry: ent.raw.trim(),
          reason: `候选显式声明 supersedes「${rec.supersedes.trim()}」`,
        });
      }
      if (!foundTarget) {
        conflicts.push({
          inboxId,
          kind: "explicit_supersedes",
          suggestedOp: "SUPERSEDE",
          targetFile: null,
          targetLine: null,
          targetEntry: null,
          reason: `候选显式声明 supersedes「${rec.supersedes.trim()}」，未自动定位到活跃条目，需人工确认目标`,
        });
      }
    }

    for (const ent of active) {
      if (matchedActive.has(ent)) continue;
      const sharedFiles = recFiles.filter((f) => ent.lower.includes(f));
      if (sharedFiles.length > 0) {
        const sharedKeys = [...recKeys].filter((k) => ent.keys.has(k));
        const entNeg = NEGATIVE_ASSERTION_RE.test(ent.raw);
        const entPos = POSITIVE_ASSERTION_RE.test(ent.raw);
        const polarityConflict = (recNeg && entPos) || (recPos && entNeg);
        if (sharedKeys.length > 0 || polarityConflict) {
          matchedActive.add(ent);
          const detail = sharedKeys.length > 0
            ? `同文件 ${sharedFiles[0]} 且共享配置键 ${sharedKeys.slice(0, 3).join(", ")}`
            : `同文件 ${sharedFiles[0]} 且断言语气冲突`;
          conflicts.push({
            inboxId,
            kind: "file_key_overlap",
            suggestedOp: "SUPERSEDE",
            targetFile: ent.file,
            targetLine: ent.line,
            targetEntry: ent.raw.trim(),
            reason: detail,
          });
          continue;
        }
      }

      const ov = overlapRatio(recTokens, ent.tokens);
      if (ov.shared >= 3 && ov.ratio >= 0.6) {
        matchedActive.add(ent);
        conflicts.push({
          inboxId,
          kind: "topic_duplicate",
          suggestedOp: "EDIT",
          targetFile: ent.file,
          targetLine: ent.line,
          targetEntry: ent.raw.trim(),
          reason: `与既有条目高度重叠（${Math.round(ov.ratio * 100)}%），建议改采 EDIT 合并`,
        });
      }
    }
  }

  return conflicts;
}

function normalizeEntryLines(entryText) {
  const rawLines = String(entryText ?? "").replace(/\r\n/g, "\n").split("\n");
  while (rawLines.length > 0 && rawLines[rawLines.length - 1].trim() === "") rawLines.pop();
  while (rawLines.length > 0 && rawLines[0].trim() === "") rawLines.shift();
  if (rawLines.length === 0) return [];
  if (!/^[-*]\s+/.test(rawLines[0])) {
    rawLines[0] = `- ${rawLines[0]}`;
  }
  return rawLines;
}

function matchEntryByRef(allEntries, targetRef) {
  const ref = String(targetRef ?? "").trim();
  if (!ref) return { error: "targetRef 不能为空" };
  const exact = allEntries.filter((e) => e.lines.join("\n").trim() === ref);
  if (exact.length === 1) return { entry: exact[0] };

  const idTag = /^\[?#?([0-9a-f]{6,16})\]?$/i.exec(ref);
  if (idTag) {
    const needle = `[#${idTag[1].toLowerCase()}]`;
    const byId = allEntries.filter((e) => e.lines.join("\n").toLowerCase().includes(needle));
    if (byId.length === 1) return { entry: byId[0] };
    if (byId.length > 1) return { error: `目标条目 ID 匹配不唯一（命中 ${byId.length} 条）：${ref}` };
  }

  const lowerRef = ref.toLowerCase();
  const sub = allEntries.filter((e) => e.lines.join("\n").toLowerCase().includes(lowerRef));
  if (sub.length === 1) return { entry: sub[0] };
  if (sub.length > 1) return { error: `目标条目匹配不唯一（命中 ${sub.length} 条）：${ref}` };
  return { error: `未在 MEMORY.md 中匹配到目标条目：${ref}` };
}

function formatArchiveBlock(removedBlock, { ymd, from, reason, supersededBy = "" }) {
  const firstCleaned = removedBlock[0].replace(/^[-*]\s+/, "");
  const contLines = removedBlock.slice(1).map((l) => (l.startsWith("  ") ? l : `  ${l}`));
  const supPart = supersededBy ? ` | superseded_by: ${supersededBy}` : "";
  return [
    `- [superseded ${ymd} | from: ${from} | reason: ${reason}${supPart}] ${firstCleaned}`,
    ...contLines,
  ].join("\n");
}

/**
 * 结构化 Delta 蒸馏与维护（ADD / EDIT / SUPERSEDE / ARCHIVE）：
 * - 只改被点名条目的行切片，未点名条目逐字（byte-for-byte）原样保留
 * - SUPERSEDE / ARCHIVE 必须先原子写入 archive/YYYY-MM.md 并验证，才更新 MEMORY.md
 * - 含 UNVERIFIED 候选（未设 forceUnverified）、未解决 CONFLICT 的 ADD、或超 maxChars 且无 ARCHIVE 时预检中止
 * - dryRun=true 只生成变更预览、验证与冲突报告，不落盘
 */
export function applyDeltaPlan(ctx, plan, {
  dryRun = false,
  forceUnverified = false,
  allowConflicts = false,
  forceOverBudget = false,
  runVerify = false,
  maxChars = DEFAULT_MAX_CHARS,
  now = Date.now(),
} = {}) {
  const operations = Array.isArray(plan) ? plan : plan?.operations;
  if (!Array.isArray(operations) || operations.length === 0) {
    return { error: "Delta Plan 必须包含至少一条操作（operations 非空数组）", blocked: true };
  }

  const memFile = join(ctx.memoryDir, "MEMORY.md");
  const memExists = existsSync(memFile);
  const originalRaw = memExists ? readFileSync(memFile, "utf-8") : "<!-- memory-loop -->\n# 项目记忆\n";
  const eol = originalRaw.includes("\r\n") ? "\r\n" : "\n";
  const hasTrailingNewline = originalRaw.endsWith("\n");
  const rawLines = originalRaw.split(/\r?\n/);
  if (hasTrailingNewline && rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const parsed = parseMemoryEntries(originalRaw, { allowNoHeading: true });
  const sections = parsed ? parsed.sections : [];
  const allEntries = sections.flatMap((s) => s.entries);

  const inbox = listInbox(ctx);
  const inboxMap = new Map(inbox.map((r) => [r.id, r]));

  const errors = [];
  const verifications = [];
  const conflicts = [];
  const diff = [];
  const archiveBlocks = [];
  const splices = [];
  const sectionInserts = new Map();
  const newSections = [];
  const touchedEntryKeys = new Set();
  const mergedInboxIds = new Set();

  const d = new Date(now);
  const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  const ymd = `${ym}-${String(d.getUTCDate()).padStart(2, "0")}`;
  const archiveRel = `archive/${ym}.md`;
  const archiveAbs = join(ctx.memoryDir, "archive", `${ym}.md`);

  // 第 1 步：逐条校验操作结构、verify 闸与目标定位
  for (let idx = 0; idx < operations.length; idx++) {
    const op = operations[idx];
    const kind = String(op?.op ?? "").trim().toUpperCase();
    if (!DELTA_OPS.includes(kind)) {
      errors.push(`操作 #${idx + 1} 未知 op「${op?.op}」—— 只认 ${DELTA_OPS.join(" / ")}`);
      continue;
    }

    const opInboxIds = Array.isArray(op.inboxIds)
      ? op.inboxIds.map((id) => String(id ?? "").trim()).filter(Boolean)
      : [];
    const referencedRecords = [];
    for (const id of opInboxIds) {
      mergedInboxIds.add(id);
      const rec = inboxMap.get(id);
      if (rec) {
        referencedRecords.push(rec);
        const vRes = verifyCandidate(ctx, rec, { runCommand: runVerify });
        verifications.push({ opIndex: idx, op: kind, ...vRes });
        if (vRes.status === VERIFY_STATUS.UNVERIFIED && !forceUnverified) {
          errors.push(`[UNVERIFIED] 候选 ${id} 验证未通过：${vRes.reason}`);
        }
      }
    }

    if (kind === "ADD") {
      const sectionTitle = String(op.section ?? "").trim();
      const entryLines = normalizeEntryLines(op.entry);
      if (!sectionTitle) {
        errors.push(`操作 #${idx + 1} (ADD) 缺少 section`);
        continue;
      }
      if (entryLines.length === 0) {
        errors.push(`操作 #${idx + 1} (ADD) 缺少 entry`);
        continue;
      }
      if (referencedRecords.length > 0) {
        const foundConflicts = detectConflicts(ctx, referencedRecords);
        for (const c of foundConflicts) {
          conflicts.push({ opIndex: idx, ...c });
          if (!allowConflicts) {
            errors.push(`[CONFLICT] 候选 ${c.inboxId} 与活跃记忆冲突（${c.reason}），不可直接 ADD，建议改采 ${c.suggestedOp}`);
          }
        }
      }
      const sec = sections.find((s) => s.title.toLowerCase() === sectionTitle.toLowerCase());
      if (sec) {
        const list = sectionInserts.get(sec) ?? [];
        list.push(entryLines);
        sectionInserts.set(sec, list);
      } else {
        let ns = newSections.find((s) => s.title.toLowerCase() === sectionTitle.toLowerCase());
        if (!ns) {
          ns = { title: sectionTitle, entries: [] };
          newSections.push(ns);
        }
        ns.entries.push(entryLines);
      }
      diff.push({ op: "ADD", section: sectionTitle, added: entryLines, inboxIds: opInboxIds });
      continue;
    }

    // EDIT / SUPERSEDE / ARCHIVE 均需要已存在的 MEMORY.md 与唯一目标条目
    if (!memExists) {
      errors.push(`操作 #${idx + 1} (${kind}) 失败：MEMORY.md 不存在`);
      continue;
    }
    const reason = String(op.reason ?? "").trim();
    if (!reason) {
      errors.push(`操作 #${idx + 1} (${kind}) 缺少必填 reason`);
      continue;
    }
    const matched = matchEntryByRef(allEntries, op.targetRef);
    if (matched.error) {
      errors.push(`操作 #${idx + 1} (${kind}) ${matched.error}`);
      continue;
    }
    const target = matched.entry;
    const entryKey = `${target.startLine}:${target.endLine}`;
    if (touchedEntryKeys.has(entryKey)) {
      errors.push(`操作 #${idx + 1} (${kind}) 与同批次另一操作命中同一条目（行 ${target.startLine}-${target.endLine}）`);
      continue;
    }
    touchedEntryKeys.add(entryKey);
    const startIdx = target.startLine - 1;
    const endIdx = target.endLine - 1;
    const removedBlock = rawLines.slice(startIdx, endIdx + 1);

    if (kind === "EDIT") {
      const newLines = normalizeEntryLines(op.newEntry);
      if (newLines.length === 0) {
        errors.push(`操作 #${idx + 1} (EDIT) 缺少 newEntry`);
        continue;
      }
      splices.push({ startIdx, endIdx, replacement: newLines });
      diff.push({ op: "EDIT", line: target.startLine, removed: removedBlock, added: newLines, reason, inboxIds: opInboxIds, resetDownvotes: op.resetDownvotes === true });
      continue;
    }

    if (kind === "SUPERSEDE") {
      const newLines = normalizeEntryLines(op.newEntry);
      if (newLines.length === 0) {
        errors.push(`操作 #${idx + 1} (SUPERSEDE) 缺少 newEntry`);
        continue;
      }
      const supersededBy = newLines[0].replace(/^[-*]\s+/, "").slice(0, 120);
      const archBlock = formatArchiveBlock(removedBlock, { ymd, from: "MEMORY.md", reason, supersededBy });
      archiveBlocks.push(archBlock);
      splices.push({ startIdx, endIdx, replacement: newLines });
      diff.push({ op: "SUPERSEDE", line: target.startLine, removed: removedBlock, added: newLines, reason, archiveLine: archBlock, inboxIds: opInboxIds });
      continue;
    }

    if (kind === "ARCHIVE") {
      const archBlock = formatArchiveBlock(removedBlock, { ymd, from: "MEMORY.md", reason });
      archiveBlocks.push(archBlock);
      splices.push({ startIdx, endIdx, replacement: [] });
      diff.push({ op: "ARCHIVE", line: target.startLine, removed: removedBlock, reason, archiveLine: archBlock });
    }
  }

  // 第 2 步：在原始行数组上按行号逆序套用精确切片，保证未点名条目逐字原样保留
  const nextLines = [...rawLines];
  const lineActions = [];
  for (const sp of splices) {
    lineActions.push({ kind: "splice", sortKey: sp.startIdx, ...sp });
  }
  for (const [sec, entryList] of sectionInserts.entries()) {
    const lastEntry = sec.entries[sec.entries.length - 1];
    const insertAfterIdx = lastEntry
      ? lastEntry.endLine - 1
      : rawLines.findIndex((l) => l === sec.heading);
    const flatNew = entryList.flat();
    lineActions.push({ kind: "insert", sortKey: insertAfterIdx, insertAfterIdx, lines: flatNew });
  }

  // 同一位置上先处理 insert（靠后）再处理 splice（靠前），总体按行号降序
  lineActions.sort((a, b) => b.sortKey - a.sortKey || (a.kind === "insert" ? -1 : 1));
  for (const act of lineActions) {
    if (act.kind === "insert") {
      nextLines.splice(act.insertAfterIdx + 1, 0, ...act.lines);
    } else {
      nextLines.splice(act.startIdx, act.endIdx - act.startIdx + 1, ...act.replacement);
    }
  }
  for (const ns of newSections) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1].trim() !== "") {
      nextLines.push("");
    }
    nextLines.push(`## ${ns.title}`);
    for (const entryLines of ns.entries) nextLines.push(...entryLines);
  }

  const nextContent = `${nextLines.join(eol)}${hasTrailingNewline || !memExists ? eol : ""}`;
  const currentChars = memExists ? originalRaw.trim().length : 0;
  const resultChars = nextContent.trim().length;

  // 第 3 步：预算检查（写入后超 maxChars 且未净缩减时预检中止，禁止以空洞 ARCHIVE 绕过）
  if (resultChars > maxChars && resultChars >= currentChars && !forceOverBudget) {
    errors.push(`写入后超出 maxChars 上限（${resultChars}/${maxChars} 字符），需通过 ARCHIVE 或精简将总长降至上限内或净缩减`);
  }

  if (dryRun) {
    return {
      dryRun: true,
      ok: errors.length === 0,
      blocked: errors.length > 0,
      errors,
      verifications,
      conflicts,
      diff,
      archiveFile: archiveBlocks.length > 0 ? archiveRel : null,
      archivePreview: archiveBlocks,
      memoryChars: resultChars,
      maxChars,
      operationsCount: operations.length,
    };
  }

  if (errors.length > 0) {
    return {
      error: errors.join("；"),
      blocked: true,
      errors,
      verifications,
      conflicts,
      diff,
      memoryChars: resultChars,
      maxChars,
    };
  }

  // 第 4 步：原子提交 —— 先归档落盘并校验，再写 MEMORY.md，最后清已并入的收件箱条目
  try {
    if (archiveBlocks.length > 0) {
      const existingArchive = existsSync(archiveAbs)
        ? readFileSync(archiveAbs, "utf-8").replace(/\s*$/, "")
        : `# Memory Archive (${ym})`;
      const archiveContent = `${existingArchive}\n${archiveBlocks.join("\n")}\n`;
      writeTextAtomic(archiveAbs, archiveContent);
      const verifiedArchive = readFileSync(archiveAbs, "utf-8");
      for (const blk of archiveBlocks) {
        if (!verifiedArchive.includes(blk)) {
          return { error: `归档落盘校验失败：${archiveRel} 未包含预期条目，已中止更新 MEMORY.md`, blocked: true };
        }
      }
    }
  } catch (e) {
    return { error: `写入归档失败，已中止更新 MEMORY.md：${String(e?.message ?? e)}`, blocked: true };
  }

  const writeRes = writeMemoryAtomic(ctx, nextContent);
  if (writeRes.error) {
    return {
      error: writeRes.error,
      blocked: true,
      archiveFile: archiveBlocks.length > 0 ? archiveRel : null,
      archivedCount: archiveBlocks.length,
    };
  }

  const inboxRes = removeInboxIds(ctx, [...mergedInboxIds]);

  // Utility Ledger 副作用：ARCHIVE / SUPERSEDE 标记旧条目 archived；EDIT 迁移键（含可选重置 downvotes）
  for (const dItem of diff) {
    if ((dItem.op === "ARCHIVE" || dItem.op === "SUPERSEDE") && Array.isArray(dItem.removed)) {
      markUtilityArchived(ctx, memoryEntryKey(dItem.removed.join("\n")), { now });
    } else if (dItem.op === "EDIT" && Array.isArray(dItem.removed) && Array.isArray(dItem.added)) {
      migrateUtilityKey(
        ctx,
        memoryEntryKey(dItem.removed.join("\n")),
        memoryEntryKey(dItem.added.join("\n")),
        { resetDownvotes: dItem.resetDownvotes === true, reason: dItem.reason, now },
      );
    }
  }

  // 轻量指标日志（.metrics.jsonl，fail-open，不入热层）
  // 统一口径：SNR、验证入库率与丢弃数一律以「收件箱候选条目数」为单位（仅计入 ADD/EDIT/SUPERSEDE 实际并入的 inbox 候选；
  // 纯维护性 EDIT/ARCHIVE 且未指定 inboxTotal/droppedCount 时不写入误导性的 distill SNR 事件）
  const mergedOps = diff.filter((dItem) => dItem.op === "ADD" || dItem.op === "EDIT" || dItem.op === "SUPERSEDE").length;
  const mergedInboxIdSet = new Set();
  for (const dItem of diff) {
    if (dItem.op !== "ADD" && dItem.op !== "EDIT" && dItem.op !== "SUPERSEDE") continue;
    for (const id of dItem.inboxIds ?? []) {
      if (inboxMap.has(id)) mergedInboxIdSet.add(id);
    }
  }
  const mergedCount = mergedInboxIdSet.size;
  const planObj = !Array.isArray(plan) && plan && typeof plan === "object" ? plan : {};
  const explicitInboxTotal = Number.isFinite(planObj.inboxTotal) ? Math.max(0, planObj.inboxTotal) : null;
  const explicitDropped = Number.isFinite(planObj.droppedCount) ? Math.max(0, planObj.droppedCount) : null;

  if (mergedCount > 0 || explicitInboxTotal !== null || explicitDropped !== null) {
    const rawInboxTotal =
      explicitInboxTotal !== null
        ? explicitInboxTotal
        : explicitDropped !== null
          ? mergedCount + explicitDropped
          : inbox.length;
    const inboxTotal = Math.max(rawInboxTotal, mergedCount);
    const droppedCount =
      explicitDropped !== null ? explicitDropped : Math.max(0, inboxTotal - mergedCount);

    const verifiedIds = new Set(
      verifications
        .filter((v) => v.status === VERIFY_STATUS.VERIFIED && v.id && mergedInboxIdSet.has(v.id))
        .map((v) => v.id),
    );
    const unverifiedIds = new Set(
      verifications
        .filter((v) => v.status === VERIFY_STATUS.UNVERIFIED && v.id && mergedInboxIdSet.has(v.id))
        .map((v) => v.id),
    );
    let preferenceCount = 0;
    let verifiedNonPrefCount = 0;
    let rawInboxChars = 0;
    for (const id of mergedInboxIdSet) {
      const rec = inboxMap.get(id);
      if (!rec) continue;
      if (rec.type === "preference") {
        preferenceCount += 1;
      } else if (verifiedIds.has(id)) {
        verifiedNonPrefCount += 1;
      }
      rawInboxChars += String(rec.fact ?? "").length + String(rec.evidence ?? "").length;
    }
    const activeEntriesAfter = parseMemoryEntries(nextContent, { allowNoHeading: true })?.entryCount ?? 0;
    appendMetricsEvent(ctx, {
      ts: new Date(now).toISOString(),
      event: "distill",
      inboxTotal,
      mergedCount,
      mergedOps,
      droppedCount,
      verifiedCount: verifiedNonPrefCount,
      unverifiedCount: unverifiedIds.size,
      preferenceCount,
      memoryChars: writeRes.chars,
      activeEntries: activeEntriesAfter,
      rawInboxChars,
    });
  }

  return {
    applied: true,
    ok: true,
    file: writeRes.file,
    backup: writeRes.backup,
    archiveFile: archiveBlocks.length > 0 ? archiveRel : null,
    archivedCount: archiveBlocks.length,
    removedInboxCount: inboxRes.removed,
    pendingInboxCount: inboxRes.pending,
    memoryChars: writeRes.chars,
    maxChars,
    diff,
    verifications,
  };
}
