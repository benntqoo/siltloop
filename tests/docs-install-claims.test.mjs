// 文件裡寫的 `siltloop … --only <組件>` 必須是某個 adapter 的已知組件。
// 守的是「隨包文件指向不存在的安裝能力」：adapter 還沒接上的組件，文件只能說它還不能裝。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ADAPTERS } from "../src/adapters/index.mjs";
import { trackedFiles } from "./support/tracked-files.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

// 審查報告會逐字引用有問題的指令，那是紀錄，不是文件聲明。
const isLivingDoc = (rel) => rel.endsWith(".md") && !rel.startsWith("docs/review/");

test("文件所述的 `--only <組件>` 皆為已知組件", () => {
  const known = new Set([...ADAPTERS.values()].flatMap((a) => a.knownComponents ?? []));
  const claim = /siltloop (?:install|update|uninstall|doctor|diff)\b[^`\n|]*?--only ([A-Za-z0-9_-]+)/g;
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
