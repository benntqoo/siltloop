// S6：去識別化守衛 —— 公開倉的追蹤檔不得殘留私有標識。
// 禁用詞只以雜湊存在（下方 TERMS），清單本身不進公開倉；比對邏輯在 support/deident-scan.mjs，有自己的單元測試。
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { trackedFiles } from "../scripts/tracked-files.mjs";
import { findMatches } from "./support/deident-scan.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

// 每筆：digest 是「小寫明文」的 SHA-256；length 是明文長度，掃描時決定開窗寬度。
// before／after：命中處該側緊鄰的字元不得是字母、數字或底線（兩者皆真＝整詞相符）；都不給則子字串相符即可。
// 明文只能由字母、數字與 _ . / \ : - 組成。新增一詞時在本機終端機算，別把明文寫進本倉：
//   node -e "const c=require('node:crypto');console.log(c.hash('sha256',process.argv[1].toLowerCase(),'hex'),process.argv[1].length)" '<禁用詞>'
// 雜湊擋的是直接讀到與搜尋引擎，不是針對性的字典反推；length 也會透露各詞的長度。
// 倉內驗得了清單的格式，驗不了 digest 是否真對應明文 —— 那一步只能在本機拿明文探針跑 findMatches。
const TERMS = [
  { digest: "d7e0fafbfefac0f76739d9024858c668237516f8026c368508c21f8091e9daff", length: 8 }, // 工作室名（子字串）
  { digest: "c6a73832b0c4b99845f4d0e68a300d8e1febe7f77210912a5622eef002736a6b", length: 11 }, // 私倉專案名（子字串）
  { digest: "eeeb29b272e1527388652bb6aaa75baa121648da5cb748528c2357c0f65bba5b", length: 16 }, // 私倉類名（子字串）
  { digest: "d849c51c819fd7c7e08b35acfa8d369b2ef0b9f9739c17fc2f8d0756a904144d", length: 9, after: true }, // 本機使用者目錄（反斜線）
  { digest: "64ca23cb5d6feb4f9e05399d69982aa7dc370ec925e8a5c97f9f6ac87a9d1289", length: 10, after: true }, // 同上，原始碼字串裡的雙反斜線
  { digest: "debb750735810d704014df1c73c572213489dda3e0c332298b900ef2c6b85e2e", length: 9, after: true }, // 同上，正斜線
  { digest: "4d539bfde306d00eb27f81814faf6a713e563cfbd4da4057b6f5a37646d3417a", length: 5, before: true, after: true }, // 來源倉 LICENSE 的著作權人名（整詞）
  { digest: "6700869c8ff7480e34a70a708b028700dbaa3a033b5652b903afe89f49a31456", length: 3, before: true, after: true }, // 作者名（整詞；遷移計畫 M0 門檻所列）
];

test("守衛自檢：禁用詞清單非空且每筆格式有效，掃描器找得到合成的已知詞", () => {
  // 主測試只斷言「零命中」—— 清單被清空、digest 抄錯或掃描器壞掉時它也會通過，所以先驗正向對照。
  assert.ok(TERMS.length > 0, "禁用詞清單不可為空");
  for (const [i, t] of TERMS.entries()) {
    assert.match(t.digest, /^[0-9a-f]{64}$/, `禁用詞 #${i + 1}：digest 必須是 SHA-256 的十六進位`);
    assert.ok(Number.isInteger(t.length) && t.length > 0, `禁用詞 #${i + 1}：length 必須是正整數`);
  }
  assert.equal(new Set(TERMS.map((t) => t.digest)).size, TERMS.length, "digest 不得重複（多半是複製貼上時改漏了）");

  const canary = "zz-canary-zz";
  assert.deepEqual(findMatches(`nothing here\nhit ${canary} now`, [{ digest: hash("sha256", canary, "hex"), length: canary.length }]), [
    { index: 0, line: 2 },
  ]);
});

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
