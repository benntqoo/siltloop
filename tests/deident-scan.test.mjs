// 去識別化掃描器的單元測試 —— 一律用合成的禁用詞，本檔不含任何真實標識。
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { test } from "node:test";
import { findMatches } from "./support/deident-scan.mjs";

const term = (plain, extra = {}) => ({ digest: hash("sha256", plain, "hex"), length: plain.length, ...extra });
const wholeWord = { before: true, after: true };

test("子字串相符：禁用詞出現在更長的識別字裡也算", () => {
  const hits = findMatches("see xacmeprivateY here", [term("acmeprivate")]);
  assert.deepEqual(hits, [{ index: 0, line: 1 }]);
});

test("結果只給索引與行號，不給命中文字", () => {
  const hits = findMatches("xacmeprivateY", [term("acmeprivate")]);
  assert.equal(JSON.stringify(hits).includes("acmeprivate"), false);
});

test("大小寫不拘：AcmePrivate 與 ACMEPRIVATE 都算", () => {
  assert.equal(findMatches("AcmePrivate ACMEPRIVATE", [term("acmeprivate")]).length, 2);
});

test("整詞相符：before 與 after 皆真的詞，前後緊鄰字母、數字或底線時不算", () => {
  //        命中      不命中    不命中    命中        命中       命中      命中
  const s = "acme and acmes plus _acme, acme-x. acme.dir (acme) 中文acme！";
  const hits = findMatches(s, [term("acme", wholeWord)]);
  assert.equal(hits.length, 5);
  assert.deepEqual(findMatches("acmes _acme acme1 xacme", [term("acme", wholeWord)]), []);
});

test("after 邊界：命中處右側緊鄰字母、數字或底線時不算", () => {
  //        命中（右側是 /）   不命中（右側是 b）
  const s = "C:/Users/kim/x and C:/Users/kimba";
  assert.deepEqual(findMatches(s, [term("users/kim", { after: true })]), [{ index: 0, line: 1 }]);
  // 沒有 after 旗標時，同一段文字兩處都算。
  assert.equal(findMatches(s, [term("users/kim")]).length, 2);
});

test("before 邊界：命中處左側緊鄰字母、數字或底線時不算", () => {
  //        命中（左側是 /）      不命中（左側是 _）     不命中（左側是 s）
  const s = "C:/users/kim and C:/my_users/kim C:/myusers/kim";
  assert.deepEqual(findMatches(s, [term("users/kim", { before: true })]), [{ index: 0, line: 1 }]);
  // 只給 before 時右側不設限。
  assert.equal(findMatches("C:/users/kim/x C:/users/kimba", [term("users/kim", { before: true })]).length, 2);
});

test("跨不過空白與其他標點：被拆開的不算", () => {
  assert.deepEqual(findMatches("acme private\nacme\tprivate\nacme(private", [term("acmeprivate")]), []);
});

test("多個禁用詞各自回報，依出現位置排序", () => {
  const terms = [term("alpha"), term("beta", wholeWord), term("gamma")];
  assert.deepEqual(findMatches("x alpha\nbeta gamma alpha", terms), [
    { index: 0, line: 1 },
    { index: 1, line: 2 },
    { index: 2, line: 2 },
    { index: 0, line: 2 },
  ]);
});
