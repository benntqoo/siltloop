// 文件裡寫的 `siltloop … --only <組件>` 必須是某個 adapter 的已知組件。
// 守的是「隨包文件指向不存在的安裝能力」：adapter 還沒接上的組件，文件只能說它還不能裝。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { knownComponentNames } from "../src/adapters/index.mjs";
import { trackedFiles } from "../scripts/tracked-files.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

// 審查報告會逐字引用有問題的指令，本倉內部 agent 技能（.zcode/）會記載負向變異探針，皆非面向使用者的文件聲明。
const isLivingDoc = (rel) =>
  rel.endsWith(".md") && !rel.startsWith("docs/review/") && !rel.startsWith(".zcode/");

test("文件所述的 `--only <組件>` 皆為已知組件", () => {
  // 已知組件與 CLI 驗證 --only／--exclude 用同一份；子命令不逐一列舉，免得與 CLI 的命令表各長各的。
  const known = knownComponentNames();
  const claim = /siltloop [a-z]+\b[^`\n|]*?--only ([A-Za-z0-9_-]+)/g;
  const offenders = [];
  for (const rel of trackedFiles(REPO_ROOT).filter(isLivingDoc)) {
    const text = readFileSync(join(REPO_ROOT, rel), "utf8");
    for (const m of text.matchAll(claim)) if (!known.has(m[1])) offenders.push(`${rel}: --only ${m[1]}`);
  }
  assert.deepEqual(
    offenders,
    [],
    `文件聲明了 adapter 還不認得的組件（可選：${[...known].join(", ")}）：\n${offenders.join("\n")}`,
  );
});
