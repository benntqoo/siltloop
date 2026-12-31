// tests/support/deident-scan.mjs — 去識別化掃描器：禁用詞只以 SHA-256 存在，這裡從不接觸明文清單。
import { hash } from "node:crypto";

// 子字串比對只在這種字元連續段內開窗：禁用詞由字母、數字與 _ . / \ : - 組成，跨不過空白與其他標點。
const RUN = /[A-Za-z0-9_.\/\\:-]+/g;
// 整詞比對以字母、數字、底線為單字邊界。
const WORD = /[A-Za-z0-9_]+/g;
const WORD_CHAR = /[a-z0-9_]/;

/**
 * terms：[{ digest, length, wholeWord?, after? }]，digest 為「小寫明文」的 SHA-256、length 為明文長度（決定開窗寬度）。
 * wholeWord 為真時必須整個單字相符，否則子字串相符即算；after 為真時，命中處右側緊鄰的字元不得是字母、數字或底線。
 * 回傳 [{ index, line }]，依出現位置排序：index 是 terms 的下標，line 從 1 起算。絕不回傳命中文字。
 */
export function findMatches(text, terms) {
  const hits = [];
  const digestOf = new Map();
  const sha = (s) => {
    let d = digestOf.get(s);
    if (d === undefined) digestOf.set(s, (d = hash("sha256", s, "hex")));
    return d;
  };
  const subByLen = new Map(); // length → [{ digest, index }]
  const wordByLen = new Map(); // length → Map<digest, index>
  terms.forEach((t, index) => {
    if (t.wholeWord) {
      if (!wordByLen.has(t.length)) wordByLen.set(t.length, new Map());
      wordByLen.get(t.length).set(t.digest, index);
      return;
    }
    if (!subByLen.has(t.length)) subByLen.set(t.length, []);
    subByLen.get(t.length).push({ digest: t.digest, index, after: t.after });
  });

  // 只降 ASCII 大寫：toLowerCase() 可能改變某些 Unicode 字元的長度，會讓位置與行號對不上。
  const lines = text.split("\n").map((l) => l.replace(/[A-Z]/g, (c) => c.toLowerCase()));
  const found = [];
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    for (const m of line.matchAll(WORD)) {
      const idx = wordByLen.get(m[0].length)?.get(sha(m[0]));
      if (idx !== undefined) found.push({ index: idx, line: n + 1, col: m.index });
    }
    for (const m of line.matchAll(RUN)) {
      const run = m[0];
      const base = m.index;
      for (const [len, list] of subByLen) {
        for (let i = 0; i + len <= run.length; i++) {
          const d = sha(run.slice(i, i + len));
          for (const t of list) {
            if (t.digest !== d) continue;
            // after：右側緊鄰字母、數字或底線時不算（例如 users/kim 不得命中的 users/kimba）。
            if (t.after && WORD_CHAR.test(line[base + i + len] ?? "")) continue;
            found.push({ index: t.index, line: n + 1, col: base + i });
          }
        }
      }
    }
  }
  found.sort((a, b) => a.line - b.line || a.col - b.col);
  for (const { index, line } of found) hits.push({ index, line });
  return hits;
}
