// T1：src/core 單元測試（R1 碼點排序 / R3 包含性與兄弟前綴 / R8 鍵路徑白名單與回滾 / R10 反向用例 / G6 預設鎖檔名）。
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { mergeJsonConfigSafe } from "../src/core/config-merge.mjs";
import {
  atomicWriteFile,
  backupFile,
  createDirLink,
  hotUpdateDirectoryFiles,
  isLink,
  removeLinkOnly,
  removeOwnedFiles,
  resolveInsideBase,
  resolveLinkTarget,
} from "../src/core/fs-ops.mjs";
import { hashDirectory, hashFileMap } from "../src/core/hash.mjs";
import { detectRunningHost, isLockError, summarizeHostRunning } from "../src/core/host-detect.mjs";
import {
  countTargetRefs,
  defaultLockPath,
  findEntriesByTargetPath,
  findLegacyLockfiles,
  readLockfile,
  removeEntry,
  upsertEntry,
  writeLockfile,
} from "../src/core/lockfile.mjs";
import { executeActions, executeUninstall, planSkillAction, resolveSkillMode, resolveSkillTargetDir } from "../src/core/planner.mjs";

const MADE = [];
const LINKS = [];
function tmp(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  MADE.push(d);
  return d;
}
process.on("exit", () => {
  for (const l of LINKS) {
    try {
      removeLinkOnly(l);
    } catch {}
  }
  for (const d of MADE) {
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

test("hash：目錄樹與 fileMap 同碼點序（R1 大小寫混合）；CRLF/LF 歸一；跳過 .git/.mimosa；缺檔或目錄改變雜湊", () => {
  const d = tmp("inst-hash-");
  mkdirSync(join(d, ".git"), { recursive: true });
  mkdirSync(join(d, ".mimosa"), { recursive: true });
  mkdirSync(join(d, "references"), { recursive: true });
  writeFileSync(join(d, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(d, ".mimosa", "cache.json"), "{}\n");
  // R1 最小回歸對：SKILL.md 與 references/report-template.md 在預設 sort 與 localeCompare 下順序相反
  writeFileSync(join(d, "SKILL.md"), "line1\r\nline2\r\n");
  writeFileSync(join(d, "references", "report-template.md"), "# template\r\n");

  const hDisk = hashDirectory(d);
  const hDiskOwned = hashDirectory(d, ["references/report-template.md", "SKILL.md"]);
  const hMem = hashFileMap({
    "references/report-template.md": "# template\n",
    "SKILL.md": "line1\nline2\n",
  });
  assert.equal(hDisk, hMem);
  assert.equal(hDiskOwned, hMem);

  const hWithMissing = hashDirectory(d, ["SKILL.md", "references/report-template.md", "missing.md"]);
  assert.notEqual(hWithMissing, hDisk);

  // 路徑變成目錄時不應拋 EISDIR，而是回傳不同雜湊
  mkdirSync(join(d, "as-dir"), { recursive: true });
  assert.notEqual(hashDirectory(d, ["SKILL.md", "as-dir"]), hashDirectory(d, ["SKILL.md", "missing"]));
});

test("lockfile：空鎖檔、讀寫、upsert 排序、removeEntry、schemaVersion 與壞 JSON 報錯", () => {
  const d = tmp("inst-lock-");
  const lp = join(d, ".siltloop-lock.json");
  assert.equal(readLockfile(lp).exists, false);

  let data = readLockfile(lp, "/repo").data;
  data = upsertEntry(data, { id: "b:user:skill:s2", name: "s2" });
  data = upsertEntry(data, { id: "a:user:plugin:p1", name: "p1" });
  writeLockfile(lp, data);

  const loaded = readLockfile(lp);
  assert.equal(loaded.exists, true);
  assert.equal(loaded.error, null);
  assert.deepEqual(loaded.data.entries.map((e) => e.id), ["a:user:plugin:p1", "b:user:skill:s2"]);

  const afterRm = removeEntry(loaded.data, "a:user:plugin:p1");
  assert.deepEqual(afterRm.entries.map((e) => e.id), ["b:user:skill:s2"]);

  // 不受支援的 schemaVersion 必報錯（M27）
  writeFileSync(lp, JSON.stringify({ schemaVersion: 99, entries: [] }), "utf-8");
  assert.match(readLockfile(lp).error, /schemaVersion/);

  writeFileSync(lp, "{broken", "utf-8");
  assert.match(readLockfile(lp).error, /JSON 解析失敗/);
});

test("config-merge 四道閘（R8+R10）：鍵路徑白名單、備份格式、重讀驗證與實際回滾分支", () => {
  const d = tmp("inst-cfg-");
  const cfg = join(d, "config.json");
  const initial = {
    plugins: { enabledPlugins: { "a@mkt": true } },
    hooks: { PreToolUse: [{ matcher: "Bash" }], mine: { SessionStart: [] } },
    mcp: { servers: { codegraph: { enabled: true } } },
  };
  const initialRaw = `${JSON.stringify(initial, null, 2)}\n`;
  writeFileSync(cfg, initialRaw, "utf-8");

  // 正向：只允許改鍵路徑 hooks.mine，保留兄弟 hooks.PreToolUse
  const ok = mergeJsonConfigSafe({
    filePath: cfg,
    allowedPaths: ["hooks.mine"],
    apply: (cur) => ({ ...cur, hooks: { ...cur.hooks, mine: { SessionStart: [{ type: "command", command: "node x.mjs" }] } } }),
    validate: (next) => {
      assert.equal(next.hooks.mine.SessionStart.length, 1);
    },
  });
  assert.equal(ok.changed, true);
  assert.ok(ok.backupPath && /\.bak-\d{8}-\d{6}$/.test(ok.backupPath));
  assert.equal(existsSync(ok.backupPath), true);
  const after = JSON.parse(readFileSync(cfg, "utf-8"));
  assert.deepStrictEqual(after.hooks.PreToolUse, initial.hooks.PreToolUse);
  assert.deepStrictEqual(after.plugins, initial.plugins);

  // R8 反向：allowedPaths 僅限 hooks.mine，若偷改兄弟 hooks.PreToolUse 必拒絕且原檔不動
  const beforeBad = readFileSync(cfg, "utf-8");
  assert.throws(
    () =>
      mergeJsonConfigSafe({
        filePath: cfg,
        allowedPaths: ["hooks.mine"],
        apply: (cur) => ({ ...cur, hooks: { PreToolUse: [], mine: { SessionStart: [] } } }),
      }),
    /越界/,
  );
  assert.equal(readFileSync(cfg, "utf-8"), beforeBad);

  // R10 寫後重讀驗證失敗（M18）：第一次寫前 validate 放行，第二次重讀 .tmp 後 validate 失敗 → 保持原檔位元組不變並清除 .tmp
  let validateCalls = 0;
  assert.throws(
    () =>
      mergeJsonConfigSafe({
        filePath: cfg,
        allowedPaths: ["hooks.mine"],
        apply: (cur) => ({ ...cur, hooks: { ...cur.hooks, mine: { SessionStart: [{ type: "command", command: "node rollback.mjs" }] } } }),
        validate: () => {
          validateCalls += 1;
          if (validateCalls === 2) throw new Error("模擬寫後重讀驗證失敗");
        },
      }),
    /模擬寫後重讀驗證失敗/,
  );
  assert.equal(validateCalls, 2, "寫前與寫後重讀兩次驗證都應執行");
  assert.equal(readFileSync(cfg, "utf-8"), beforeBad, "失敗時必須還原原檔案位元組");
  assert.equal(readdirSync(d).some((n) => n.includes(".tmp.")), false, "失敗時必須清除 .tmp 暫存檔");

  // 目標檔本身已損毀 → 拒絕合併
  const broken = join(d, "broken.json");
  writeFileSync(broken, "{not json", "utf-8");
  assert.throws(
    () => mergeJsonConfigSafe({ filePath: broken, allowedPaths: ["skills.metadataBudget"], apply: (c) => c }),
    /無法解析/,
  );
});

test("fs-ops（R3+R10）：atomicWriteFile、backupFile、owned-only 與包含性校驗（拒 ..／兄弟前綴／連結根）", () => {
  const d = tmp("inst-fs-");
  const atomicTarget = join(d, "atomic.txt");
  atomicWriteFile(atomicTarget, "hello-atomic");
  assert.equal(readFileSync(atomicTarget, "utf-8"), "hello-atomic");
  assert.equal(readdirSync(d).some((n) => n.includes(".tmp.")), false);

  const bak = backupFile(atomicTarget);
  assert.ok(bak && /\.bak-\d{8}-\d{6}$/.test(bak));
  assert.equal(readFileSync(bak, "utf-8"), "hello-atomic");

  const target = join(d, "installed");
  const sibling = join(d, "installed2");
  mkdirSync(join(target, "references"), { recursive: true });
  mkdirSync(sibling, { recursive: true });
  writeFileSync(join(target, "SKILL.md"), "owned");
  writeFileSync(join(target, "references", "report-template.md"), "owned");
  writeFileSync(join(target, "references", "kotlin-android.md"), "user-private-checklist");
  writeFileSync(join(d, "outside.txt"), "precious");
  writeFileSync(join(sibling, "brother.txt"), "brother");

  // R3：含 .. 越界條目必整批拒絕，且不刪任何檔案
  assert.equal(resolveInsideBase(target, "../outside.txt"), null);
  assert.equal(resolveInsideBase(target, "../installed2/brother.txt"), null);
  assert.throws(() => removeOwnedFiles(target, ["SKILL.md", "../outside.txt"]), /越界/);
  assert.equal(existsSync(join(d, "outside.txt")), true, "目標外檔案絕不可被刪");
  assert.equal(existsSync(join(target, "SKILL.md")), true, "預檢失敗時不應部分刪除");
  assert.equal(existsSync(join(sibling, "brother.txt")), true, "同前綴兄弟目錄絕不可被刪");

  // 正常 owned-only 清理保留未登記檔案
  const removed = removeOwnedFiles(target, ["SKILL.md", "references/report-template.md"]);
  assert.equal(removed, 2);
  assert.equal(existsSync(join(target, "SKILL.md")), false);
  assert.equal(existsSync(join(target, "references", "kotlin-android.md")), true);

  // R3：目標根目錄本身是 junction 時拒絕 removeOwnedFiles
  const src = join(d, "source-skill");
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "SKILL.md"), "source-truth");
  const linkPath = join(d, "links", "my-skill");
  createDirLink(src, linkPath);
  LINKS.push(linkPath);
  assert.throws(() => removeOwnedFiles(linkPath, ["SKILL.md"]), /符號連結/);
  assert.equal(existsSync(join(src, "SKILL.md")), true);
  assert.equal(isLink(linkPath), true);
  assert.ok(resolveLinkTarget(linkPath));
  assert.equal(removeLinkOnly(linkPath), true);
  assert.equal(isLink(linkPath), false);
  assert.equal(existsSync(join(src, "SKILL.md")), true);
});

test("G6 defaultLockPath：user 與 project scope 皆使用 .siltloop-lock.json", () => {
  const userLock = defaultLockPath({ scope: "user", homeDir: "/fake/home", projectRoot: "/fake/proj" });
  const projLock = defaultLockPath({ scope: "project", homeDir: "/fake/home", projectRoot: "/fake/proj" });
  assert.equal(userLock, join("/fake/home", ".agents", ".siltloop-lock.json"));
  assert.equal(projLock, join("/fake/proj", ".agents", ".siltloop-lock.json"));
});

test("N4 findLegacyLockfiles：回報與 lockPath 同目錄、實際存在的舊版鎖檔（名稱照遷移前的兩個舊名逐字認）", () => {
  const dir = tmp("inst-core-legacy-");
  const lockPath = join(dir, ".siltloop-lock.json");
  const userLegacy = join(dir, ".zcode-harness-lock.json");
  const projectLegacy = join(dir, ".harness-lock.json");
  assert.deepEqual(findLegacyLockfiles(lockPath), []);

  writeFileSync(userLegacy, "{}", "utf-8");
  assert.deepEqual(findLegacyLockfiles(lockPath), [userLegacy]);
  writeFileSync(projectLegacy, "{}", "utf-8");
  assert.deepEqual(findLegacyLockfiles(lockPath), [userLegacy, projectLegacy]);

  // lockPath 本身就沿用舊名時（使用者以 --lock 指定），不算殘留。
  assert.deepEqual(findLegacyLockfiles(projectLegacy), [userLegacy]);
});

test("M1 host-detect：isLockError 辨識 EPERM/EBUSY；detectRunningHost 比對宿主進程並安全退化", () => {
  assert.equal(isLockError({ code: "EPERM" }), true);
  assert.equal(isLockError({ code: "EBUSY" }), true);
  assert.equal(isLockError({ code: "ENOENT" }), false);
  assert.equal(isLockError(null), false);

  const running = detectRunningHost("antigravity", {
    listProcesses: () => ({ ok: true, method: "mock", names: ["node.exe", "Antigravity.exe", "antigravity.exe"] }),
  });
  assert.equal(running.running, true);
  assert.equal(running.checked, true);
  assert.deepEqual(running.matchedProcesses, ["Antigravity.exe"]);

  const stopped = detectRunningHost("antigravity", {
    listProcesses: () => ({ ok: true, method: "mock", names: ["node.exe", "explorer.exe"] }),
  });
  assert.equal(stopped.running, false);
  assert.equal(stopped.checked, true);
  assert.deepEqual(stopped.matchedProcesses, []);

  const failed = detectRunningHost("antigravity", {
    listProcesses: () => ({ ok: false, method: "mock", names: [], error: "timeout" }),
  });
  assert.equal(failed.running, false);
  assert.equal(failed.checked, false);
  assert.equal(failed.error, "timeout");

  const unknown = detectRunningHost("no-such-host", {
    listProcesses: () => ({ ok: true, method: "mock", names: ["Antigravity.exe"] }),
  });
  assert.equal(unknown.running, false);
  assert.equal(unknown.checked, false);
  assert.equal(unknown.status, "unknown");

  // S2 summarizeHostRunning 三態
  const sumRun = summarizeHostRunning(["antigravity"], { detectHost: () => running });
  assert.equal(sumRun.status, "running");
  assert.equal(sumRun.strategy, "per-file-atomic-fallback");
  assert.deepEqual(sumRun.processes, ["Antigravity.exe"]);

  const sumStop = summarizeHostRunning(["antigravity"], { detectHost: () => stopped });
  assert.equal(sumStop.status, "stopped");
  assert.equal(sumStop.strategy, "directory-atomic");

  const sumUnk = summarizeHostRunning(["antigravity"], { detectHost: () => failed });
  assert.equal(sumUnk.status, "unknown");
});

test("M1 hotUpdateDirectoryFiles：逐檔原子熱更新、保留未登記檔、單檔 EPERM/EBUSY 失敗全量回滾", () => {
  const d = tmp("inst-hot-");
  const target = join(d, "plugin");
  mkdirSync(join(target, "sub"), { recursive: true });
  writeFileSync(join(target, "a.txt"), "old-a");
  writeFileSync(join(target, "b.txt"), "same-b");
  writeFileSync(join(target, "stale.txt"), "stale");
  writeFileSync(join(target, "user-unowned.txt"), "precious");

  // 正常熱更新：a.txt 更新、b.txt 內容未變跳過、sub/c.txt 新增、stale.txt 清除、未登記檔保留
  const res = hotUpdateDirectoryFiles({
    targetDir: target,
    files: { "a.txt": "new-a", "b.txt": "same-b", "sub/c.txt": "new-c" },
    prevOwnedFiles: ["a.txt", "b.txt", "stale.txt"],
  });
  assert.equal(res.hotUpdated, true);
  assert.deepEqual(res.updatedFiles, ["a.txt", "sub/c.txt"]);
  assert.deepEqual(res.skippedFiles, ["b.txt"]);
  assert.deepEqual(res.removedStale, ["stale.txt"]);
  assert.equal(readFileSync(join(target, "a.txt"), "utf-8"), "new-a");
  assert.equal(readFileSync(join(target, "sub", "c.txt"), "utf-8"), "new-c");
  assert.equal(existsSync(join(target, "stale.txt")), false);
  assert.equal(readFileSync(join(target, "user-unowned.txt"), "utf-8"), "precious");

  // 反向：越界路徑與連結根目錄皆拒絕且不改動磁碟（G9）
  assert.throws(
    () =>
      hotUpdateDirectoryFiles({
        targetDir: target,
        files: { "../escape.txt": "bad" },
        prevOwnedFiles: ["a.txt"],
      }),
    /越界/,
  );
  assert.equal(existsSync(join(d, "escape.txt")), false);

  const linkRoot = join(d, "linked-plugin");
  createDirLink(target, linkRoot);
  LINKS.push(linkRoot);
  assert.throws(
    () => hotUpdateDirectoryFiles({ targetDir: linkRoot, files: { "a.txt": "via-link" }, prevOwnedFiles: ["a.txt"] }),
    /符號連結/,
  );
  assert.equal(readFileSync(join(target, "a.txt"), "utf-8"), "new-a");
});

test("M1 hotUpdateDirectoryFiles 單檔 EPERM/EBUSY 失敗完整回滾（真實 rename 第一檔、第二檔失敗）", async () => {
  const { renameSync: realRenameSync } = await import("node:fs");
  const d = tmp("inst-hot-rb-");
  const target = join(d, "plugin");
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "a.txt"), "orig-a");
  writeFileSync(join(target, "b.txt"), "orig-b");
  writeFileSync(join(target, "keep.txt"), "user-keep");

  let calls = 0;
  let caught = null;
  try {
    hotUpdateDirectoryFiles({
      targetDir: target,
      files: { "a.txt": "next-a", "b.txt": "next-b", "new-only.txt": "fresh" },
      prevOwnedFiles: ["a.txt", "b.txt"],
      ops: {
        renameSync(from, to) {
          calls += 1;
          if (calls === 2) {
            const e = new Error("EPERM: operation not permitted");
            e.code = "EPERM";
            throw e;
          }
          return realRenameSync(from, to);
        },
      },
    });
  } catch (err) {
    caught = err;
  }

  assert.ok(caught, "第二檔 EPERM 必須拋錯");
  assert.equal(caught.code, "EPERM");
  assert.equal(caught.rolledBack, true);
  assert.equal(readFileSync(join(target, "a.txt"), "utf-8"), "orig-a", "第一檔已寫入必須回滾至原內容");
  assert.equal(readFileSync(join(target, "b.txt"), "utf-8"), "orig-b", "第二檔應維持原內容");
  assert.equal(existsSync(join(target, "new-only.txt")), false, "未寫入的新檔不應存在");
  assert.equal(readFileSync(join(target, "keep.txt"), "utf-8"), "user-keep", "未登記檔必須完好");
  assert.equal(readdirSync(target).some((n) => n.includes(".tmp.")), false, "不可遺留 .tmp 暫存檔");

  // S4：回滾階段若還原寫入也失敗，rolledBack 必須為 false 並記錄 rollbackFailures
  let calls2 = 0;
  let rbFailErr = null;
  try {
    hotUpdateDirectoryFiles({
      targetDir: target,
      files: { "a.txt": "fail-rb-a", "b.txt": "fail-rb-b" },
      prevOwnedFiles: ["a.txt", "b.txt"],
      ops: {
        renameSync(from, to) {
          calls2 += 1;
          if (calls2 === 2) {
            const e = new Error("EBUSY: locked");
            e.code = "EBUSY";
            throw e;
          }
          return realRenameSync(from, to);
        },
        rollbackWriteFileSync() {
          throw new Error("EACCES: rollback denied");
        },
      },
    });
  } catch (err) {
    rbFailErr = err;
  }
  assert.ok(rbFailErr);
  assert.equal(rbFailErr.rolledBack, false, "回滾失敗時 rolledBack 絕不可偽報 true");
  assert.equal(rbFailErr.rollbackFailures.length, 1);
  assert.equal(rbFailErr.rollbackFailures[0].rel, "a.txt");
});

test("M1 lockfile 共享目標參考計數 ＋ planner 依 capabilities 驅動技能落點與預設模式", () => {
  const d = tmp("inst-cap-plan-");
  const proj = join(d, "proj");
  const home = join(d, "home");
  const srcSkill = join(d, "src-skill");
  mkdirSync(srcSkill, { recursive: true });
  writeFileSync(join(srcSkill, "SKILL.md"), "---\nname: demo\n---\n# Demo\n");

  // lockfile 參考計數
  const sharedPath = join(proj, ".agents", "skills", "demo");
  let lock = { schemaVersion: 1, entries: [] };
  lock = upsertEntry(lock, { id: "a:project:skill:demo", targetPath: sharedPath });
  lock = upsertEntry(lock, { id: "b:project:skill:demo", targetPath: sharedPath });
  assert.equal(findEntriesByTargetPath(lock, sharedPath).length, 2);
  assert.equal(countTargetRefs(lock, sharedPath), 2);
  assert.equal(countTargetRefs(lock, sharedPath, { excludeId: "a:project:skill:demo" }), 1);

  // capabilities 驅動落點與 defaultSkillMode
  const wbCaps = {
    projectSkillsDir: ".workbuddy/skills",
    userSkillsDir: "~/.workbuddy/skills",
    defaultSkillScope: "project",
    defaultSkillMode: "copy",
  };
  assert.equal(resolveSkillTargetDir({ capabilities: wbCaps, scope: "project", projectRoot: proj }), join(proj, ".workbuddy", "skills"));
  assert.equal(resolveSkillTargetDir({ capabilities: wbCaps, scope: "user", homeDir: home }), join(home, ".workbuddy", "skills"));
  assert.equal(resolveSkillMode({ capabilities: wbCaps, mode: "auto" }), "copy");
  assert.equal(resolveSkillMode({ capabilities: wbCaps, mode: "junction" }), "junction");

  const actAuto = planSkillAction({
    adapter: { id: "workbuddy-mock", capabilities: wbCaps },
    scope: "project",
    mode: "auto",
    name: "demo",
    version: "1.0.0",
    sourceDir: srcSkill,
    projectRoot: proj,
    homeDir: home,
  });
  assert.equal(actAuto.mode, "copy");
  assert.equal(actAuto.targetPath, join(proj, ".workbuddy", "skills", "demo"));
  assert.ok(actAuto.files["SKILL.md"]);

  // 不支援 projectSkillsDir 時回 null
  const noProjCaps = { projectSkillsDir: null, userSkillsDir: "~/.agents/skills", defaultSkillMode: "junction" };
  assert.equal(resolveSkillTargetDir({ capabilities: noProjCaps, scope: "project", projectRoot: proj }), null);
});

test("N8 S4/G1/G3 configPatches 生命週期：更新回退舊項目（遵守參考計數）、損毀 config.json 阻斷預檢與卸載、路徑正規化比對", () => {
  const d = tmp("inst-n8-configpatches-");
  const lockPath = join(d, "install-lock.json");
  const cfgA = join(d, "cfg-a", "config.json");
  const cfgB = join(d, "cfg-b", "config.json");
  const targetA = join(d, "plugins", "p1");
  const targetB = join(d, "plugins", "p2");

  const makeCopyAction = (name, targetPath, cfgFile, patchValue = targetPath) => ({
    harness: "zcode",
    scope: "user",
    kind: "plugin",
    name,
    version: "1.0.0",
    mode: "copy",
    targetPath,
    sourceSha256: `src-${name}`,
    renderedSha256: hashFileMap({ "a.txt": `${name}\n` }),
    files: { "a.txt": `${name}\n` },
    configPatches: [{ type: "json-array-add", filePath: cfgFile, keyPath: "plugins.dirs", value: patchValue }],
    degraded: [],
  });

  // 1. G1：config.json 損毀時，executeActions 預檢階段直接拋錯，不落盤目標檔也不寫鎖檔
  mkdirSync(dirname(cfgA), { recursive: true });
  writeFileSync(cfgA, "{ broken");
  assert.throws(
    () => executeActions([makeCopyAction("p1", targetA, cfgA)], { lockPath, sourceRepo: d }),
    /JSON|解析|Unexpected|Expected/,
  );
  assert.equal(existsSync(targetA), false, "預檢失敗不得寫入目標目錄");
  assert.equal(existsSync(lockPath), false, "預檢失敗不得寫入鎖檔");

  // 2. 正常安裝 p1 與 p2（兩者共享同一條 plugins.dirs 值，測試參考計數）
  writeFileSync(cfgA, JSON.stringify({ plugins: { dirs: [] }, keepMe: true }));
  executeActions([makeCopyAction("p1", targetA, cfgA, targetA), makeCopyAction("p2", targetB, cfgA, targetA)], {
    lockPath,
    sourceRepo: d,
  });
  assert.deepEqual(JSON.parse(readFileSync(cfgA, "utf-8")).plugins.dirs, [targetA]);

  // 3. G1：卸載 p2 時因 p1 仍引用同一 patch（stillReferenced === true），cfgA 必須保留 targetA
  executeUninstall({ lockPath, harness: "zcode", only: ["p2"] });
  assert.deepEqual(JSON.parse(readFileSync(cfgA, "utf-8")).plugins.dirs, [targetA]);

  // 4. G3：updateOnly 在 Windows 路徑大小寫差異下應視為 patchesMatch（unchanged）
  if (process.platform === "win32") {
    const toggledCaseTarget =
      targetA[0] === targetA[0].toUpperCase()
        ? targetA[0].toLowerCase() + targetA.slice(1)
        : targetA[0].toUpperCase() + targetA.slice(1);
    const resCase = executeActions([makeCopyAction("p1", targetA, cfgA, toggledCaseTarget)], {
      lockPath,
      sourceRepo: d,
      updateOnly: true,
    });
    assert.equal(resCase.results[0].status, "unchanged");
  }

  // 5. S4：更新 p1 將 configPatch 改指向 cfgB，必須自動回退 cfgA 中的舊項目（不留孤兒）
  mkdirSync(dirname(cfgB), { recursive: true });
  writeFileSync(cfgB, JSON.stringify({ plugins: { dirs: [] } }));
  const resMove = executeActions([makeCopyAction("p1", targetA, cfgB, targetA)], {
    lockPath,
    sourceRepo: d,
    updateOnly: true,
  });
  assert.equal(resMove.results[0].status, "updated");
  assert.deepEqual(JSON.parse(readFileSync(cfgA, "utf-8")).plugins.dirs, [], "S4：舊設定檔的失效項目必須回退清理");
  assert.deepEqual(JSON.parse(readFileSync(cfgB, "utf-8")).plugins.dirs, [targetA], "新設定檔必須寫入新項目");

  // 6. S4：卸載當下 cfgB JSON 損毀 → 必須拋錯阻斷，且不可靜默從鎖檔移除 p1
  writeFileSync(cfgB, "{ corrupted");
  assert.throws(() => executeUninstall({ lockPath, harness: "zcode", only: ["p1"] }), /無法解析設定檔 JSON/);
  const lockAfterFailedUninstall = JSON.parse(readFileSync(lockPath, "utf-8"));
  assert.ok(
    lockAfterFailedUninstall.entries.some((e) => e.name === "p1"),
    "S4：config.json 損毀導致回退失敗時，不可靜默移除鎖檔條目",
  );
});
