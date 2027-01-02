#!/usr/bin/env node
// scripts/verify-tarball.mjs — 核对发布 tarball：bin 与授权文件在内，且不多不少等于追踪档里落在 package.json#files 范围内的文件。
//
// 为什么需要：`npm pack` 打包的是工作树，不是提交 —— 未追踪的暂存档会被一并发布；
// 而 files 漏列、或 .gitignore 规则意外排除了某个已追踪档，只看清单也发现不了。
//
// 用法：npm run check:tarball     退出码：不符 → 1。

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { trackedFiles } from "./tracked-files.mjs";

const sh = (cmd) => execSync(cmd, { encoding: "utf8" }); // npm 在 Windows 上是 npm.cmd，必须走 shell
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const tracked = new Set(trackedFiles(process.cwd()));

// npm 永远打包 package.json；files 里的条目若是目录，取其下全部追踪档。
const expected = new Set(["package.json"]);
for (const entry of pkg.files) {
  if (tracked.has(entry)) expected.add(entry);
  const prefix = entry.endsWith("/") ? entry : `${entry}/`;
  for (const f of tracked) if (f.startsWith(prefix)) expected.add(f);
}

// 无论 files 怎么写，这些都必须随包：bin 入口与授权文件。
const binTargets = Object.values(pkg.bin ?? {}).map((p) => p.replace(/^\.\//, ""));
const outOfScope = [...binTargets, "LICENSE", "THIRD-PARTY-NOTICES.md"].filter((rel) => !expected.has(rel));
if (outOfScope.length) {
  for (const rel of outOfScope) console.error(`❌ ${rel} 不在 package.json#files 的范围内，不会随包发布`);
  process.exit(1);
}

// bin 入口必须以 #!/usr/bin/env node 开头且采用 LF 换行（CRLF 会在 Linux/macOS 上触发 /usr/bin/env: 'node\r' 失败）。
for (const rel of binTargets) {
  const buf = readFileSync(rel);
  if (buf.includes(0x0d)) {
    console.error(`❌ ${rel} 包含 CR (CRLF)，npm bin 入口必须使用 LF 换行`);
    process.exit(1);
  }
  const firstLine = buf.toString("utf8").split("\n", 1)[0];
  if (firstLine !== "#!/usr/bin/env node") {
    console.error(`❌ ${rel} 首行应为 #!/usr/bin/env node，实为 ${JSON.stringify(firstLine)}`);
    process.exit(1);
  }
}

const packed = JSON.parse(sh("npm pack --dry-run --json"))[0];
const actual = new Set(packed.files.map((f) => f.path));
const missing = [...expected].filter((f) => !actual.has(f)).sort();
const extra = [...actual].filter((f) => !expected.has(f)).sort();
if (missing.length) {
  console.error(`❌ 在 files 范围内却没进包（${missing.length}）—— 检查 .gitignore / .npmignore 规则：`);
  for (const f of missing) console.error(`   ${f}`);
}
if (extra.length) {
  console.error(`❌ 进了包却不是 files 范围内的追踪档（${extra.length}）—— 多半是未追踪的暂存档：`);
  for (const f of extra) console.error(`   ${f}`);
}
if (missing.length || extra.length) process.exit(1);
console.log(`✅ tarball 与追踪档对账无误：${actual.size} 档，${packed.size} bytes`);
