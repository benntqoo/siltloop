// T3：沙箱全鏈端到端測試（S6 臨時源副本＋R1 copy 裝態＋R2 交易式衝突預檢＋R5 plain update 修復＋R6 CLI 錯誤碼＋R7 project scope＋D2/D4 反向分支）。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { antigravityAdapter } from "../src/adapters/antigravity.mjs";
import { runDoctor } from "../src/core/doctor.mjs";
import { createDirLink, isLink, removeLinkOnly } from "../src/core/fs-ops.mjs";
import { readLockfile } from "../src/core/lockfile.mjs";
import { executeActions, executeUninstall, planSkillAction } from "../src/core/planner.mjs";
import { runCli } from "../src/cli.mjs";

const REAL_REPO = fileURLToPath(new URL("..", import.meta.url));
const HARNESS_CLI = join(REAL_REPO, "bin", "siltloop.mjs");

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

/** S6：複製最小真源樹進臨時副本，讓 e2e 的 junction 永不指向真實倉庫工作樹。 */
function makeTempRepoCopy() {
  const copy = tmp("inst-repo-copy-");
  cpSync(join(REAL_REPO, "plugins", "memory-loop"), join(copy, "plugins", "memory-loop"), { recursive: true });
  cpSync(join(REAL_REPO, "plugins", "project-guardrails"), join(copy, "plugins", "project-guardrails"), { recursive: true });
  cpSync(join(REAL_REPO, "plugins", "skill-forge"), join(copy, "plugins", "skill-forge"), { recursive: true });
  cpSync(join(REAL_REPO, "skills", "cross-review"), join(copy, "skills", "cross-review"), { recursive: true });
  cpSync(join(REAL_REPO, "skills", "doc-protocol"), join(copy, "skills", "doc-protocol"), { recursive: true });
  cpSync(join(REAL_REPO, "subagents"), join(copy, "subagents"), { recursive: true });
  cpSync(join(REAL_REPO, "src", "shims"), join(copy, "src", "shims"), { recursive: true });
  return copy;
}

function runCliInCopy(args, repoRoot) {
  const prev = process.env.PLUGIN_TELEMETRY;
  process.env.PLUGIN_TELEMETRY = "off";
  try {
    return runCli(args, { repoRoot });
  } finally {
    if (prev === undefined) delete process.env.PLUGIN_TELEMETRY;
    else process.env.PLUGIN_TELEMETRY = prev;
  }
}

test("沙箱全鏈（S6+R2+R4+R5+R10）：預檢衝突零孤兒 → install → doctor → shim/add → 竄改後 plain update 修復 → D2 改源＋陳舊檔清理 → D4 壞連結 → owned-only uninstall", () => {
  const fakeRepo = makeTempRepoCopy();
  const scratch = tmp("inst-e2e-");
  const fakeHome = join(scratch, "home");
  const fakeConfig = join(fakeHome, ".gemini", "config");
  const fakeLock = join(fakeHome, ".agents", ".siltloop-lock.json");
  const fakeWs = join(scratch, "ws");
  mkdirSync(fakeConfig, { recursive: true });
  writeFileSync(join(fakeConfig, "config.json"), JSON.stringify({ plugins: {}, userSettings: {} }, null, 2));
  mkdirSync(join(fakeWs, ".git"), { recursive: true });
  mkdirSync(join(fakeWs, ".agents", "memory"), { recursive: true });
  writeFileSync(
    join(fakeWs, ".agents", "memory", "MEMORY.md"),
    "<!-- memory-loop -->\n# 測試記憶\n- **沙箱事實**：Antigravity shim 注入驗證通過。\n",
  );

  const common = ["--harness", "antigravity", "--home", fakeHome, "--config-root", fakeConfig, "--lock", fakeLock];
  const mlDir = join(fakeConfig, "plugins", "memory-loop");
  const revLink = join(fakeConfig, "skills", "cross-review");

  // 0. R2 交易式衝突預檢：第二個動作衝突時，第一個動作絕不可已落盤
  mkdirSync(revLink, { recursive: true });
  writeFileSync(join(revLink, "USER-NOTES.md"), "unregistered");
  const preConflict = runCliInCopy(["install", ...common], fakeRepo);
  assert.equal(preConflict.exitCode, 3);
  assert.equal(existsSync(mlDir), false, "R2：第二項衝突時第一項 memory-loop 絕不可寫入磁碟");
  assert.equal(existsSync(fakeLock), false);
  rmSync(revLink, { recursive: true, force: true });

  // 1. update 尚未安裝時回 skipped（M09/M41）
  const updUninstalled = runCliInCopy(["update", ...common], fakeRepo);
  assert.equal(updUninstalled.exitCode, 0);
  assert.equal(updUninstalled.payload.results.length, 9);
  assert.ok(updUninstalled.payload.results.every((r) => r.status === "skipped"));

  // 2. dry-run 不寫檔
  const dry = runCliInCopy(["install", ...common, "--dry-run"], fakeRepo);
  assert.equal(dry.exitCode, 0);
  assert.equal(existsSync(fakeLock), false);
  assert.equal(existsSync(mlDir), false);

  // 3. 正式 install + doctor PASS + 已登記項重跑 install（M48）
  const inst = runCliInCopy(["install", ...common], fakeRepo);
  assert.equal(inst.exitCode, 0);
  LINKS.push(revLink, join(fakeConfig, "skills", "doc-protocol"));
  assert.equal(isLink(revLink), true);
  assert.equal(runCliInCopy(["doctor", ...common], fakeRepo).exitCode, 0);

  // M48：已登記項重跑 plain install（不帶 --force）應成功回 updated 而非衝突，且 doctor 仍綠
  const reinst = runCliInCopy(["install", ...common], fakeRepo);
  assert.equal(reinst.exitCode, 0);
  assert.equal(reinst.payload.results.length, 9);
  assert.ok(reinst.payload.results.every((r) => r.status === "updated"));
  assert.equal(runCliInCopy(["doctor", ...common], fakeRepo).exitCode, 0);

  // 無改動時 plain update 判 unchanged（M03）
  const updNoop = runCliInCopy(["update", ...common], fakeRepo);
  assert.equal(updNoop.exitCode, 0);
  assert.equal(updNoop.payload.results.length, 9);
  assert.ok(updNoop.payload.results.every((r) => r.status === "unchanged"));

  // 4. 實跑已安裝的 Antigravity shim（SessionStart → injectSteps）
  const shimRes = spawnSync(process.execPath, [join(mlDir, "shims", "antigravity-hook.mjs"), "recall-memory"], {
    cwd: mlDir,
    input: JSON.stringify({
      conversationId: "conv-e2e",
      workspacePaths: [fakeWs],
      cwd: fakeWs,
      hookEventName: "SessionStart",
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: mlDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(shimRes.status, 0, shimRes.stderr);
  const agyOut = JSON.parse(shimRes.stdout);
  assert.equal(agyOut.injectSteps.length, 1);
  assert.match(agyOut.injectSteps[0].systemMessage.systemMessage, /Antigravity shim 注入驗證通過/);

  // 5. 實跑已安裝的 project.mjs add 寫入沙箱收件箱
  const addRes = spawnSync(
    process.execPath,
    [join(mlDir, "hooks", "lib", "project.mjs"), "add", "--cwd", fakeWs, "--type", "fact", "--fact", "Antigravity 沙箱寫入測試"],
    { encoding: "utf-8", env: { ...process.env, PLUGIN_TELEMETRY: "off" } },
  );
  assert.equal(addRes.status, 0, addRes.stderr);
  assert.equal(JSON.parse(addRes.stdout).added, true);

  // 6. R5：竄改安裝態檔案 → doctor D3 FAIL（帶修復提示）→ 不帶 --force 的 plain update 自動修復回 PASS
  writeFileSync(join(mlDir, "plugin.json"), '{"name":"tampered"}\n');
  const docTampered = runCliInCopy(["doctor", ...common, "--fix-dry-run"], fakeRepo);
  assert.equal(docTampered.exitCode, 1);
  assert.ok(docTampered.payload.checks.some((c) => c.code === "D3" && c.severity === "FAIL" && c.message.includes("update")));
  assert.ok(docTampered.payload.fixSuggestions.length >= 1);

  const plainUpd = runCliInCopy(["update", ...common], fakeRepo);
  assert.equal(plainUpd.exitCode, 0);
  assert.equal(plainUpd.payload.results.find((r) => r.id.endsWith("memory-loop")).status, "updated");
  assert.equal(runCliInCopy(["doctor", ...common], fakeRepo).exitCode, 0);

  // 7. D2 源漂移（M22）＋陳舊檔清理（M02）
  const extraSrc = join(fakeRepo, "plugins", "memory-loop", "hooks", "lib", "extra-temp.mjs");
  writeFileSync(extraSrc, "export const v = 1;\n");
  const docDrift = runCliInCopy(["doctor", ...common], fakeRepo);
  assert.equal(docDrift.exitCode, 0);
  assert.ok(docDrift.payload.checks.some((c) => c.code === "D2" && c.severity === "WARN"));
  assert.equal(runCliInCopy(["update", ...common], fakeRepo).exitCode, 0);
  assert.equal(existsSync(join(mlDir, "hooks", "lib", "extra-temp.mjs")), true);

  // 刪除源裡的 extra-temp.mjs 並放未登記檔（含跳過表內的 node_modules 與 .git，N1-b）→ update 應清掉陳舊 owned 檔並保留全部未登記檔
  const userNote = join(mlDir, "user-private-note.txt");
  const nmFile = join(mlDir, "node_modules", "pkg", "index.js");
  const gitFile = join(mlDir, ".git", "config");
  writeFileSync(userNote, "keep-me");
  mkdirSync(join(mlDir, "node_modules", "pkg"), { recursive: true });
  mkdirSync(join(mlDir, ".git"), { recursive: true });
  writeFileSync(nmFile, "module.exports = 1;\n");
  writeFileSync(gitFile, "[core]\n");
  rmSync(extraSrc, { force: true });
  assert.equal(runCliInCopy(["update", ...common], fakeRepo).exitCode, 0);
  assert.equal(existsSync(join(mlDir, "hooks", "lib", "extra-temp.mjs")), false, "陳舊 owned 檔應被清除");
  assert.equal(existsSync(userNote), true, "使用者未登記檔應保留");
  assert.equal(existsSync(nmFile), true, "N1-b：node_modules 內未登記檔不可在 update 時被刪");
  assert.equal(existsSync(gitFile), true, "N1-b：.git 內未登記檔不可在 update 時被刪");

  // 8. D4 三種壞連結反向分支（缺失 M26 / 目標漂移 M25 / 懸空 M24）
  removeLinkOnly(revLink);
  const docMissingLink = runCliInCopy(["doctor", ...common], fakeRepo);
  assert.equal(docMissingLink.exitCode, 1);
  assert.ok(docMissingLink.payload.checks.some((c) => c.code === "D4" && c.severity === "FAIL" && c.message.includes("缺失")));

  // M25：連結改指別處（目標漂移）
  const wrongTarget = join(scratch, "wrong-skill-dir");
  mkdirSync(wrongTarget, { recursive: true });
  createDirLink(wrongTarget, revLink);
  const docDriftedLink = runCliInCopy(["doctor", ...common], fakeRepo);
  assert.equal(docDriftedLink.exitCode, 1);
  assert.ok(docDriftedLink.payload.checks.some((c) => c.code === "D4" && c.severity === "FAIL" && c.message.includes("目標漂移")));

  // M24：連結目標被刪（懸空連結）
  rmSync(wrongTarget, { recursive: true, force: true });
  const docDanglingLink = runCliInCopy(["doctor", ...common], fakeRepo);
  assert.equal(docDanglingLink.exitCode, 1);
  assert.ok(docDanglingLink.payload.checks.some((c) => c.code === "D4" && c.severity === "FAIL" && c.message.includes("懸空")));

  // plain update 修回連結
  assert.equal(runCliInCopy(["update", ...common], fakeRepo).exitCode, 0);
  assert.equal(runCliInCopy(["doctor", ...common], fakeRepo).exitCode, 0);

  // 9. owned-only uninstall 保留使用者未登記檔，且臨時副本真源完好
  const uninst = runCliInCopy(["uninstall", ...common], fakeRepo);
  assert.equal(uninst.exitCode, 0);
  assert.equal(existsSync(join(mlDir, "hooks.json")), false);
  assert.equal(existsSync(userNote), true);
  assert.equal(existsSync(nmFile), true);
  assert.equal(existsSync(gitFile), true);
  assert.equal(isLink(revLink), false);
  assert.equal(existsSync(join(fakeRepo, "skills", "cross-review", "SKILL.md")), true);

  // 10. 衝突保護 exit 3；加 --force 覆蓋未登記目錄時仍保留未登記使用者檔（N1-a）
  const conflict = runCliInCopy(["install", ...common, "--only", "memory-loop"], fakeRepo);
  assert.equal(conflict.exitCode, 3);
  const forced = runCliInCopy(["install", ...common, "--only", "memory-loop", "--force"], fakeRepo);
  assert.equal(forced.exitCode, 0);
  assert.equal(existsSync(userNote), true, "N1-a：--force 安裝到未登記目錄仍須保留使用者未登記檔");
  assert.equal(existsSync(nmFile), true, "N1-a：--force 安裝仍須保留 node_modules 未登記檔");
});

test("R1 copy 模式＋R6 CLI 錯誤碼＋R7 project scope doctor D2", () => {
  const fakeRepo = makeTempRepoCopy();
  const scratch = tmp("inst-e2e-extra-");
  const fakeHome = join(scratch, "home");
  const fakeConfig = join(fakeHome, ".gemini", "config");
  const fakeLock = join(fakeHome, ".agents", ".siltloop-lock.json");
  mkdirSync(fakeConfig, { recursive: true });

  // R1：--mode copy 安裝 cross-review 後 doctor 必 PASS，且換回 junction 的 update 不拋 EEXIST
  const common = ["--harness", "antigravity", "--home", fakeHome, "--config-root", fakeConfig, "--lock", fakeLock];
  assert.equal(runCliInCopy(["install", ...common, "--mode", "copy", "--only", "cross-review"], fakeRepo).exitCode, 0);
  const docCopy = runCliInCopy(["doctor", ...common], fakeRepo);
  assert.equal(docCopy.exitCode, 0, JSON.stringify(docCopy.payload));
  const toJunc = runCliInCopy(["update", ...common, "--mode", "junction", "--only", "cross-review"], fakeRepo);
  assert.equal(toJunc.exitCode, 0, JSON.stringify(toJunc.payload));
  const jLink = join(fakeConfig, "skills", "cross-review");
  LINKS.push(jLink);
  assert.equal(isLink(jLink), true);

  // R6 + N2：未知組件、取值旗標缺值皆回 exit 2，且一律隔離 --home/--lock 與 cwd/env，絕不觸碰真實 HOME
  const isolatedEnv = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, PLUGIN_TELEMETRY: "off" };
  const rUnknownOnly = spawnSync(
    process.execPath,
    [HARNESS_CLI, "install", "--home", fakeHome, "--lock", fakeLock, "--only", "no-such-comp", "--json"],
    { cwd: scratch, env: isolatedEnv, encoding: "utf-8" },
  );
  assert.equal(rUnknownOnly.status, 2);
  const rMissingVal = spawnSync(
    process.execPath,
    [HARNESS_CLI, "install", "--home", fakeHome, "--lock", fakeLock, "--config-root", "--dry-run", "--json"],
    { cwd: scratch, env: isolatedEnv, encoding: "utf-8" },
  );
  assert.equal(rMissingVal.status, 2);

  // R7：project scope 的 install + doctor 必執行 D2（補 --home 隔離避免讀真實 config.json）
  const projWs = join(scratch, "proj");
  mkdirSync(projWs, { recursive: true });
  const projArgs = ["--harness", "antigravity", "--scope", "project", "--root", projWs, "--home", fakeHome];
  assert.equal(runCliInCopy(["install", ...projArgs, "--only", "memory-loop"], fakeRepo).exitCode, 0);
  const docProj = runCliInCopy(["doctor", ...projArgs], fakeRepo);
  assert.equal(docProj.exitCode, 0, JSON.stringify(docProj.payload));
  assert.ok(docProj.payload.checks.some((c) => c.code === "D2" && c.severity === "PASS"), "project scope 必須執行 D2 源檢查");
  const skillText = readFileSync(join(projWs, ".agents", "plugins", "memory-loop", "skills", "memory-add", "SKILL.md"), "utf-8");
  assert.match(skillText, /\.agents/);
  assert.doesNotMatch(skillText, /\.gemini/);
});

/** 隔離家目錄：home/.agents/ 已建好，路徑一次算齊；cwd 用 scratch（與倉庫無關），HOME／USERPROFILE 也指過去。 */
function isolatedHome(prefix) {
  const scratch = tmp(prefix);
  const fakeHome = join(scratch, "home");
  mkdirSync(join(fakeHome, ".agents"), { recursive: true });
  return {
    scratch,
    fakeHome,
    env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, PLUGIN_TELEMETRY: "off" },
    newLock: join(fakeHome, ".agents", ".siltloop-lock.json"),
    // 遷移前的 user scope 鎖檔名，逐字寫死：偵測要抓得到名稱表被改錯。
    oldLock: join(fakeHome, ".agents", ".zcode-harness-lock.json"),
  };
}

/** 放一個空的舊版鎖檔，模擬「舊 harness uninstall 過、殘留未清」的狀態。 */
const addLegacyLock = (h) => writeFileSync(h.oldLock, JSON.stringify({ schemaVersion: 1, entries: [] }), "utf-8");

/** 以 bin/siltloop.mjs 為入口、帶 --json 跑一個子命令。 */
function runBin(args, cwd, env) {
  return spawnSync(process.execPath, [HARNESS_CLI, ...args, "--json"], { cwd, env, encoding: "utf-8" });
}

test("S4 舊鎖檔偵測遷移提示 ＋ G6 跨 cwd 呼叫 bin/siltloop.mjs", () => {
  const h = isolatedHome("inst-e2e-s4g6-");
  const fakeConfig = join(h.fakeHome, ".gemini", "config");
  mkdirSync(join(fakeConfig, "plugins", "memory-loop"), { recursive: true });
  addLegacyLock(h);
  const scope = ["--home", h.fakeHome, "--config-root", fakeConfig, "--lock", h.newLock];

  // G6：跨 cwd 執行 bin/siltloop.mjs list（cwd 設為與倉庫無關的 scratch）
  const rList = runBin(["list", "--home", h.fakeHome, "--config-root", fakeConfig], h.scratch, h.env);
  assert.equal(rList.status, 0, rList.stderr);
  const listJson = JSON.parse(rList.stdout);
  assert.equal(listJson.harnesses[0].id, "antigravity");
  assert.equal(listJson.harnesses[0].installed, true);

  // S4：doctor 偵測到舊鎖檔時必輸出遷移 WARN（不靜默空轉）
  const rDoc = runBin(["doctor", "--harness", "antigravity", ...scope], h.scratch, h.env);
  assert.equal(rDoc.status, 0, rDoc.stderr);
  const docJson = JSON.parse(rDoc.stdout);
  assert.ok(
    docJson.checks.some((c) => c.code === "D1" && c.severity === "WARN" && c.message.includes("舊版 harness 鎖檔")),
    JSON.stringify(docJson.checks),
  );

  // S4：install 撞到既有無鎖檔目錄且有舊鎖檔時，exit 3 訊息含遷移指引
  const rConf = runBin(["install", "--harness", "antigravity", "--only", "memory-loop", ...scope], h.scratch, h.env);
  assert.equal(rConf.status, 3);
  assert.match(JSON.parse(rConf.stdout).error, /舊版 harness 鎖檔/);
});

test("N5 doctor：新鎖檔損毀且留有舊鎖檔時，warnings 仍等於 checks 裡的 WARN 條數", () => {
  const h = isolatedHome("inst-e2e-n5-");
  addLegacyLock(h);
  writeFileSync(h.newLock, "{ 不是 JSON", "utf-8");

  const r = runBin(["doctor", "--harness", "antigravity", "--home", h.fakeHome, "--lock", h.newLock], h.scratch, h.env);
  assert.equal(r.status, 1, r.stderr);
  const doc = JSON.parse(r.stdout);
  assert.equal(doc.hardFails, 1);
  assert.ok(doc.checks.some((c) => c.severity === "WARN" && c.message.includes("舊版 harness 鎖檔")), JSON.stringify(doc.checks));
  assert.equal(doc.warnings, doc.checks.filter((c) => c.severity === "WARN").length);
});

test("N9 diff：留有舊版鎖檔時附遷移提示，沒有舊鎖檔則不多說", () => {
  const h = isolatedHome("inst-e2e-n9-");
  const args = ["diff", "--harness", "antigravity", "--home", h.fakeHome, "--lock", h.newLock];

  const clean = runBin(args, h.scratch, h.env);
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal("hint" in JSON.parse(clean.stdout), false);

  addLegacyLock(h);
  const legacy = runBin(args, h.scratch, h.env);
  assert.equal(legacy.status, 0, legacy.stderr);
  const doc = JSON.parse(legacy.stdout);
  assert.deepEqual(doc.legacyLockfiles, [h.oldLock]);
  assert.match(doc.hint, /舊版 harness 鎖檔/);
  assert.equal(doc.diffs.length, antigravityAdapter.knownComponents.length);
  assert.ok(doc.diffs.every((d) => d.state === "not-installed"));
});

test("M1 EPERM/EBUSY 整目錄鎖定退回逐檔原子熱更新 ＋ 單檔失敗回滾 E2E", () => {
  const fakeRepo = makeTempRepoCopy();
  const scratch = tmp("inst-e2e-hot-");
  const fakeHome = join(scratch, "home");
  const fakeConfig = join(fakeHome, ".gemini", "config");
  const fakeLock = join(fakeHome, ".agents", ".siltloop-lock.json");
  mkdirSync(fakeConfig, { recursive: true });

  const planV1 = antigravityAdapter.plan({
    repoRoot: fakeRepo,
    scope: "user",
    mode: "copy",
    only: ["memory-loop"],
    homeDir: fakeHome,
    configRoot: fakeConfig,
  });
  const initRes = executeActions(planV1, { lockPath: fakeLock, sourceRepo: fakeRepo });
  assert.equal(initRes.results[0].status, "installed");
  const mlDir = planV1[0].targetPath;
  const userNote = join(mlDir, "user-keep.txt");
  writeFileSync(userNote, "keep-across-hot-update");

  // 1. 修改源檔並模擬整目錄 rename 拋 EPERM（宿主持有目錄句柄）→ 自動退回逐檔原子熱更新成功
  const extraSrc = join(fakeRepo, "plugins", "memory-loop", "hooks", "lib", "hot-added.mjs");
  writeFileSync(extraSrc, "export const hot = 1;\n");
  const planV2 = antigravityAdapter.plan({
    repoRoot: fakeRepo,
    scope: "user",
    mode: "copy",
    only: ["memory-loop"],
    homeDir: fakeHome,
    configRoot: fakeConfig,
  });
  const hotRes = executeActions(planV2, {
    lockPath: fakeLock,
    sourceRepo: fakeRepo,
    updateOnly: true,
    detectHost: () => ({ harness: "antigravity", status: "running", running: true, matchedProcesses: ["Antigravity.exe"], checked: true, method: "mock" }),
    fsOps: {
      renameDirSync() {
        const err = new Error("EPERM: operation not permitted, rename");
        err.code = "EPERM";
        throw err;
      },
    },
  });
  assert.equal(hotRes.results[0].status, "updated");
  assert.equal(hotRes.results[0].hotUpdated, true);
  assert.equal(hotRes.results[0].swapStrategy, "per-file-atomic");
  assert.equal(hotRes.results[0].degradeReason, "EPERM on directory rename");
  assert.equal(hotRes.hostRunning.running, true);
  assert.deepEqual(hotRes.hostRunning.processes, ["Antigravity.exe"]);
  assert.equal(existsSync(join(mlDir, "hooks", "lib", "hot-added.mjs")), true);
  assert.equal(readFileSync(userNote, "utf-8"), "keep-across-hot-update");
  assert.equal(
    runDoctor({
      adapters: new Map([["antigravity", antigravityAdapter]]),
      lockPath: fakeLock,
      repoRoot: fakeRepo,
      harness: "antigravity",
      envOpts: { homeDir: fakeHome, configRoot: fakeConfig },
      detectHost: () => ({ harness: "antigravity", status: "running", running: true, matchedProcesses: ["Antigravity.exe"], checked: true, method: "mock" }),
    }).ok,
    true,
  );

  // 2. 再次改動兩個源檔，模擬目錄 rename EBUSY 且第二個單檔 rename 拋 EBUSY → 全量回滾、鎖檔未變、附宿主關閉提示且不洩漏 .tmp 路徑
  const prevLockRaw = readFileSync(fakeLock, "utf-8");
  writeFileSync(extraSrc, "export const hot = 2;\n");
  const extraSrc2 = join(fakeRepo, "plugins", "memory-loop", "hooks", "lib", "hot-added-2.mjs");
  writeFileSync(extraSrc2, "export const hot2 = 2;\n");
  const planV3 = antigravityAdapter.plan({
    repoRoot: fakeRepo,
    scope: "user",
    mode: "copy",
    only: ["memory-loop"],
    homeDir: fakeHome,
    configRoot: fakeConfig,
  });
  let fileRenames = 0;
  let caught = null;
  try {
    executeActions(planV3, {
      lockPath: fakeLock,
      sourceRepo: fakeRepo,
      updateOnly: true,
      detectHost: () => ({ harness: "antigravity", status: "running", running: true, matchedProcesses: ["Antigravity.exe"], checked: true, method: "mock" }),
      fsOps: {
        renameDirSync() {
          const err = new Error("EBUSY: resource busy");
          err.code = "EBUSY";
          throw err;
        },
        renameSync(from, to) {
          fileRenames += 1;
          if (fileRenames === 2) {
            const err = new Error("EBUSY: single file locked");
            err.code = "EBUSY";
            throw err;
          }
          return renameSync(from, to);
        },
      },
    });
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, "單檔 EBUSY 應拋錯");
  assert.equal(caught.code, "EBUSY");
  assert.equal(caught.rolledBack, true);
  assert.match(caught.message, /請先關閉宿主進程/);
  assert.doesNotMatch(caught.message, /\.tmp\./, "錯誤訊息不得洩漏內部 .tmp 暫存檔名");
  assert.equal(caught.hostRunning.running, true);
  assert.equal(readFileSync(fakeLock, "utf-8"), prevLockRaw, "失敗回滾時鎖檔不可被寫髒");
  assert.equal(readFileSync(join(mlDir, "hooks", "lib", "hot-added.mjs"), "utf-8"), "export const hot = 1;\n");
  assert.equal(existsSync(join(mlDir, "hooks", "lib", "hot-added-2.mjs")), false);
  assert.equal(readFileSync(userNote, "utf-8"), "keep-across-hot-update");

  // 3. G9：非鎖定錯誤（如 EIO）絕不可退回逐檔熱更新
  let nonLockErr = null;
  try {
    executeActions(planV3, {
      lockPath: fakeLock,
      sourceRepo: fakeRepo,
      updateOnly: true,
      fsOps: {
        renameDirSync() {
          const err = new Error("EIO: disk I/O error");
          err.code = "EIO";
          throw err;
        },
      },
    });
  } catch (err) {
    nonLockErr = err;
  }
  assert.ok(nonLockErr);
  assert.equal(nonLockErr.code, "EIO");
  assert.equal(existsSync(join(mlDir, "hooks", "lib", "hot-added-2.mjs")), false, "非鎖定錯誤絕不可退回熱更新");
});

test("M1 退出閘門：專案級 .agents/skills/ 雙模擬 adapter 共享參考計數（零衝突、卸一留盤、歸零移除）", () => {
  const fakeRepo = makeTempRepoCopy();
  const scratch = tmp("inst-e2e-shared-");
  const proj = join(scratch, "proj");
  const fakeHome = join(scratch, "home");
  mkdirSync(proj, { recursive: true });
  mkdirSync(fakeHome, { recursive: true });

  const sharedCaps = {
    projectSkillsDir: ".agents/skills",
    userSkillsDir: "~/.agents/skills",
    defaultSkillScope: "project",
    nativeVsAgentsPrecedence: "same",
    defaultSkillMode: "junction",
    supportsJunction: true,
    maxSkillDepth: 1,
    requiresProjectTrust: false,
  };
  const mockAlpha = { id: "mock-alpha", capabilities: sharedCaps };
  const mockBeta = { id: "mock-beta", capabilities: sharedCaps };
  const lockPath = join(proj, ".agents", ".siltloop-lock.json");
  const srcDir = join(fakeRepo, "skills", "cross-review");
  const sharedTarget = join(proj, ".agents", "skills", "cross-review");

  // 1. mock-alpha 安裝（junction）
  const actA = planSkillAction({
    adapter: mockAlpha,
    scope: "project",
    mode: "auto",
    name: "cross-review",
    version: "1.2.0",
    sourceDir: srcDir,
    projectRoot: proj,
    homeDir: fakeHome,
  });
  const resA = executeActions([actA], { lockPath, sourceRepo: fakeRepo });
  assert.equal(resA.results[0].status, "installed");
  LINKS.push(sharedTarget);
  assert.equal(isLink(sharedTarget), true);

  // 2. mock-beta 安裝同一技能到同一 .agents/skills/cross-review → 零 ConflictError，refCount=2
  const actB = planSkillAction({
    adapter: mockBeta,
    scope: "project",
    mode: "auto",
    name: "cross-review",
    version: "1.2.0",
    sourceDir: srcDir,
    projectRoot: proj,
    homeDir: fakeHome,
  });
  const resB = executeActions([actB], { lockPath, sourceRepo: fakeRepo });
  assert.equal(resB.results[0].status, "installed");
  assert.equal(resB.results[0].sharedRefCount, 2);
  assert.equal(readLockfile(lockPath).data.entries.length, 2);

  // 3. 卸載 mock-alpha → 磁碟目標保留（retainedByRefs=1）
  const unA = executeUninstall({ lockPath, harness: "mock-alpha", scope: "project" });
  assert.equal(unA.results[0].status, "uninstalled");
  assert.equal(unA.results[0].removed, 0);
  assert.equal(unA.results[0].retainedByRefs, 1);
  assert.equal(isLink(sharedTarget), true, "仍有另一個 harness 引用，不可刪除磁碟目標");
  assert.equal(readLockfile(lockPath).data.entries.length, 1);

  // 4. 卸載 mock-beta → 參考計數歸零，磁碟目標乾淨移除
  const unB = executeUninstall({ lockPath, harness: "mock-beta", scope: "project" });
  assert.equal(unB.results[0].status, "uninstalled");
  assert.equal(unB.results[0].removed, 1);
  assert.equal(isLink(sharedTarget), false, "引用歸零後必須乾淨移除磁碟目標");
  assert.equal(readLockfile(lockPath).data.entries.length, 0);
});

test("M1 doctor：D0 先報路徑與宿主狀態 ＋ D7 深度／SKILL.md 實體／native_first 遮蔽／requiresProjectTrust 檢查", () => {
  const fakeRepo = makeTempRepoCopy();
  const scratch = tmp("inst-e2e-d0d7-");
  const proj = join(scratch, "proj");
  const fakeHome = join(scratch, "home");
  mkdirSync(proj, { recursive: true });
  mkdirSync(fakeHome, { recursive: true });
  const lockPath = join(proj, ".agents", ".siltloop-lock.json");

  const mockNativeFirstTrust = {
    id: "mock-pi",
    capabilities: {
      projectSkillsDir: ".agents/skills",
      nativeProjectSkillsDir: ".mock-pi/skills",
      userSkillsDir: "~/.agents/skills",
      defaultSkillScope: "project",
      nativeVsAgentsPrecedence: "native_first",
      defaultSkillMode: "copy",
      supportsJunction: "unverified",
      maxSkillDepth: 1,
      requiresProjectTrust: true,
    },
    detect({ homeDir = fakeHome } = {}) {
      const root = join(homeDir, ".mock-pi");
      return {
        id: "mock-pi",
        installed: existsSync(root),
        configRoot: root,
        resolvedFrom: "default_home_missing",
        skillsDir: join(root, "skills"),
        pluginsDir: null,
        probeTrace: [{ source: "default_home", path: root, exists: false, selected: false }],
      };
    },
    plan({ repoRoot, scope = "project", mode = "auto", homeDir = fakeHome, projectRoot = proj }) {
      const act = planSkillAction({
        adapter: this,
        scope,
        mode,
        name: "cross-review",
        version: "1.2.0",
        sourceDir: join(repoRoot, "skills", "cross-review"),
        homeDir,
        projectRoot,
      });
      return act ? [act] : [];
    },
  };

  const adaptersMap = new Map([["mock-pi", mockNativeFirstTrust]]);
  const mockHost = () => ({ harness: "mock-pi", running: true, matchedProcesses: ["mock-pi.exe"], checked: true, method: "mock" });

  // 1. 尚無鎖檔時，D0 仍必須排在 D1 之前先報路徑與宿主狀態
  const docBefore = runDoctor({
    adapters: adaptersMap,
    lockPath,
    repoRoot: fakeRepo,
    harness: "mock-pi",
    envOpts: { homeDir: fakeHome, projectRoot: proj },
    detectHost: mockHost,
  });
  assert.equal(docBefore.checks[0].code, "D0");
  assert.ok(docBefore.checks.some((c) => c.code === "D0" && c.subject === "mock-pi"));
  assert.ok(docBefore.checks.some((c) => c.code === "D0" && c.subject === "mock-pi:host" && c.message.includes("宿主進程運行中")));
  assert.ok(docBefore.paths.harnesses["mock-pi"].probeTrace.length >= 1);

  // 2. 安裝後建立原生目錄同名技能 → D7 應同時通過結構檢查、報 native_first 遮蔽 WARN、報 requiresProjectTrust WARN
  const acts = mockNativeFirstTrust.plan({ repoRoot: fakeRepo, scope: "project", homeDir: fakeHome, projectRoot: proj });
  executeActions(acts, { lockPath, sourceRepo: fakeRepo });
  mkdirSync(join(proj, ".mock-pi", "skills", "cross-review"), { recursive: true });
  writeFileSync(join(proj, ".mock-pi", "skills", "cross-review", "SKILL.md"), "# native shadow\n");

  const docOk = runDoctor({
    adapters: adaptersMap,
    lockPath,
    repoRoot: fakeRepo,
    harness: "mock-pi",
    envOpts: { homeDir: fakeHome, projectRoot: proj },
    detectHost: mockHost,
  });
  assert.equal(docOk.ok, true, JSON.stringify(docOk.checks));
  assert.ok(docOk.checks.some((c) => c.code === "D7" && c.severity === "PASS" && c.message.includes("實體檔案")));
  assert.ok(docOk.checks.some((c) => c.code === "D7" && c.severity === "WARN" && c.message.includes("遮蔽")));
  assert.ok(docOk.checks.some((c) => c.code === "D7" && c.severity === "WARN" && c.message.includes("信任")));

  // 3. 在技能子目錄藏入深層 SKILL.md（違反 maxSkillDepth=1）→ D7 FAIL
  const installedSkillDir = join(proj, ".agents", "skills", "cross-review");
  mkdirSync(join(installedSkillDir, "nested-sub"), { recursive: true });
  writeFileSync(join(installedSkillDir, "nested-sub", "SKILL.md"), "# illegal nested skill\n");
  const docNested = runDoctor({
    adapters: adaptersMap,
    lockPath,
    repoRoot: fakeRepo,
    harness: "mock-pi",
    envOpts: { homeDir: fakeHome, projectRoot: proj },
    detectHost: mockHost,
  });
  assert.equal(docNested.ok, false);
  assert.ok(docNested.checks.some((c) => c.code === "D7" && c.severity === "FAIL" && c.message.includes("maxSkillDepth=1")));
  rmSync(join(installedSkillDir, "nested-sub"), { recursive: true, force: true });

  // 4. 若環境允許建立單檔 symlink，驗證單檔 SKILL.md symlink 必觸發 D7 FAIL；否則驗證缺失 SKILL.md 觸發 D7 FAIL
  const skillMdPath = join(installedSkillDir, "SKILL.md");
  const realTargetMd = join(scratch, "external-skill.md");
  writeFileSync(realTargetMd, "# external\n");
  rmSync(skillMdPath, { force: true });
  let createdFileSymlink = false;
  try {
    symlinkSync(realTargetMd, skillMdPath, "file");
    createdFileSymlink = true;
  } catch {
    createdFileSymlink = false;
  }
  const docEntity = runDoctor({
    adapters: adaptersMap,
    lockPath,
    repoRoot: fakeRepo,
    harness: "mock-pi",
    envOpts: { homeDir: fakeHome, projectRoot: proj },
    detectHost: mockHost,
  });
  assert.equal(docEntity.ok, false);
  if (createdFileSymlink) {
    assert.ok(docEntity.checks.some((c) => c.code === "D7" && c.severity === "FAIL" && c.message.includes("單檔符號連結")));
  } else {
    assert.ok(docEntity.checks.some((c) => c.code === "D7" && c.severity === "FAIL" && c.message.includes("缺少 SKILL.md")));
  }
});

test("M1 cwd 無關 bin/siltloop.mjs 回歸測試：跨目錄呼叫與經目錄連結呼叫皆正確解析真源與專案根", () => {
  const h = isolatedHome("inst-e2e-cwd-bin-");
  const projDir = join(h.scratch, "some-external-project");
  mkdirSync(projDir, { recursive: true });

  // 1. 以無關專案目錄為 cwd 執行 --scope project install / doctor / uninstall（不傳 --root）
  const rInst = runBin(["install", "--harness", "antigravity", "--scope", "project", "--only", "cross-review", "--mode", "copy", "--home", h.fakeHome], projDir, h.env);
  assert.equal(rInst.status, 0, rInst.stderr);
  assert.equal(existsSync(join(projDir, ".agents", "skills", "cross-review", "SKILL.md")), true);

  const rDoc = runBin(["doctor", "--harness", "antigravity", "--scope", "project", "--home", h.fakeHome], projDir, h.env);
  assert.equal(rDoc.status, 0, rDoc.stderr);
  const docJson = JSON.parse(rDoc.stdout);
  assert.equal(docJson.checks[0].code, "D0");
  assert.equal(docJson.ok, true);

  const rUninst = runBin(["uninstall", "--harness", "antigravity", "--scope", "project", "--home", h.fakeHome], projDir, h.env);
  assert.equal(rUninst.status, 0, rUninst.stderr);
  assert.equal(existsSync(join(projDir, ".agents", "skills", "cross-review", "SKILL.md")), false);

  // 2. 經由指向 bin/ 的目錄連結呼叫（模擬 npm link 全域入口）且 cwd 為無關目錄
  const linkedBinDir = join(h.scratch, "global-bin-link");
  createDirLink(join(REAL_REPO, "bin"), linkedBinDir);
  LINKS.push(linkedBinDir);
  const rViaLink = spawnSync(
    process.execPath,
    [join(linkedBinDir, "siltloop.mjs"), "list", "--home", h.fakeHome, "--json"],
    { cwd: h.scratch, env: h.env, encoding: "utf-8" },
  );
  assert.equal(rViaLink.status, 0, rViaLink.stderr);
  const listOut = JSON.parse(rViaLink.stdout);
  assert.equal(listOut.harnesses[0].id, "antigravity");
  assert.ok(Array.isArray(listOut.harnesses[0].probeTrace) && listOut.harnesses[0].probeTrace.length >= 2);
  assert.ok(listOut.harnesses[0].hostRunning && typeof listOut.harnesses[0].hostRunning.status === "string", "S2：list 必回報 hostRunning");
});

test("S1 共享技能不相容防護（junction→copy / copy→junction / 不同來源）與 copy+copy 共享復用", () => {
  const fakeRepo = makeTempRepoCopy();
  const fakeRepo2 = makeTempRepoCopy();
  writeFileSync(join(fakeRepo2, "skills", "cross-review", "SKILL.md"), "---\nname: cross-review\n---\n# Different Source\n");

  const scratch = tmp("inst-e2e-s1-");
  const proj = join(scratch, "proj");
  const fakeHome = join(scratch, "home");
  mkdirSync(proj, { recursive: true });
  mkdirSync(fakeHome, { recursive: true });

  const sharedCaps = {
    projectSkillsDir: ".agents/skills",
    userSkillsDir: "~/.agents/skills",
    defaultSkillScope: "project",
    nativeVsAgentsPrecedence: "same",
    defaultSkillMode: "junction",
    supportsJunction: true,
    maxSkillDepth: 1,
    requiresProjectTrust: false,
  };
  const mockA = { id: "mock-a", capabilities: sharedCaps };
  const mockB = { id: "mock-b", capabilities: sharedCaps };
  const lockPath = join(proj, ".agents", ".siltloop-lock.json");
  const src1 = join(fakeRepo, "skills", "cross-review");
  const src2 = join(fakeRepo2, "skills", "cross-review");
  const target = join(proj, ".agents", "skills", "cross-review");

  // 1. A 以 junction 安裝 → B 以 copy 嘗試共享必拋 ConflictError 且不破壞 A 的 junction
  const actAJunc = planSkillAction({ adapter: mockA, scope: "project", mode: "junction", name: "cross-review", version: "1.2.0", sourceDir: src1, projectRoot: proj, homeDir: fakeHome });
  executeActions([actAJunc], { lockPath, sourceRepo: fakeRepo });
  LINKS.push(target);

  const actBCopy = planSkillAction({ adapter: mockB, scope: "project", mode: "copy", name: "cross-review", version: "1.2.0", sourceDir: src1, projectRoot: proj, homeDir: fakeHome });
  assert.throws(() => executeActions([actBCopy], { lockPath, sourceRepo: fakeRepo }), /模式不一致/);
  assert.equal(isLink(target), true, "S1：被拒後 A 的 junction 絕不可被破壞");
  assert.equal(readLockfile(lockPath).data.entries.length, 1);

  // 2. A 以 junction 安裝 → B 以不同來源的 junction 嘗試共享必拋 ConflictError
  const actBJuncDiff = planSkillAction({ adapter: mockB, scope: "project", mode: "junction", name: "cross-review", version: "1.2.0", sourceDir: src2, projectRoot: proj, homeDir: fakeHome });
  assert.throws(() => executeActions([actBJuncDiff], { lockPath, sourceRepo: fakeRepo2 }), /來源或內容不一致/);
  executeUninstall({ lockPath, harness: "mock-a", scope: "project" });
  assert.equal(isLink(target), false);

  // 3. A 以 copy 安裝 → B 以 junction 嘗試共享必拋 ConflictError；不同來源 copy 也必拋 ConflictError
  const actACopy = planSkillAction({ adapter: mockA, scope: "project", mode: "copy", name: "cross-review", version: "1.2.0", sourceDir: src1, projectRoot: proj, homeDir: fakeHome });
  executeActions([actACopy], { lockPath, sourceRepo: fakeRepo });

  const actBJunc = planSkillAction({ adapter: mockB, scope: "project", mode: "junction", name: "cross-review", version: "1.2.0", sourceDir: src1, projectRoot: proj, homeDir: fakeHome });
  assert.throws(() => executeActions([actBJunc], { lockPath, sourceRepo: fakeRepo }), /模式不一致/);

  const actBCopyDiff = planSkillAction({ adapter: mockB, scope: "project", mode: "copy", name: "cross-review", version: "1.2.0", sourceDir: src2, projectRoot: proj, homeDir: fakeHome });
  assert.throws(() => executeActions([actBCopyDiff], { lockPath, sourceRepo: fakeRepo2 }), /來源或內容不一致/);

  // 4. 同源 copy + copy 共享成功（shared-reuse），卸一留盤、歸零清除（G9）
  const resBCopySame = executeActions([actBCopy], { lockPath, sourceRepo: fakeRepo });
  assert.equal(resBCopySame.results[0].status, "installed");
  assert.equal(resBCopySame.results[0].swapStrategy, "shared-reuse");
  assert.equal(resBCopySame.results[0].sharedRefCount, 2);

  const un1 = executeUninstall({ lockPath, harness: "mock-a", scope: "project" });
  assert.equal(un1.results[0].retainedByRefs, 1);
  assert.equal(existsSync(join(target, "SKILL.md")), true);

  const un2 = executeUninstall({ lockPath, harness: "mock-b", scope: "project" });
  assert.equal(un2.results[0].removed >= 1, true);
  assert.equal(existsSync(target), false);
});

test("S3 CLI --home 覆寫環境變數 GEMINI_CONFIG_DIR ＋ G2 doctor D0 探測失敗輸出 unknown", () => {
  const h = isolatedHome("inst-e2e-s3g2-");
  const envCfg = join(h.scratch, "env-gemini-cfg");
  const homeCfg = join(h.fakeHome, ".gemini", "config");
  mkdirSync(envCfg, { recursive: true });
  mkdirSync(homeCfg, { recursive: true });

  const envWithGemini = { ...h.env, GEMINI_CONFIG_DIR: envCfg };
  const rList = runBin(["list", "--home", h.fakeHome], h.scratch, envWithGemini);
  assert.equal(rList.status, 0, rList.stderr);
  const listJson = JSON.parse(rList.stdout);
  assert.equal(listJson.harnesses[0].resolvedFrom, "cli_home");
  assert.equal(listJson.harnesses[0].configRoot, homeCfg, "顯式 --home 必須壓過 GEMINI_CONFIG_DIR");

  const rDry = runBin(["install", "--harness", "antigravity", "--home", h.fakeHome, "--lock", h.newLock, "--dry-run"], h.scratch, envWithGemini);
  assert.equal(rDry.status, 0, rDry.stderr);
  const dryJson = JSON.parse(rDry.stdout);
  assert.ok(dryJson.results.every((r) => r.targetPath.startsWith(homeCfg)), "install 目標必須落在 --home 下而非環境變數目錄");

  // G2：進程探測失敗時 D0 必輸出 unknown
  const docUnknown = runDoctor({
    adapters: new Map([["antigravity", antigravityAdapter]]),
    lockPath: h.newLock,
    repoRoot: REAL_REPO,
    harness: "antigravity",
    envOpts: { homeDir: h.fakeHome, homeExplicit: true },
    detectHost: () => ({ harness: "antigravity", status: "unknown", running: false, matchedProcesses: [], checked: false, method: "mock", error: "timeout" }),
  });
  assert.ok(docUnknown.checks.some((c) => c.code === "D0" && c.subject === "antigravity:host" && c.message.includes("unknown")));
});

test("M2 多 Harness 專案級共享安裝（antigravity+codex+opencode+gemini-cli 共享 .agents/skills；workbuddy 獨立 copy）＋全組件 shim 實跑", () => {
  const fakeRepo = makeTempRepoCopy();
  const scratch = tmp("inst-e2e-m2-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  const lockPath = join(fakeProj, ".agents", ".siltloop-lock.json");
  mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
  mkdirSync(join(fakeProj, ".git"), { recursive: true });
  mkdirSync(join(fakeProj, ".agents"), { recursive: true });
  writeFileSync(
    join(fakeProj, ".agents", "guardrails.json"),
    JSON.stringify({
      version: 1,
      context: ["本專案禁止使用 npm install"],
      rules: [
        { tool: "Bash", pattern: "^\\s*npm\\s+install\\b", action: "deny", reason: "請改用 pnpm" },
        { tool: "Bash|Write", pattern: "\\.env$", action: "deny", reason: "禁止寫入 .env" },
        { tool: "run_command", pattern: "^\\s*rm\\s+-rf\\b", action: "deny", reason: "禁止危險刪除" },
      ],
    }),
  );

  // 1. 同時安裝至 5 家 harness（--scope project）
  const allHarnesses = "antigravity,codex,opencode,gemini-cli,workbuddy";
  const inst = runCliInCopy(
    ["install", "--harness", allHarnesses, "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(inst.exitCode, 0, JSON.stringify(inst.payload));

  const sharedCross = join(fakeProj, ".agents", "skills", "cross-review");
  const sharedDoc = join(fakeProj, ".agents", "skills", "doc-protocol");
  const wbCross = join(fakeProj, ".workbuddy", "skills", "cross-review");
  const wbDoc = join(fakeProj, ".workbuddy", "skills", "doc-protocol");
  LINKS.push(sharedCross, sharedDoc);

  // 共享層僅存單份目錄 Junction，4 家共享引用計數
  assert.equal(isLink(sharedCross), true);
  assert.equal(isLink(sharedDoc), true);
  // workbuddy 獨立落盤於 .workbuddy/skills 且為實體 copy（非 junction）
  assert.equal(isLink(wbCross), false);
  assert.equal(existsSync(join(wbCross, "SKILL.md")), true);
  assert.equal(isLink(wbDoc), false);
  assert.equal(existsSync(join(wbDoc, "SKILL.md")), true);

  // 2. doctor 針對全部 5 家 harness 全綠（且每家皆實際納入篩選檢查，防 MU5 回歸）
  const docAll = runCliInCopy(
    ["doctor", "--harness", allHarnesses, "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docAll.exitCode, 0, JSON.stringify(docAll.payload));
  assert.equal(docAll.payload.hardFails, 0);
  for (const hName of ["antigravity", "codex", "opencode", "gemini-cli", "workbuddy"]) {
    assert.ok(
      docAll.payload.checks.some((c) => c.code === "D5" && c.subject.startsWith(`${hName}:`)),
      `doctor 多 harness 篩選必須實際檢查 ${hName} 的條目`,
    );
  }

  // 3. 實跑已安裝的 project-guardrails shim：B1 文件格式（Bash、Bash|Write）與宿主原名（run_command）皆須攔截
  const pgDir = join(fakeProj, ".agents", "plugins", "project-guardrails");
  const pgBash = spawnSync(process.execPath, [join(pgDir, "shims", "antigravity-hook.mjs"), "pretooluse-guard"], {
    cwd: pgDir,
    input: JSON.stringify({
      conversationId: "conv-pg",
      workspacePaths: [fakeProj],
      cwd: fakeProj,
      hookEventName: "PreToolUse",
      toolCall: { id: "tc-1", name: "run_command", args: { CommandLine: "npm install lodash" } },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: pgDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(pgBash.status, 0, pgBash.stderr);
  const pgBashOut = JSON.parse(pgBash.stdout);
  assert.equal(pgBashOut.decision, "deny", "B1：文件格式 tool:Bash 必須攔截 Antigravity run_command");
  assert.match(pgBashOut.reason, /請改用 pnpm/);

  const pgWrite = spawnSync(process.execPath, [join(pgDir, "shims", "antigravity-hook.mjs"), "pretooluse-guard"], {
    cwd: pgDir,
    input: JSON.stringify({
      conversationId: "conv-pg",
      workspacePaths: [fakeProj],
      cwd: fakeProj,
      hookEventName: "PreToolUse",
      toolCall: { id: "tc-2", name: "write_file", args: { Path: join(fakeProj, ".env"), Content: "SECRET=1" } },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: pgDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(pgWrite.status, 0, pgWrite.stderr);
  const pgWriteOut = JSON.parse(pgWrite.stdout);
  assert.equal(pgWriteOut.decision, "deny", "B1：tool:Bash|Write 必須攔截 Antigravity write_file");
  assert.match(pgWriteOut.reason, /禁止寫入 \.env/);

  const pgNative = spawnSync(process.execPath, [join(pgDir, "shims", "antigravity-hook.mjs"), "pretooluse-guard"], {
    cwd: pgDir,
    input: JSON.stringify({
      conversationId: "conv-pg",
      workspacePaths: [fakeProj],
      cwd: fakeProj,
      hookEventName: "PreToolUse",
      toolCall: { id: "tc-3", name: "run_command", args: { CommandLine: "rm -rf /tmp/demo" } },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: pgDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(pgNative.status, 0, pgNative.stderr);
  assert.equal(JSON.parse(pgNative.stdout).decision, "deny", "B1：以宿主原名 run_command 寫的規則亦須相容");

  // 4. 實跑已安裝的 skill-forge shim（SessionStart 與 Stop 皆指向 .agents/skills；Stop 無 lastAssistantMessage 時從 transcriptPath 取）
  const sfDir = join(fakeProj, ".agents", "plugins", "skill-forge");
  const sfDataDir = join(scratch, "sf-data");
  const sfSession = spawnSync(process.execPath, [join(sfDir, "shims", "antigravity-hook.mjs"), "session-skill-rules"], {
    cwd: sfDir,
    input: JSON.stringify({
      conversationId: "conv-sf-ss",
      workspacePaths: [fakeProj],
      cwd: fakeProj,
      hookEventName: "SessionStart",
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: sfDir, PLUGIN_DATA: sfDataDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(sfSession.status, 0, sfSession.stderr);
  const sfSessionText = JSON.parse(sfSession.stdout).injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
  assert.match(sfSessionText, /\.agents\/skills/, "S1：SessionStart 注入落點應為 .agents/skills");
  assert.doesNotMatch(sfSessionText, /\.zcode\/skills/, "S1：SessionStart 不得指向 .zcode/skills");
  assert.doesNotMatch(sfSessionText, /上下文已被压缩/, "B2：一般啟動不應謊稱上下文已被壓縮");

  const richReply =
    "已完成 src/core/planner.mjs 與 src/adapters/codex.mjs 的整合配置，踩坑根因是 Windows 目錄連結不能用單檔 symlink，正确的是必須用目錄級 junction 並在測試驗證通過。";
  const sfTranscript = join(scratch, "transcript.jsonl");
  writeFileSync(
    sfTranscript,
    JSON.stringify({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", content: richReply }) + "\n",
  );
  const sfStop1 = spawnSync(process.execPath, [join(sfDir, "shims", "antigravity-hook.mjs"), "stop-skill-nudge"], {
    cwd: sfDir,
    input: JSON.stringify({
      conversationId: "conv-sf-1",
      workspacePaths: [fakeProj],
      cwd: fakeProj,
      hookEventName: "Stop",
      transcriptPath: sfTranscript,
      terminationReason: "NO_TOOL_CALL",
      continuationActive: false,
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: sfDir, PLUGIN_DATA: sfDataDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(sfStop1.status, 0, sfStop1.stderr);
  const sfOut1 = JSON.parse(sfStop1.stdout);
  assert.equal(sfOut1.decision, "continue", "B2：Stop 無 lastAssistantMessage 時應由 transcriptPath 回填並觸發 continue");
  assert.match(sfOut1.reason, /\.agents\/skills/, "S1：Stop 提示落點應為 .agents/skills");
  assert.doesNotMatch(sfOut1.reason, /\.zcode\/(?:skills|commands)/, "S1：Stop 提示不得殘留 .zcode/skills 或 .zcode/commands");

  const sfStop2 = spawnSync(process.execPath, [join(sfDir, "shims", "antigravity-hook.mjs"), "stop-skill-nudge"], {
    cwd: sfDir,
    input: JSON.stringify({
      conversationId: "conv-sf-2",
      workspacePaths: [fakeProj],
      cwd: fakeProj,
      hookEventName: "Stop",
      transcriptPath: sfTranscript,
      continuationActive: true,
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: sfDir, PLUGIN_DATA: sfDataDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(sfStop2.status, 0, sfStop2.stderr);
  assert.deepEqual(JSON.parse(sfStop2.stdout), {}, "continuationActive: true 必須放行避免震盪");

  // 5. 卸載 codex,opencode,gemini-cli：因 antigravity 仍持有引用，.agents/skills/* 必須保留
  const un3 = runCliInCopy(
    ["uninstall", "--harness", "codex,opencode,gemini-cli", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(un3.exitCode, 0);
  assert.equal(isLink(sharedCross), true, "antigravity 仍引用時不可刪除共享技能連結");
  assert.equal(isLink(sharedDoc), true);

  // 6. 卸載 antigravity：引用歸零後乾淨移除 .agents/skills/*，但不影響 .workbuddy/skills/*
  const unAgy = runCliInCopy(
    ["uninstall", "--harness", "antigravity", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(unAgy.exitCode, 0);
  assert.equal(isLink(sharedCross), false);
  assert.equal(isLink(sharedDoc), false);
  assert.equal(existsSync(join(wbCross, "SKILL.md")), true, "卸載 .agents 共享組件絕不可影響 workbuddy 實體副本");

  // 7. 卸載 workbuddy：乾淨移除 .workbuddy/skills/*
  const unWb = runCliInCopy(
    ["uninstall", "--harness", "workbuddy", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(unWb.exitCode, 0);
  assert.equal(existsSync(wbCross), false);
  assert.equal(existsSync(wbDoc), false);
});

test("M3/N8 ZCode 全鏈沙箱：三插件接管（plugins.dirs）、skills 共享 .agents/skills、subagents 保留 model/thoughtLevel、竄改修復、metadataBudget＋接管態對帳不碰 cache、owned-only 卸載", () => {
  const fakeRepo = makeTempRepoCopy();
  const scratch = tmp("inst-e2e-m3-zcode-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  const lockPath = join(fakeProj, ".agents", ".siltloop-lock.json");

  const zcodeCliDir = join(fakeHome, ".zcode", "cli");
  const zcodeCacheDir = join(zcodeCliDir, "plugins", "cache");
  mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
  mkdirSync(zcodeCacheDir, { recursive: true });
  mkdirSync(join(fakeProj, ".git"), { recursive: true });
  writeFileSync(join(zcodeCacheDir, "keep-cache.txt"), "cache-immutable\n");

  // 建立合法 ZCode config.json（正數 metadataBudget）；不建立任何 GUI marketplace 註冊表（驗證零依賴）
  const fakeAppDir = join(scratch, "zcode-app");
  mkdirSync(fakeAppDir, { recursive: true });
  writeFileSync(join(zcodeCliDir, "config.json"), JSON.stringify({ skills: { metadataBudget: 20000 } }, null, 2));
  // 預先放一個使用者自訂的專案 plugins.dirs 項目與其他欄位，驗證四道閘合併與卸載皆不動它
  const userCustomPluginDir = join(scratch, "my-custom-plugin");
  mkdirSync(join(fakeProj, ".zcode"), { recursive: true });
  writeFileSync(
    join(fakeProj, ".zcode", "config.json"),
    JSON.stringify({ plugins: { dirs: [userCustomPluginDir] }, customFlag: true }, null, 2),
  );

  // 1. 專案級同時安裝 antigravity + zcode：共享 .agents/skills/*，zcode 接管 3 插件 + 4 個 .zcode/agents/*.md
  const inst = runCliInCopy(
    ["install", "--harness", "antigravity,zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(inst.exitCode, 0, JSON.stringify(inst.payload));
  const sharedCross = join(fakeProj, ".agents", "skills", "cross-review");
  const sharedDoc = join(fakeProj, ".agents", "skills", "doc-protocol");
  LINKS.push(sharedCross, sharedDoc);
  assert.equal(isLink(sharedCross), true);
  assert.equal(isLink(sharedDoc), true);

  // 驗證三插件落盤與 .zcode/config.json plugins.dirs 登記（且保留原有 customFlag 與自訂插件路徑）
  const projCfgAfterInstall = JSON.parse(readFileSync(join(fakeProj, ".zcode", "config.json"), "utf-8"));
  assert.equal(projCfgAfterInstall.customFlag, true);
  assert.ok(projCfgAfterInstall.plugins.dirs.includes(userCustomPluginDir));
  for (const p of ["memory-loop", "project-guardrails", "skill-forge"]) {
    const pDir = join(fakeProj, ".zcode", "plugins", p);
    assert.equal(existsSync(join(pDir, ".zcode-plugin", "plugin.json")), true);
    assert.equal(existsSync(join(pDir, "hooks", "hooks.json")), true);
    assert.ok(projCfgAfterInstall.plugins.dirs.includes(pDir), `plugins.dirs 應包含 ${pDir}`);
  }
  assert.doesNotMatch(
    readFileSync(join(fakeProj, ".zcode", "plugins", "memory-loop", "commands", "memory-add.md"), "utf-8"),
    /installed_plugins\.json/,
  );

  const implPath = join(fakeProj, ".zcode", "agents", "implementer.md");
  const customAgentPath = join(fakeProj, ".zcode", "agents", "my-custom.md");
  assert.equal(existsSync(implPath), true);
  writeFileSync(customAgentPath, "---\nname: my-custom\ndescription: user agent\n---\ncustom\n");

  // 2. doctor 針對 zcode 全綠（D3 + D5 metadataBudget PASS + 接管態 3 插件全 PASS + subagents PASS）
  const docInit = runCliInCopy(
    ["doctor", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--app-dir", fakeAppDir, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docInit.exitCode, 0, JSON.stringify(docInit.payload));
  assert.equal(docInit.payload.hardFails, 0);
  assert.ok(docInit.payload.checks.some((c) => c.code === "D5" && c.subject === "zcode:metadataBudget" && c.severity === "PASS"));
  for (const p of ["memory-loop", "project-guardrails", "skill-forge"]) {
    assert.ok(
      docInit.payload.checks.some((c) => c.code === "D5" && c.subject === `zcode:plugin:${p}` && c.severity === "PASS"),
      `接管態插件 ${p} 應為 PASS`,
    );
  }

  // 2b. 手動從 plugins.dirs 移掉 memory-loop → diff 報 install-drifted、doctor FAIL、update 自動修復 plugins.dirs
  const projCfgStripped = structuredClone(projCfgAfterInstall);
  projCfgStripped.plugins.dirs = projCfgStripped.plugins.dirs.filter((d) => !d.endsWith("memory-loop"));
  writeFileSync(join(fakeProj, ".zcode", "config.json"), JSON.stringify(projCfgStripped, null, 2));
  const diffDirDrift = runCliInCopy(
    ["diff", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(diffDirDrift.payload.diffs.find((d) => d.id === "zcode:project:plugin:memory-loop").state, "install-drifted");
  const docDirDrift = runCliInCopy(
    ["doctor", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--app-dir", fakeAppDir, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docDirDrift.exitCode, 1);
  assert.ok(docDirDrift.payload.checks.some((c) => c.code === "D5" && c.subject === "zcode:plugin:memory-loop" && c.severity === "FAIL"));
  const updDirRepair = runCliInCopy(
    ["update", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(updDirRepair.exitCode, 0);
  assert.equal(updDirRepair.payload.results.find((r) => r.id === "zcode:project:plugin:memory-loop").status, "updated");
  assert.equal(
    runCliInCopy(["doctor", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--app-dir", fakeAppDir, "--lock", lockPath], fakeRepo)
      .exitCode,
    0,
  );

  // 3. 模擬 ZCode 設定頁在 implementer.md 加入本機 model / thoughtLevel → diff in-sync、update unchanged、doctor PASS 且列出保留設定
  const origImpl = readFileSync(implPath, "utf-8");
  writeFileSync(implPath, origImpl.replace("injectAgentsMd: true\n", 'injectAgentsMd: true\nmodel: "glm-4.7"\nthoughtLevel: high\n'));

  const diffLocal = runCliInCopy(
    ["diff", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(diffLocal.exitCode, 0);
  assert.equal(diffLocal.payload.diffs.find((d) => d.id === "zcode:project:subagent:implementer").state, "in-sync");

  const updLocal = runCliInCopy(
    ["update", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(updLocal.exitCode, 0);
  assert.equal(updLocal.payload.results.find((r) => r.id === "zcode:project:subagent:implementer").status, "unchanged");

  const docLocal = runCliInCopy(
    ["doctor", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docLocal.exitCode, 0, JSON.stringify(docLocal.payload));
  assert.ok(
    docLocal.payload.checks.some(
      (c) => c.code === "D5" && c.subject === "zcode:project:subagent:implementer" && c.severity === "PASS" && c.message.includes("glm-4.7"),
    ),
  );

  // 4. 竄改 implementer.md 正文（仍帶 model/thoughtLevel）→ doctor D3/D5 FAIL → plain update 修復正文並續留 model/thoughtLevel
  writeFileSync(implPath, readFileSync(implPath, "utf-8") + "\n# TAMPERED\n");
  const docTampered = runCliInCopy(
    ["doctor", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--app-dir", fakeAppDir, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docTampered.exitCode, 1);
  assert.ok(docTampered.payload.checks.some((c) => c.code === "D3" && c.subject === "zcode:project:subagent:implementer" && c.severity === "FAIL"));
  assert.ok(docTampered.payload.checks.some((c) => c.code === "D5" && c.subject === "zcode:project:subagent:implementer" && c.severity === "FAIL"));

  const updRepair = runCliInCopy(
    ["update", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(updRepair.exitCode, 0);
  const repairedImpl = readFileSync(implPath, "utf-8");
  assert.doesNotMatch(repairedImpl, /# TAMPERED/);
  assert.match(repairedImpl, /model: "glm-4\.7"/, "修復時必須保留本機 model 設定");
  assert.match(repairedImpl, /thoughtLevel: high/, "修復時必須保留本機 thoughtLevel 設定");
  assert.equal(
    runCliInCopy(["doctor", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath], fakeRepo)
      .exitCode,
    0,
  );

  // 5. 原生 .zcode/skills/cross-review 存在時 → doctor D7 輸出 native_first 遮蔽 WARN
  mkdirSync(join(fakeProj, ".zcode", "skills", "cross-review"), { recursive: true });
  writeFileSync(join(fakeProj, ".zcode", "skills", "cross-review", "SKILL.md"), "---\nname: cross-review\ndescription: native\n---\n");
  const docShadow = runCliInCopy(
    ["doctor", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docShadow.exitCode, 0);
  assert.ok(docShadow.payload.checks.some((c) => c.code === "D7" && c.severity === "WARN" && c.message.includes("遮蔽")));

  // 6. 卸載 zcode：共享 .agents/skills/* 因 antigravity 引用而保留；3 插件與 4 個 subagent 移除；plugins.dirs 僅移走 siltloop 項目並保留自訂項；plugins/cache 完好
  const unZc = runCliInCopy(
    ["uninstall", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(unZc.exitCode, 0);
  assert.equal(isLink(sharedCross), true, "antigravity 仍持有引用，不可刪除共享技能連結");
  assert.equal(isLink(sharedDoc), true);
  assert.equal(existsSync(implPath), false);
  assert.equal(existsSync(customAgentPath), true, "owned-only 卸載不可刪除使用者自訂代理");
  for (const p of ["memory-loop", "project-guardrails", "skill-forge"]) {
    assert.equal(existsSync(join(fakeProj, ".zcode", "plugins", p)), false, `卸載後應移除 ${p}`);
  }
  const projCfgAfterUninstall = JSON.parse(readFileSync(join(fakeProj, ".zcode", "config.json"), "utf-8"));
  assert.equal(projCfgAfterUninstall.customFlag, true, "卸載不得改動其他 config 鍵");
  assert.deepEqual(projCfgAfterUninstall.plugins.dirs, [userCustomPluginDir], "卸載只移除 siltloop 登記的 plugins.dirs 項目");
  assert.equal(readFileSync(join(zcodeCacheDir, "keep-cache.txt"), "utf-8"), "cache-immutable\n", "全程絕不可動 plugins/cache/");
});

test("M3 審查修復（S1/S2/S4/S5）：無鎖檔壞預算 exit 1、異家鎖檔仍跑 D5、junction 真實路徑、--config-root 同根", () => {
  const fakeRepo = makeTempRepoCopy();
  const scratch = tmp("inst-e2e-m3-fixes-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  const realZcode = join(scratch, "real-zcode");
  const lockPath = join(fakeProj, ".agents", ".siltloop-lock.json");

  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
  mkdirSync(join(fakeProj, ".git"), { recursive: true });
  mkdirSync(join(realZcode, "cli", "plugins"), { recursive: true });

  // S4：~/.zcode 為 junction 指向 realZcode
  const linkZcode = join(fakeHome, ".zcode");
  createDirLink(realZcode, linkZcode);
  LINKS.push(linkZcode);

  // S1：無鎖檔＋字串 metadataBudget → doctor --harness zcode 必回 exit 1 且 D0 標示 junction 真實路徑
  writeFileSync(join(realZcode, "cli", "config.json"), JSON.stringify({ skills: { metadataBudget: "20000" } }));
  const docNoLock = runCliInCopy(
    ["doctor", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docNoLock.exitCode, 1, "S1：無鎖檔時壞 metadataBudget 必回 exit 1");
  assert.ok(docNoLock.payload.hardFails >= 1);
  assert.ok(docNoLock.payload.checks.some((c) => c.code === "D5" && c.subject === "zcode:metadataBudget" && c.severity === "FAIL"));
  assert.equal(docNoLock.payload.paths.harnesses.zcode.isLink, true);
  assert.ok(docNoLock.payload.paths.harnesses.zcode.resolvedConfigRoot);
  assert.equal(docNoLock.payload.paths.harnesses.zcode.installState, "installed");
  assert.ok(docNoLock.payload.checks.some((c) => c.code === "D0" && c.subject === "zcode" && c.message.includes("[link →")));

  // S1：鎖檔僅含 antigravity 條目時，doctor --harness zcode 仍必執行 D5 宿主核查
  const instAgy = runCliInCopy(
    ["install", "--harness", "antigravity", "--scope", "project", "--only", "cross-review", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(instAgy.exitCode, 0);
  LINKS.push(join(fakeProj, ".agents", "skills", "cross-review"));
  const docOtherLock = runCliInCopy(
    ["doctor", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docOtherLock.exitCode, 1, "S1：鎖檔只有 antigravity 條目時，zcode 壞預算仍必回 exit 1");
  assert.ok(docOtherLock.payload.checks.some((c) => c.code === "D5" && c.subject === "zcode:metadataBudget" && c.severity === "FAIL"));

  // S5：--config-root 指向另一份 zcode 根目錄時，市場對帳與預算估算皆讀同一份 cliDir
  const altZcode = join(scratch, "alt-zcode");
  const altCli = join(altZcode, "cli");
  const altApp = join(scratch, "alt-app");
  const altPlug = join(scratch, "alt-plug");
  mkdirSync(join(altCli, "plugins"), { recursive: true });
  mkdirSync(altApp, { recursive: true });
  mkdirSync(join(altPlug, "skills", "alt-skill"), { recursive: true });
  writeFileSync(
    join(altPlug, "skills", "alt-skill", "SKILL.md"),
    `---\nname: alt-skill\ndescription: ${"X".repeat(220)}\n---\nbody\n`,
  );
  writeFileSync(join(altCli, "config.json"), JSON.stringify({ skills: { metadataBudget: 20000 } }));
  writeFileSync(
    join(altCli, "plugins", "installed_plugins.json"),
    JSON.stringify({ plugins: [{ id: "alt-plug@local", name: "alt-plug", version: "1.0.0", installPath: altPlug }] }),
  );
  const docAlt = runCliInCopy(
    ["doctor", "--harness", "zcode", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--config-root", altZcode, "--app-dir", altApp, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docAlt.exitCode, 0, JSON.stringify(docAlt.payload));
  const altBudget = docAlt.payload.checks.find((c) => c.code === "D5" && c.subject === "zcode:metadataBudget");
  assert.equal(altBudget.severity, "PASS");
  assert.match(altBudget.message, /可確定 1 條/, "應計入 alt-zcode 註冊表的 alt-skill（與 --config-root 同根）");
});

test("M4 MiniMax 全鏈沙箱：全組件安裝、共享 .agents/skills、shim 實跑（guardrails / memory-loop / skill-forge）、D7 遮蔽警告與 owned-only 卸載", () => {
  const fakeRepo = makeTempRepoCopy();
  const scratch = tmp("inst-e2e-m4-minimax-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  const lockPath = join(fakeProj, ".agents", ".siltloop-lock.json");

  mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
  mkdirSync(join(fakeHome, ".minimax", "plugins"), { recursive: true });
  mkdirSync(join(fakeProj, ".git"), { recursive: true });
  mkdirSync(join(fakeProj, ".agents", "memory"), { recursive: true });
  writeFileSync(join(fakeProj, ".agents", "memory", "MEMORY.md"), "# Memory\n- Use pnpm in this repo.\n");
  writeFileSync(
    join(fakeProj, ".agents", "guardrails.json"),
    JSON.stringify({
      version: 1,
      context: ["本專案禁止 npm install"],
      rules: [
        { tool: "Bash", pattern: "^\\s*npm\\s+install\\b", action: "deny", reason: "請改用 pnpm" },
        { tool: "Bash|Write", pattern: "\\.env$", action: "deny", reason: "禁止寫入 .env" },
        { tool: "bash", pattern: "^\\s*rm\\s+-rf\\b", action: "deny", reason: "禁止危險刪除" },
      ],
    }),
  );

  // 使用者自訂外掛（驗證 owned-only 卸載不誤刪）
  const customPlug = join(fakeProj, ".minimax", "plugins", "my-custom-plugin");
  mkdirSync(customPlug, { recursive: true });
  writeFileSync(join(customPlug, "keep.txt"), "user-owned\n");

  // 1. 同時安裝 antigravity + minimax（--scope project）
  const inst = runCliInCopy(
    ["install", "--harness", "antigravity,minimax", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(inst.exitCode, 0, JSON.stringify(inst.payload));

  const sharedCross = join(fakeProj, ".agents", "skills", "cross-review");
  const sharedDoc = join(fakeProj, ".agents", "skills", "doc-protocol");
  LINKS.push(sharedCross, sharedDoc);
  assert.equal(isLink(sharedCross), true);
  assert.equal(isLink(sharedDoc), true);

  // 3 個插件＋4 個子代理皆落於 .minimax/plugins/
  for (const dirName of [
    "memory-loop",
    "project-guardrails",
    "skill-forge",
    "siltloop-agent-implementer",
    "siltloop-agent-researcher",
    "siltloop-agent-spec-reviewer",
    "siltloop-agent-standards-reviewer",
  ]) {
    assert.equal(existsSync(join(fakeProj, ".minimax", "plugins", dirName, ".minimax-plugin", "plugin.json")), true, `缺少 ${dirName}`);
  }

  // 2. doctor --harness minimax 全綠
  const docOk = runCliInCopy(
    ["doctor", "--harness", "minimax", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docOk.exitCode, 0, JSON.stringify(docOk.payload));
  assert.equal(docOk.payload.hardFails, 0);
  assert.ok(docOk.payload.checks.some((c) => c.code === "D5" && c.subject === "minimax:project:plugin:memory-loop" && c.severity === "PASS"));
  assert.ok(docOk.payload.checks.some((c) => c.code === "D5" && c.subject === "minimax:project:subagent:implementer" && c.severity === "PASS"));

  // 3. 實跑已安裝的 memory-loop shim（SessionStart）
  const mlDir = join(fakeProj, ".minimax", "plugins", "memory-loop");
  const mlRun = spawnSync(process.execPath, [join(mlDir, "shims", "minimax-hook.mjs"), "recall-memory"], {
    cwd: fakeProj,
    input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "mm-1", cwd: fakeProj }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: mlDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(mlRun.status, 0, mlRun.stderr);
  const mlOut = JSON.parse(mlRun.stdout);
  assert.equal(mlOut.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(mlOut.hookSpecificOutput.additionalContext, /Use pnpm in this repo/);

  // 4. 實跑已安裝的 project-guardrails shim（PreToolUse：小寫 bash / write 被標準 Bash / Bash|Write 規則攔截，且原生小寫 bash 規則也生效）
  const pgDir = join(fakeProj, ".minimax", "plugins", "project-guardrails");
  const pgBash = spawnSync(process.execPath, [join(pgDir, "shims", "minimax-hook.mjs"), "pretooluse-guard"], {
    cwd: fakeProj,
    input: JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: "mm-pg",
      cwd: fakeProj,
      tool_name: "bash",
      tool_input: { command: "npm install lodash" },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: pgDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(pgBash.status, 0, pgBash.stderr);
  const pgBashOut = JSON.parse(pgBash.stdout);
  assert.equal(pgBashOut.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(pgBashOut.hookSpecificOutput.permissionDecision, "deny");
  assert.match(pgBashOut.hookSpecificOutput.permissionDecisionReason, /請改用 pnpm/);

  const pgWrite = spawnSync(process.execPath, [join(pgDir, "shims", "minimax-hook.mjs"), "pretooluse-guard"], {
    cwd: fakeProj,
    input: JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: "mm-pg",
      cwd: fakeProj,
      tool_name: "write",
      tool_input: { path: join(fakeProj, ".env"), content: "KEY=1" },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: pgDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(pgWrite.status, 0, pgWrite.stderr);
  assert.equal(JSON.parse(pgWrite.stdout).hookSpecificOutput.permissionDecision, "deny");

  const pgNative = spawnSync(process.execPath, [join(pgDir, "shims", "minimax-hook.mjs"), "pretooluse-guard"], {
    cwd: fakeProj,
    input: JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: "mm-pg",
      cwd: fakeProj,
      tool_name: "bash",
      tool_input: { command: "rm -rf /tmp/demo" },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: pgDir, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(pgNative.status, 0, pgNative.stderr);
  assert.equal(JSON.parse(pgNative.stdout).hookSpecificOutput.permissionDecision, "deny");

  // 5. 實跑已安裝的 skill-forge shim（SessionStart 與 Stop 指向 .agents/skills；stop_hook_active=true 靜默放行）
  const sfDir = join(fakeProj, ".minimax", "plugins", "skill-forge");
  const sfData = join(scratch, "sf-data");
  const sfSs = spawnSync(process.execPath, [join(sfDir, "shims", "minimax-hook.mjs"), "session-skill-rules"], {
    cwd: fakeProj,
    input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "mm-sf", cwd: fakeProj, source: "compact" }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: sfDir, PLUGIN_DATA: sfData, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(sfSs.status, 0, sfSs.stderr);
  const sfSsOut = JSON.parse(sfSs.stdout);
  assert.equal(sfSsOut.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(sfSsOut.hookSpecificOutput.additionalContext, /\.agents\/skills/);
  assert.doesNotMatch(sfSsOut.hookSpecificOutput.additionalContext, /\.zcode\/skills/);

  const richReply =
    "已完成 src/adapters/minimax.mjs 與 src/shims/minimax-hook.mjs 實作，踩坑根因是 MiniMax 原生工具名必須為小寫，正确的是透過 shim 正規化並在測試驗證通過。";
  const sfStop1 = spawnSync(process.execPath, [join(sfDir, "shims", "minimax-hook.mjs"), "stop-skill-nudge"], {
    cwd: fakeProj,
    input: JSON.stringify({
      hook_event_name: "Stop",
      session_id: "mm-sf-1",
      cwd: fakeProj,
      stop_hook_active: false,
      last_assistant_message: richReply,
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: sfDir, PLUGIN_DATA: sfData, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(sfStop1.status, 0, sfStop1.stderr);
  const sfStopOut1 = JSON.parse(sfStop1.stdout);
  assert.equal(sfStopOut1.decision, "block");
  assert.match(sfStopOut1.reason, /\.agents\/skills/);
  assert.doesNotMatch(sfStopOut1.reason, /\.zcode\/(?:skills|commands)/);

  const sfStop2 = spawnSync(process.execPath, [join(sfDir, "shims", "minimax-hook.mjs"), "stop-skill-nudge"], {
    cwd: fakeProj,
    input: JSON.stringify({
      hook_event_name: "Stop",
      session_id: "mm-sf-2",
      cwd: fakeProj,
      stop_hook_active: true,
      last_assistant_message: richReply,
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_ROOT: sfDir, PLUGIN_DATA: sfData, PLUGIN_TELEMETRY: "off" },
  });
  assert.equal(sfStop2.status, 0, sfStop2.stderr);
  assert.equal(sfStop2.stdout.trim(), "", "stop_hook_active=true 必須靜默放行");

  // 6. 原生 .minimax/skills/cross-review 存在時 → doctor D7 輸出 native_first 遮蔽 WARN
  mkdirSync(join(fakeProj, ".minimax", "skills", "cross-review"), { recursive: true });
  writeFileSync(join(fakeProj, ".minimax", "skills", "cross-review", "SKILL.md"), "---\nname: cross-review\ndescription: native\n---\n");
  const docShadow = runCliInCopy(
    ["doctor", "--harness", "minimax", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(docShadow.exitCode, 0);
  assert.ok(docShadow.payload.checks.some((c) => c.code === "D7" && c.severity === "WARN" && c.message.includes("遮蔽")));

  // 7. 卸載 minimax：共享 .agents/skills/* 因 antigravity 引用保留；.minimax/plugins 內 7 個受管插件清除；自訂插件完好
  const unMm = runCliInCopy(
    ["uninstall", "--harness", "minimax", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(unMm.exitCode, 0);
  assert.equal(isLink(sharedCross), true, "antigravity 仍持有引用，不可刪除共享技能連結");
  assert.equal(isLink(sharedDoc), true);
  assert.equal(existsSync(join(fakeProj, ".minimax", "plugins", "memory-loop")), false);
  assert.equal(existsSync(join(fakeProj, ".minimax", "plugins", "siltloop-agent-implementer")), false);
  assert.equal(readFileSync(join(customPlug, "keep.txt"), "utf-8"), "user-owned\n", "owned-only 卸載絕不可動使用者自訂插件");
});

test("M5 Pi + DeepSeek 專案級共同安裝（共享標準技能＋共享降級 subagent 技能零衝突、實跑 Pi ExtensionAPI 橋與 DeepSeek Cordis 插件、doctor 檢查與引用計數卸載）", async () => {
  const fakeRepo = makeTempRepoCopy();
  const scratch = tmp("inst-e2e-m5-");
  const fakeHome = join(scratch, "home");
  const fakeProj = join(scratch, "proj");
  const lockPath = join(fakeProj, ".agents", ".siltloop-lock.json");
  mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
  mkdirSync(join(fakeHome, ".dsh"), { recursive: true });
  mkdirSync(join(fakeProj, ".git"), { recursive: true });
  mkdirSync(join(fakeProj, ".agents"), { recursive: true });
  writeFileSync(
    join(fakeProj, ".agents", "guardrails.json"),
    JSON.stringify({
      version: 1,
      context: ["M5_GUARDRAIL_CONTEXT"],
      rules: [
        { tool: "Bash", pattern: "^\\s*npm\\s+install\\b", action: "deny", reason: "請改用 pnpm" },
        { tool: "Write", pattern: "\\.env$", action: "ask", reason: "寫入 .env 需確認" },
      ],
    }),
  );

  // 1. 同時安裝 pi 與 deepseek（--scope project）→ 零 ConflictError，共享標準技能與 4 個降級子代理技能
  const inst = runCliInCopy(
    ["install", "--harness", "pi,deepseek", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(inst.exitCode, 0, JSON.stringify(inst.payload));

  const sharedCross = join(fakeProj, ".agents", "skills", "cross-review");
  const sharedDoc = join(fakeProj, ".agents", "skills", "doc-protocol");
  const sharedImplSub = join(fakeProj, ".agents", "skills", "siltloop-subagent-implementer");
  const sharedCmdSkills = ["memory-add", "memory-loop", "guardrails", "skill-forge", "skill-audit"].map((n) =>
    join(fakeProj, ".agents", "skills", n),
  );
  LINKS.push(sharedCross, sharedDoc);

  assert.equal(isLink(sharedCross), true);
  assert.equal(isLink(sharedDoc), true);
  assert.equal(isLink(sharedImplSub), false);
  assert.equal(existsSync(join(sharedImplSub, "SKILL.md")), true);
  for (const cmdDir of sharedCmdSkills) {
    assert.equal(isLink(cmdDir), false, `S1：降級命令技能 ${cmdDir} 應為實體 copy`);
    assert.equal(existsSync(join(cmdDir, "SKILL.md")), true, `S1：降級命令技能 ${cmdDir}/SKILL.md 應落點 .agents/skills`);
  }

  // 2. doctor 檢查：0 hardFails；Pi 輸出 requiresProjectTrust WARN 與 .pi/extensions Trust WARN；D7 全部 PASS
  const doc = runCliInCopy(
    ["doctor", "--harness", "pi,deepseek", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(doc.exitCode, 0, JSON.stringify(doc.payload));
  assert.equal(doc.payload.hardFails, 0);
  assert.ok(doc.payload.checks.some((c) => c.code === "D7" && c.severity === "WARN" && c.message.includes("requiresProjectTrust")));
  assert.ok(doc.payload.checks.some((c) => c.code === "D5" && c.severity === "PASS" && c.subject.startsWith("pi:")));
  assert.ok(doc.payload.checks.some((c) => c.code === "D5" && c.severity === "PASS" && c.subject.startsWith("deepseek:")));

  // 3. 動態 import 已安裝的 Pi project-guardrails ExtensionAPI 橋並實跑真實 pretooluse-guard.mjs
  const piPgEntry = new URL(`file:///${join(fakeProj, ".pi", "extensions", "project-guardrails", "index.js").replace(/\\/g, "/")}`).href;
  const { default: piPgFactory } = await import(piPgEntry);
  const piHandlers = new Map();
  piPgFactory({
    on: (ev, fn) => {
      piHandlers.set(ev, fn);
      return () => {};
    },
    registerCommand: () => {},
  });
  piHandlers.get("session_start")({ reason: "startup" }, { cwd: fakeProj });
  const piStart = piHandlers.get("before_agent_start")({ prompt: "hello" }, { cwd: fakeProj });
  assert.match(piStart.message.content, /M5_GUARDRAIL_CONTEXT/);
  const piDeny = piHandlers.get("tool_call")({ toolName: "bash", input: { command: "npm install lodash" } }, { cwd: fakeProj });
  assert.equal(piDeny.block, true);
  assert.match(piDeny.reason, /請改用 pnpm/);

  // 4. 動態 import 已安裝的 DeepSeek project-guardrails Cordis 插件並實跑真實 pretooluse-guard.mjs
  const dshPgEntry = new URL(`file:///${join(fakeProj, ".dsh", "plugins", "project-guardrails", "index.mjs").replace(/\\/g, "/")}`).href;
  const dshPgMod = await import(dshPgEntry);
  assert.equal(dshPgMod.name, "siltloop-project-guardrails");
  const dshHandlers = new Map();
  dshPgMod.apply({ on: (ev, fn) => dshHandlers.set(ev, fn) }, { cwd: fakeProj });

  const dshDeny = await dshHandlers.get("tools/pre-execute")(
    { name: "bash", arguments: { command: "npm install lodash" }, cwd: fakeProj },
    async () => ({ kind: "allow" }),
  );
  assert.equal(dshDeny.kind, "deny");
  assert.match(dshDeny.reason, /請改用 pnpm/);

  const dshAsk = await dshHandlers.get("tools/pre-execute")(
    { name: "write_file", arguments: { path: join(fakeProj, ".env") }, cwd: fakeProj },
    async () => ({ kind: "allow" }),
  );
  assert.equal(dshAsk.kind, "ask");
  assert.match(dshAsk.reason, /需確認/);

  // 5. 卸載 pi → 共享標準技能、降級命令技能與降級 subagent 技能因 deepseek 仍持有引用而保留；再卸載 deepseek → 乾淨清除
  const unPi = runCliInCopy(
    ["uninstall", "--harness", "pi", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(unPi.exitCode, 0);
  assert.equal(existsSync(join(fakeProj, ".pi", "extensions", "project-guardrails")), false);
  assert.equal(isLink(sharedCross), true, "deepseek 仍引用 cross-review，不可刪除");
  assert.equal(existsSync(join(sharedImplSub, "SKILL.md")), true, "deepseek 仍引用降級子代理技能，不可刪除");
  for (const cmdDir of sharedCmdSkills) {
    assert.equal(existsSync(join(cmdDir, "SKILL.md")), true, "deepseek 仍引用降級命令技能，不可刪除");
  }

  const unDsh = runCliInCopy(
    ["uninstall", "--harness", "deepseek", "--scope", "project", "--root", fakeProj, "--home", fakeHome, "--lock", lockPath],
    fakeRepo,
  );
  assert.equal(unDsh.exitCode, 0);
  assert.equal(existsSync(join(fakeProj, ".dsh", "plugins", "project-guardrails")), false);
  assert.equal(isLink(sharedCross), false);
  assert.equal(existsSync(sharedImplSub), false);
  for (const cmdDir of sharedCmdSkills) {
    assert.equal(existsSync(cmdDir), false, "引用歸零後降級命令技能必須乾淨移除");
  }
});
