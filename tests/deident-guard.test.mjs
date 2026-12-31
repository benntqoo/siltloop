// S6：去識別化守衛測試 —— 確保公開倉零私有標識殘留（禁用詞僅以 SHA-256 雜湊保存，不含明文清單）。
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const SKIP_DIRS = new Set([".git", "node_modules", ".mimosa", ".codegraph", ".zcode", ".workbuddy", "review"]);

const TERMS = [
  { digest: "d7e0fafbfefac0f76739d9024858c668237516f8026c368508c21f8091e9daff", length: 8 },
  { digest: "c6a73832b0c4b99845f4d0e68a300d8e1febe7f77210912a5622eef002736a6b", length: 11 },
  { digest: "eeeb29b272e1527388652bb6aaa75baa121648da5cb748528c2357c0f65bba5b", length: 16 },
  { digest: "d849c51c819fd7c7e08b35acfa8d369b2ef0b9f9739c17fc2f8d0756a904144d", length: 9, after: true },
  { digest: "64ca23cb5d6feb4f9e05399d69982aa7dc370ec925e8a5c97f9f6ac87a9d1289", length: 10, after: true },
  { digest: "debb750735810d704014df1c73c572213489dda3e0c332298b900ef2c6b85e2e", length: 9, after: true },
  { digest: "4d539bfde306d00eb27f81814faf6a713e563cfbd4da4057b6f5a37646d3417a", length: 5, before: true, after: true },
  { digest: "6700869c8ff7480e34a70a708b028700dbaa3a033b5652b903afe89f49a31456", length: 3, before: true, after: true },
];

const RUN = /[A-Za-z0-9_.\/\\:-]+/g;
const WORD_CHAR = /[a-z0-9_]/;

function findMatches(text) {
  const hits = [];
  const digestOf = new Map();
  const sha = (s) => {
    let d = digestOf.get(s);
    if (d === undefined) digestOf.set(s, (d = hash("sha256", s, "hex")));
    return d;
  };
  const byLen = new Map();
  TERMS.forEach((t, index) => {
    if (!byLen.has(t.length)) byLen.set(t.length, []);
    byLen.get(t.length).push({ ...t, index });
  });
  const lines = text.split("\n").map((l) => l.replace(/[A-Z]/g, (c) => c.toLowerCase()));
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    for (const m of line.matchAll(RUN)) {
      const run = m[0];
      const base = m.index;
      for (const [len, list] of byLen) {
        for (let i = 0; i + len <= run.length; i++) {
          const d = sha(run.slice(i, i + len));
          for (const t of list) {
            if (t.digest !== d) continue;
            if (t.before && WORD_CHAR.test(line[base + i - 1] ?? "")) continue;
            if (t.after && WORD_CHAR.test(line[base + i + len] ?? "")) continue;
            hits.push({ index: t.index, line: n + 1 });
          }
        }
      }
    }
  }
  return hits;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(name)) continue;
    const abs = join(dir, name);
    const st = lstatSync(abs);
    if (st.isDirectory()) walk(abs, out);
    else out.push(abs);
  }
  return out;
}

test("S6 去識別化守衛：公開倉追蹤原始檔零私有標識殘留", () => {
  const hits = [];
  for (const abs of walk(REPO_ROOT)) {
    const rel = relative(REPO_ROOT, abs).split(sep).join("/");
    const buf = readFileSync(abs);
    if (buf.includes(0)) continue;
    for (const m of findMatches(buf.toString("utf8"))) {
      hits.push(`${rel}:${m.line}（禁用詞 #${m.index + 1}）`);
    }
  }
  assert.deepEqual(hits, [], `發現未去識別化的私有標識：\n${hits.join("\n")}`);
});
