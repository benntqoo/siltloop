// src/core/agent-def.mjs — 子智能體定義正規化與漂移比對（剝離 model / thoughtLevel 本機設定）。

const LOCAL_KEYS = ["model", "thoughtLevel"];

/** 拆出前言與正文，算出可移植形態；local 是前言裡被視作本機設定的鍵值。沒有前言時整篇當正文。 */
function splitAgent(text) {
  const t = String(text).replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(t);
  if (!m) return { portable: t.replace(/\s*$/, "\n"), local: [] };
  const lines = m[1].split("\n");
  const local = lines
    .map((line) => /^(model|thoughtLevel):([^\n]*)$/.exec(line))
    .filter(Boolean)
    .map((e) => [e[1], e[2]]);
  const fm = lines.filter((line) => !LOCAL_KEYS.some((k) => line.startsWith(k + ":")));
  const body = m[2].replace(/^\n+/, "").replace(/\s*$/, "\n");
  return { portable: `---\n${fm.join("\n")}\n---\n${body}`, local };
}

/** 剝除本機設定與空白差異後的可移植定義文字。 */
export function portableAgent(text) {
  return splitAgent(text).portable;
}

/** 同步分發源至已存在的安裝態時，保留安裝態前言裡的 model / thoughtLevel 本機覆寫。 */
export function mergeLocalAgentSettings(srcText, existingDestText) {
  if (!existingDestText) return { merged: srcText, preservedOverrides: [] };
  const { local } = splitAgent(existingDestText);
  if (local.length === 0) return { merged: srcText, preservedOverrides: [] };

  const src = String(srcText);
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n[\s\S]*)$/.exec(src);
  if (!m) return { merged: src, preservedOverrides: [] };

  const fmLines = m[1]
    .split(/\r?\n/)
    .filter((line) => !LOCAL_KEYS.some((k) => line.startsWith(k + ":")));
  for (const [key, value] of local) {
    fmLines.push(`${key}:${value}`);
  }
  const merged = `---${eol}${fmLines.join(eol)}${eol}---${m[2]}`;
  return {
    merged,
    preservedOverrides: local.map(([key, value]) => `${key}:${value.trim()}`),
  };
}

/** 比較一份子智能體定義的分發源與安裝態。equal 為真時 override 列出安裝態裡被忽略的本機設定。 */
export function compareAgentDefinition(src, dest) {
  const a = portableAgent(src);
  const b = portableAgent(dest);
  const override = splitAgent(dest).local.map(([key, value]) => `${key}:${value.trim()}`);
  if (a === b) return { equal: true, override, diffs: [] };
  const aLines = a.replace(/\n$/, "").split("\n");
  const bLines = b.replace(/\n$/, "").split("\n");
  const diffs = [];
  const n = Math.max(aLines.length, bLines.length);
  for (let i = 0; i < n && diffs.length < 6; i++) {
    if (aLines[i] === bLines[i]) continue;
    if (aLines[i] === undefined) diffs.push(`仅安装态有（第 ${i + 1} 行起）: ${bLines[i]}`);
    else if (bLines[i] === undefined) diffs.push(`仅分发源有（第 ${i + 1} 行起）: ${aLines[i]}`);
    else diffs.push(`第 ${i + 1} 行: 分发源「${aLines[i].trim()}」≠ 安装态「${bLines[i].trim()}」`);
  }
  return { equal: false, override, diffs };
}
