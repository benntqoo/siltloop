// S6：去識別化守衛 —— 公開倉的追蹤檔不得殘留私有標識。
// 禁用詞只以雜湊存在（下方 TERMS），清單本身不進公開倉；比對邏輯在 support/deident-scan.mjs，有自己的單元測試。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findMatches } from "./support/deident-scan.mjs";
import { trackedFiles } from "./support/tracked-files.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

// 每筆：digest 是「小寫明文」的 SHA-256；length 是明文長度，掃描時決定開窗寬度。
// wholeWord：必須整個單字相符；after：右側緊鄰的字元不得是字母、數字或底線。
// 明文只能由字母、數字與 _ . / \ : - 組成。新增一詞時在本機終端機算，別把明文寫進本倉：
//   node -e "const c=require('node:crypto');console.log(c.hash('sha256',process.argv[1].toLowerCase(),'hex'),process.argv[1].length)" '<禁用詞>'
// 雜湊擋的是直接讀到與搜尋引擎，不是針對性的字典反推；length 也會透露各詞的長度。
const TERMS = [
  { digest: "d7e0fafbfefac0f76739d9024858c668237516f8026c368508c21f8091e9daff", length: 8 }, // 工作室名（子字串）
  { digest: "c6a73832b0c4b99845f4d0e68a300d8e1febe7f77210912a5622eef002736a6b", length: 11 }, // 私倉專案名（子字串）
  { digest: "eeeb29b272e1527388652bb6aaa75baa121648da5cb748528c2357c0f65bba5b", length: 16 }, // 私倉類名（子字串）
  { digest: "d849c51c819fd7c7e08b35acfa8d369b2ef0b9f9739c17fc2f8d0756a904144d", length: 9, after: true }, // 本機使用者目錄（反斜線）
  { digest: "64ca23cb5d6feb4f9e05399d69982aa7dc370ec925e8a5c97f9f6ac87a9d1289", length: 10, after: true }, // 同上，原始碼字串裡的雙反斜線
  { digest: "debb750735810d704014df1c73c572213489dda3e0c332298b900ef2c6b85e2e", length: 9, after: true }, // 同上，正斜線
  { digest: "4d539bfde306d00eb27f81814faf6a713e563cfbd4da4057b6f5a37646d3417a", length: 5, wholeWord: true }, // 來源倉 LICENSE 的著作權人名（整詞）
  { digest: "6700869c8ff7480e34a70a708b028700dbaa3a033b5652b903afe89f49a31456", length: 3, wholeWord: true }, // 作者名（整詞；遷移計畫 M0 門檻所列）
];

test("S6 去識別化守衛：公開倉追蹤檔零私有標識殘留", () => {
  const files = trackedFiles(REPO_ROOT);
  assert.ok(files.some((f) => f.startsWith("docs/")), "docs/ 下的追蹤檔必須在掃描範圍內");
  const hits = [];
  for (const rel of files) {
    const buf = readFileSync(join(REPO_ROOT, rel));
    if (buf.includes(0)) continue; // 二進位檔不掃
    for (const m of findMatches(buf.toString("utf8"), TERMS)) hits.push(`${rel}:${m.line}（禁用詞 #${m.index + 1}）`);
  }
  assert.deepEqual(hits, [], `發現未去識別化的私有標識：\n${hits.join("\n")}`);
});
