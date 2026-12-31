// tests/support/deident-scan.mjs — 去識別化掃描器：禁用詞只以 SHA-256 存在，這裡從不接觸明文清單。
import { hash } from "node:crypto";

// 只在這種字元連續段內開窗：禁用詞由字母、數字與 _ . / \ : - 組成，跨不過空白與其他標點。
const RUN = /[A-Za-z0-9_.\/\\:-]+/g;
// 「單字邊界」的定義：緊鄰字元是字母、數字或底線。
const WORD_CHAR = /[A-Za-z0-9_]/;

/**
 * terms：[{ digest, length, before?, after? }]。digest 是「小寫明文」的 SHA-256，length 是明文長度（決定開窗寬度）。
 * before／after 為真時，命中處該側緊鄰的字元不得是字母、數字或底線；兩者皆真即整詞相符，都不給則子字串相符即可。
 * 回傳 [{ index, line }]，依出現位置排序：index 是 terms 的下標，line 從 1 起算。絕不回傳命中文字。
 */
export function findMatches(text, terms) {
  const digestOf = new Map();
  const sha = (s) => {
    let d = digestOf.get(s);
    if (d === undefined) digestOf.set(s, (d = hash("sha256", s, "hex")));
    return d;
  };
  const byLen = new Map(); // length → [{ digest, index, before, after }]
  terms.forEach((t, index) => {
    if (!byLen.has(t.length)) byLen.set(t.length, []);
    byLen.get(t.length).push({ digest: t.digest, index, before: t.before, after: t.after });
  });

  // 只降 ASCII 大寫：toLowerCase() 可能改變某些 Unicode 字元的長度，會讓位置與行號對不上。
  const lines = text.split("\n").map((l) => l.replace(/[A-Z]/g, (c) => c.toLowerCase()));
  const found = [];
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    for (const m of line.matchAll(RUN)) {
      const run = m[0];
      const base = m.index;
      for (const [len, list] of byLen) {
        if (len > run.length) continue;
        for (let i = 0; i + len <= run.length; i++) {
          const start = base + i;
          const d = sha(run.slice(i, i + len));
          for (const t of list) {
            if (t.digest !== d) continue;
            // 例：users/kim 不得命中的 users/kimba（after）、也不得命中的 my_users/kim（before）。
            if (t.before && WORD_CHAR.test(line[start - 1] ?? "")) continue;
            if (t.after && WORD_CHAR.test(line[start + len] ?? "")) continue;
            found.push({ index: t.index, line: n + 1, col: start });
          }
        }
      }
    }
  }
  found.sort((a, b) => a.line - b.line || a.col - b.col);
  return found.map(({ index, line }) => ({ index, line }));
}
