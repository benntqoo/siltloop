// src/adapters/zcode.mjs — ZCode Adapter（N8 接管三插件安裝 via plugins.dirs、skills/subagents 同步、metadataBudget 檢查、接管態 doctor 對帳、不碰 GUI marketplace cache）。
// 依據 docs/spec/adapter-skills-spec.md §2 & §3.2、docs/research/subagent-hook-support.md §1/§2/§4.3。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { collectSkills, DEFAULT_BUDGET } from "../../plugins/skill-forge/scripts/skill-budget.mjs";
import { compareAgentDefinition, mergeLocalAgentSettings, portableAgent } from "../core/agent-def.mjs";
import { inspectConfigRoot, isLink } from "../core/fs-ops.mjs";
import { hashDirectory, hashFileMap, walkRelativeFiles } from "../core/hash.mjs";
import { planSkillAction, resolveSkillTargetDir } from "../core/planner.mjs";
import { STANDARD_SKILLS } from "./skills-adapter.mjs";

const SUBAGENT_NAMES = ["implementer", "researcher", "spec-reviewer", "standards-reviewer"];
const MANAGED_PLUGINS = ["memory-loop", "project-guardrails", "skill-forge"];
const MARKETPLACE_PLUGINS = MANAGED_PLUGINS;
const BUDGET_WARN_RATIO = 0.85;

const ZCODE_ML_LOCATOR_RE =
  /ML=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)\/hooks\/lib\/project\.mjs/g;
const ZCODE_SF_LOCATOR_RE =
  /SF=\$\(node -e "[^"]*installed_plugins\.json[^"]*"\)/g;

const samePath = (a, b) =>
  process.platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

function isPathInside(childPath, parentPath) {
  const c = process.platform === "win32" ? resolve(childPath).toLowerCase() : resolve(childPath);
  const p = process.platform === "win32" ? resolve(parentPath).toLowerCase() : resolve(parentPath);
  const rel = relative(p, c);
  if (!rel) return true;
  return !rel.startsWith("..") && !isAbsolute(rel);
}

function shellSingleQuote(str) {
  return `'${String(str).replace(/'/g, "'\\''")}'`;
}

function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return { exists: false, data: null, error: null };
  try {
    const data = JSON.parse(readFileSync(filePath, "utf-8"));
    return { exists: true, data, error: null };
  } catch (err) {
    return { exists: true, data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

function expandHome(rawPath, homeDir) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  const trimmed = rawPath.trim();
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return join(homeDir, ...trimmed.slice(2).split(/[\\/]/));
  }
  return resolve(trimmed);
}

/**
 * 檢查 ZCode 用戶級 config.json 的 skills.metadataBudget 合法性與 skill 清單估算用量。
 * 嚴格唯讀，不修改 config.json 或插件 cache。
 */
export function checkZcodeMetadataBudget({
  configJsonPath,
  homeDir = homedir(),
  projectRoot = process.cwd(),
  cliDir = null,
  appDir = undefined,
  env = process.env,
}) {
  const checks = [];
  let effectiveBudget = DEFAULT_BUDGET;
  let configObj = null;

  const loadedCfg = readJsonSafe(configJsonPath);
  if (loadedCfg.exists) {
    if (loadedCfg.error) {
      checks.push({
        severity: "FAIL",
        subject: configJsonPath,
        message: `ZCode config.json 解析失敗：${loadedCfg.error}`,
      });
      return { checks, config: null };
    }
    if (!loadedCfg.data || typeof loadedCfg.data !== "object" || Array.isArray(loadedCfg.data)) {
      checks.push({
        severity: "FAIL",
        subject: configJsonPath,
        message: "ZCode config.json 頂層必須是 JSON 物件",
      });
      return { checks, config: null };
    }
    configObj = loadedCfg.data;
    checks.push({
      severity: "PASS",
      subject: configJsonPath,
      message: "ZCode config.json JSON 合法",
    });

    const rawBudget = configObj?.skills?.metadataBudget;
    if (rawBudget !== undefined) {
      if (typeof rawBudget !== "number" || !Number.isFinite(rawBudget) || rawBudget <= 0) {
        checks.push({
          severity: "FAIL",
          subject: "zcode:metadataBudget",
          message: `skills.metadataBudget 必須為正數（不可為字串或非正數；寫成字串會使 ZCode 用戶級設定校驗失敗、hooks 與 MCP 回落預設值），目前值：${JSON.stringify(rawBudget)}`,
        });
        return { checks, config: configObj };
      }
      effectiveBudget = rawBudget;
    }
  }

  const effectiveCliDir = cliDir ?? dirname(configJsonPath);
  const effectiveAppDir =
    appDir !== undefined && appDir !== null ? appDir : env?.ZCODE_WINDOWS_APP_INSTALL_DIR || "";
  const appDirFound = Boolean(effectiveAppDir && existsSync(effectiveAppDir));

  const usage = collectSkills({
    home: homeDir,
    root: projectRoot ?? process.cwd(),
    appDir: effectiveAppDir,
    cliDir: effectiveCliDir,
  });
  const total = usage.total;
  const ratio = effectiveBudget > 0 ? total / effectiveBudget : 0;
  const pct = Math.round(ratio * 100);

  let selfCheckNote = "";
  if (usage.hostSkillRoots != null) {
    const diff = usage.scriptSkillRoots - usage.hostSkillRoots;
    const diffDesc =
      diff > 0
        ? `（多計 ${diff} 個未啟用根）`
        : diff < 0
          ? `（少計 ${-diff} 個根）`
          : "（一致）";
    selfCheckNote = `；自檢：宿主記錄 ${usage.hostSkillRoots} 個帶 skill 外掛根，腳本計 ${usage.scriptSkillRoots} 個${diffDesc}`;
  }
  const missingAppNote = appDirFound
    ? ""
    : "；未找到 ZCode 應用安裝目錄，內建技能未計入（請設 ZCODE_WINDOWS_APP_INSTALL_DIR 或傳 --app-dir）";

  if (total > effectiveBudget) {
    checks.push({
      severity: "WARN",
      subject: "zcode:metadataBudget",
      message: `skill 清單估算用量 ${total} / ${effectiveBudget} 字符（${pct}%；可確定 ${usage.certain.count} 條＋內建 ${usage.builtin.count} 條）已超出 skills.metadataBudget 上限，整份清單將降級為僅含名稱；請停用閒置技能或於 ${configJsonPath} 調高正數 skills.metadataBudget${missingAppNote}${selfCheckNote}`,
    });
  } else if (ratio >= BUDGET_WARN_RATIO) {
    checks.push({
      severity: "WARN",
      subject: "zcode:metadataBudget",
      message: `skill 清單估算用量 ${total} / ${effectiveBudget} 字符（${pct}%；可確定 ${usage.certain.count} 條＋內建 ${usage.builtin.count} 條）已達 85% 警戒線，接近 skills.metadataBudget 上限${missingAppNote}${selfCheckNote}`,
    });
  } else if (!appDirFound) {
    checks.push({
      severity: "WARN",
      subject: "zcode:metadataBudget",
      message: `skills.metadataBudget 僅計可確定技能（估算 ${total} / ${effectiveBudget} 字符，${pct}%；共 ${usage.certain.count} 條可確定技能）${missingAppNote}${selfCheckNote}`,
    });
  } else {
    checks.push({
      severity: "PASS",
      subject: "zcode:metadataBudget",
      message: `skills.metadataBudget 用量健康（估算 ${total} / ${effectiveBudget} 字符，${pct}%；可確定 ${usage.certain.count} 條＋內建 ${usage.builtin.count} 條）${selfCheckNote}`,
    });
  }

  return { checks, config: configObj };
}

/** 唯讀逐位元組比對安裝快取與倉內來源目錄（不寫入任何檔案）。 */
function comparePluginTreesByteByByte(repoPluginDir, installDir) {
  const repoFiles = new Set(walkRelativeFiles(repoPluginDir));
  const instFiles = new Set(walkRelativeFiles(installDir));
  let same = 0;
  let diffContent = 0;
  let diffEol = 0;
  let missing = 0;
  let extra = 0;

  for (const rel of repoFiles) {
    if (!instFiles.has(rel)) {
      missing += 1;
      continue;
    }
    const repoBuf = readFileSync(join(repoPluginDir, ...rel.split("/")));
    const instBuf = readFileSync(join(installDir, ...rel.split("/")));
    if (repoBuf.equals(instBuf)) {
      same += 1;
    } else {
      const repoLf = repoBuf.toString("utf-8").replace(/\r\n/g, "\n");
      const instLf = instBuf.toString("utf-8").replace(/\r\n/g, "\n");
      if (repoLf === instLf) diffEol += 1;
      else diffContent += 1;
    }
  }
  for (const rel of instFiles) {
    if (!repoFiles.has(rel)) extra += 1;
  }
  const totalDiff = diffContent + diffEol + missing + extra;
  return { same, diffContent, diffEol, missing, extra, totalDiff };
}

/**
 * @deprecated 已由 N8 接管態對帳 reconcileZcodePlugins 取代；僅為既有外部呼叫相容保留。
 * 唯讀對帳 ZCode GUI marketplace 插件狀態（installed_plugins.json 與 config.json 的 enabledPlugins，並與倉內來源逐位元組比對）。
 * 嚴守「不碰 cache」原則：僅讀取註冊表與快取檔案，絕不寫入或修改 plugins/cache/。
 */
export function reconcileZcodeMarketplace({ cliDir, config = null, repoRoot = null }) {
  const checks = [];
  const regPath = join(cliDir, "plugins", "installed_plugins.json");
  const loadedReg = readJsonSafe(regPath);

  if (!loadedReg.exists) {
    checks.push({
      severity: "WARN",
      subject: "zcode:marketplace",
      message: `未找到 ZCode GUI marketplace 註冊表（${regPath}）；${MARKETPLACE_PLUGINS.join(" / ")} 請透過 ZCode GUI 市場安裝（siltloop 不碰插件 cache）`,
    });
    return checks;
  }

  if (loadedReg.error || !loadedReg.data || !Array.isArray(loadedReg.data.plugins)) {
    checks.push({
      severity: "FAIL",
      subject: regPath,
      message: `ZCode installed_plugins.json 解析失敗或缺少 plugins 陣列${loadedReg.error ? `：${loadedReg.error}` : ""}`,
    });
    return checks;
  }

  const enabledPlugins = config?.plugins?.enabledPlugins ?? {};
  const rows = loadedReg.data.plugins;

  for (const pluginName of MARKETPLACE_PLUGINS) {
    const subject = `zcode:marketplace:${pluginName}`;
    let repoVersion = null;
    const repoPluginDir = repoRoot ? join(repoRoot, "plugins", pluginName) : null;
    if (repoPluginDir) {
      const repoManifest = readJsonSafe(join(repoPluginDir, ".zcode-plugin", "plugin.json"));
      if (repoManifest.exists && repoManifest.data?.version) {
        repoVersion = String(repoManifest.data.version);
      }
    }

    const row = rows.find((r) => r && r.name === pluginName);
    if (!row) {
      checks.push({
        severity: "WARN",
        subject,
        message: `未在 ZCode GUI marketplace 註冊表找到 ${pluginName}（請在 ZCode GUI 市場安裝，siltloop 不碰 cache）`,
      });
      continue;
    }

    if (row.id && enabledPlugins[row.id] === false) {
      checks.push({
        severity: "WARN",
        subject,
        message: `GUI marketplace 插件 ${pluginName}（${row.id}）已安裝但在 config.json 中停用`,
      });
      continue;
    }

    if (!row.installPath || !existsSync(row.installPath)) {
      checks.push({
        severity: "WARN",
        subject,
        message: `GUI marketplace 插件 ${pluginName} 登記路徑不存在（${row.installPath ?? "未填"}），請於 ZCode GUI 重新安裝（siltloop 不碰 cache）`,
      });
      continue;
    }

    let installedVer = row.version ? String(row.version) : null;
    if (!installedVer) {
      const instManifest = readJsonSafe(join(row.installPath, ".zcode-plugin", "plugin.json"));
      if (instManifest.exists && instManifest.data?.version) {
        installedVer = String(instManifest.data.version);
      }
    }

    if (repoVersion && installedVer && installedVer !== repoVersion) {
      checks.push({
        severity: "WARN",
        subject,
        message: `GUI marketplace 插件 ${pluginName} 版本落差（已裝 ${installedVer} vs 倉內 ${repoVersion}），請於 ZCode GUI 市場確認同步（siltloop 不碰 cache）`,
      });
      continue;
    }

    if (repoPluginDir && existsSync(repoPluginDir)) {
      const cmp = comparePluginTreesByteByByte(repoPluginDir, row.installPath);
      if (cmp.totalDiff > 0) {
        const parts = [];
        if (cmp.diffContent > 0) parts.push(`內容不同 ${cmp.diffContent}`);
        if (cmp.diffEol > 0) parts.push(`僅換行不同 ${cmp.diffEol}`);
        if (cmp.missing > 0) parts.push(`快取缺少 ${cmp.missing}`);
        if (cmp.extra > 0) parts.push(`快取多出 ${cmp.extra}`);
        checks.push({
          severity: "WARN",
          subject,
          message: `GUI marketplace 插件 ${pluginName}${installedVer ? `@${installedVer}` : ""} 版本一致但安裝快取與倉內來源有差異（共 ${cmp.totalDiff} 檔不同：${parts.join("、")}；siltloop 唯讀對帳不碰 cache）`,
        });
        continue;
      }
      checks.push({
        severity: "PASS",
        subject,
        message: `GUI marketplace 對帳一致（${pluginName}${installedVer ? `@${installedVer}` : ""}，${cmp.same} 檔逐位元組相同，已啟用，未動 cache）`,
      });
      continue;
    }

    checks.push({
      severity: "PASS",
      subject,
      message: `GUI marketplace 註冊表與安裝路徑正常（${pluginName}${installedVer ? `@${installedVer}` : ""}，未對照倉內來源，已啟用，未動 cache）`,
    });
  }

  return checks;
}

/**
 * 將單一 commands/*.md 內的 installed_plugins.json 動態定位式改寫為安全單引號字面量，
 * 避免 Bash 雙引號內 $、`、"、\ 展開風險，並於改寫後斷言無 installed_plugins.json 殘留（fail-fast）。
 */
export function rewriteZcodeCommandLocators(raw, targetPath, { pluginName = "unknown", rel = "command.md" } = {}) {
  const posixTarget = resolve(targetPath).replace(/\\/g, "/");
  const jsTarget = JSON.stringify(posixTarget);
  const mlCode = `process.stdout.write(require("path").join(${jsTarget},"hooks","lib","project.mjs"))`;
  const sfCode = `process.stdout.write(${jsTarget})`;
  const mlLocator = `ML=$(node -e ${shellSingleQuote(mlCode)})`;
  const sfLocator = `SF=$(node -e ${shellSingleQuote(sfCode)})`;

  const rewritten = raw
    .replace(ZCODE_ML_LOCATOR_RE, () => mlLocator)
    .replace(ZCODE_SF_LOCATOR_RE, () => sfLocator);

  if (rewritten.includes("installed_plugins.json")) {
    throw new Error(
      `ZCode 插件 ${pluginName} 命令檔 ${rel} 改寫後仍殘留 installed_plugins.json（定位式正則未命中，請檢查上游命令格式）`,
    );
  }
  return rewritten;
}

/**
 * 將插件 commands/*.md 內的 installed_plugins.json 動態定位式改寫為指向 siltloop 接管安裝根，
 * 讓 /memory-add、/memory-loop、/skill-audit 完全不依賴 GUI marketplace 註冊表。
 */
function buildZcodePluginFiles(repoRoot, pluginName, targetPath) {
  const srcRoot = join(repoRoot, "plugins", pluginName);
  const manifest = JSON.parse(readFileSync(join(srcRoot, ".zcode-plugin", "plugin.json"), "utf-8"));

  const files = {};
  for (const rel of walkRelativeFiles(srcRoot)) {
    const abs = join(srcRoot, ...rel.split("/"));
    if (rel.startsWith("commands/") && rel.endsWith(".md")) {
      const raw = readFileSync(abs, "utf-8");
      files[rel] = rewriteZcodeCommandLocators(raw, targetPath, { pluginName, rel });
    } else {
      files[rel] = readFileSync(abs);
    }
  }
  return {
    version: String(manifest.version ?? "1.0.0"),
    files,
    sourceDir: srcRoot,
  };
}

/**
 * N8 接管態對帳：檢查三插件（memory-loop / project-guardrails / skill-forge）是否已由 siltloop 接管安裝、
 * 清單與 hooks/hooks.json 合法、已登記於對應 config.json 的 plugins.dirs、未在 enabledPlugins 停用，
 * 並偵測是否與舊 GUI marketplace 啟用版本並存（不碰 plugins/cache/）。
 */
export function reconcileZcodePlugins({ cliDir, config = null, projectRoot = null, entries = [] }) {
  const checks = [];
  const userConfigPath = join(cliDir, "config.json");
  const enabledPlugins = config?.plugins?.enabledPlugins ?? {};
  const userDirs = Array.isArray(config?.plugins?.dirs) ? config.plugins.dirs : [];
  const projectConfigPath = projectRoot ? join(projectRoot, ".zcode", "config.json") : null;

  const projectCfgCache = new Map();
  const loadProjectConfig = (cfgPath) => {
    const key = process.platform === "win32" ? resolve(cfgPath).toLowerCase() : resolve(cfgPath);
    if (!projectCfgCache.has(key)) {
      projectCfgCache.set(key, readJsonSafe(cfgPath));
    }
    return projectCfgCache.get(key);
  };

  const defaultProjectCfg = projectConfigPath ? loadProjectConfig(projectConfigPath) : { exists: false, data: null, error: null };
  const defaultProjectEnabled =
    defaultProjectCfg.exists && !defaultProjectCfg.error && defaultProjectCfg.data && typeof defaultProjectCfg.data === "object" && !Array.isArray(defaultProjectCfg.data)
      ? defaultProjectCfg.data?.plugins?.enabledPlugins ?? {}
      : {};

  // 唯讀檢查舊 GUI marketplace 註冊表，僅用於偵測重複並存或未接管提示（絕不修改 cache）
  const regPath = join(cliDir, "plugins", "installed_plugins.json");
  const loadedReg = readJsonSafe(regPath);
  const mktRows = loadedReg.exists && !loadedReg.error && Array.isArray(loadedReg.data?.plugins) ? loadedReg.data.plugins : [];

  const resolveProjectConfigPathForEntry = (e) => {
    const patch = (e.configPatches ?? []).find(
      (p) => p && p.type === "json-array-add" && p.keyPath === "plugins.dirs" && typeof p.filePath === "string" && p.filePath.trim(),
    );
    if (patch) return patch.filePath;
    if (projectConfigPath) return projectConfigPath;
    return join(dirname(dirname(e.targetPath)), "config.json");
  };

  const isEntryInCurrentScope = (e) => {
    if (e.scope !== "project") return true;
    if (!projectRoot) return true;
    if (e.targetPath && isPathInside(e.targetPath, projectRoot)) return true;
    const patch = (e.configPatches ?? []).find(
      (p) => p && p.type === "json-array-add" && p.keyPath === "plugins.dirs" && typeof p.filePath === "string",
    );
    if (patch && projectConfigPath && samePath(patch.filePath, projectConfigPath)) return true;
    return false;
  };

  for (const pluginName of MANAGED_PLUGINS) {
    const subject = `zcode:plugin:${pluginName}`;
    const managed = entries.filter((e) => e.kind === "plugin" && e.name === pluginName && isEntryInCurrentScope(e));
    const matchingMktRows = mktRows.filter((r) => r && r.name === pluginName);
    const activeMktRowsFor = (effEnabled) => matchingMktRows.filter((r) => !r.id || effEnabled[r.id] !== false);

    if (managed.length === 0) {
      const defaultEffectiveEnabled = projectConfigPath ? { ...enabledPlugins, ...defaultProjectEnabled } : enabledPlugins;
      const activeMkt = activeMktRowsFor(defaultEffectiveEnabled);
      if (activeMkt.length > 0) {
        const ids = activeMkt.map((r) => r.id ?? r.name).join(", ");
        checks.push({
          severity: "WARN",
          subject,
          message: `${pluginName} 目前仍由 GUI marketplace 管理（${ids}），尚未切換為 siltloop 接管態；建議執行 siltloop install --harness zcode --only ${pluginName} 接管`,
        });
      } else {
        checks.push({
          severity: "WARN",
          subject,
          message: `尚未由 siltloop 接管安裝 ${pluginName}（請執行 siltloop install --harness zcode --only ${pluginName}）`,
        });
      }
      continue;
    }

    for (const e of managed) {
      const isProject = e.scope === "project";
      const scopeFlag = isProject ? " --scope project" : "";
      const targetSubject = managed.length > 1 ? `${subject}:${e.scope ?? "user"}` : subject;
      if (!existsSync(e.targetPath)) {
        checks.push({
          severity: "FAIL",
          subject: targetSubject,
          message: `siltloop 接管插件目錄缺失：${e.targetPath}（請執行 siltloop update --harness zcode${scopeFlag} --only ${pluginName}）`,
        });
        continue;
      }

      const manifestPath = join(e.targetPath, ".zcode-plugin", "plugin.json");
      const loadedManifest = readJsonSafe(manifestPath);
      if (!loadedManifest.exists || loadedManifest.error || loadedManifest.data?.name !== pluginName) {
        checks.push({
          severity: "FAIL",
          subject: targetSubject,
          message: `siltloop 接管插件清單無效或名稱不符：${manifestPath}`,
        });
        continue;
      }

      const hooksPath = join(e.targetPath, "hooks", "hooks.json");
      const loadedHooks = readJsonSafe(hooksPath);
      if (!loadedHooks.exists || loadedHooks.error || !loadedHooks.data?.hooks || typeof loadedHooks.data.hooks !== "object") {
        checks.push({
          severity: "FAIL",
          subject: targetSubject,
          message: `siltloop 接管插件 hooks/hooks.json 缺失或格式無效：${hooksPath}`,
        });
        continue;
      }

      let cfgPath = userConfigPath;
      let dirs = userDirs;
      let entryProjectEnabled = {};

      if (isProject) {
        cfgPath = resolveProjectConfigPathForEntry(e);
        const cfgLoaded = loadProjectConfig(cfgPath);
        if (cfgLoaded.exists && cfgLoaded.error) {
          checks.push({
            severity: "FAIL",
            subject: targetSubject,
            message: `專案級 ZCode 設定檔 JSON 損毀（${cfgPath}）：${cfgLoaded.error}`,
          });
          continue;
        }
        if (cfgLoaded.exists && (!cfgLoaded.data || typeof cfgLoaded.data !== "object" || Array.isArray(cfgLoaded.data))) {
          checks.push({
            severity: "FAIL",
            subject: targetSubject,
            message: `專案級 ZCode 設定檔頂層必須是 JSON 物件（${cfgPath}）`,
          });
          continue;
        }
        dirs = Array.isArray(cfgLoaded.data?.plugins?.dirs) ? cfgLoaded.data.plugins.dirs : [];
        entryProjectEnabled = cfgLoaded.data?.plugins?.enabledPlugins ?? {};
      }

      const cfgDir = dirname(cfgPath);
      const registered = dirs.some(
        (d) => typeof d === "string" && d.trim() && samePath(isAbsolute(d.trim()) ? d.trim() : resolve(cfgDir, d.trim()), e.targetPath),
      );
      if (!registered) {
        checks.push({
          severity: "FAIL",
          subject: targetSubject,
          message: `siltloop 接管插件 ${pluginName} 未登記於 ${cfgPath} 的 plugins.dirs（請執行 siltloop update --harness zcode${scopeFlag} --only ${pluginName}）`,
        });
        continue;
      }

      const inlineId = `${pluginName}@inline`;
      const effectiveEnabled = isProject ? { ...enabledPlugins, ...entryProjectEnabled } : enabledPlugins;
      if (effectiveEnabled[inlineId] === false) {
        checks.push({
          severity: "WARN",
          subject: targetSubject,
          message: `siltloop 接管插件 ${inlineId} 已安裝但在 config.json 中停用`,
        });
        continue;
      }

      const ver = loadedManifest.data.version ? `@${loadedManifest.data.version}` : "";
      const activeMkt = activeMktRowsFor(effectiveEnabled);
      if (activeMkt.length > 0) {
        const ids = activeMkt.map((r) => r.id ?? r.name).join(", ");
        checks.push({
          severity: "WARN",
          subject: targetSubject,
          message: `siltloop 已接管 ${pluginName}${ver}（${e.targetPath}），但 GUI marketplace 註冊表仍有啟用中的同名舊版（${ids}），可能造成重複觸發 hook；建議於 ZCode 停用或卸載舊市場版`,
        });
        continue;
      }

      checks.push({
        severity: "PASS",
        subject: targetSubject,
        message: `siltloop 接管態一致（${pluginName}${ver}，已登記於 plugins.dirs，不依賴 GUI marketplace）`,
      });
    }
  }

  return checks;
}

export const zcodeAdapter = {
  id: "zcode",
  displayName: "ZCode",
  tier: "tier1",
  knownComponents: [...MANAGED_PLUGINS, ...STANDARD_SKILLS.map((s) => s.name), ...SUBAGENT_NAMES],
  capabilities: {
    plugins: true,
    hookEvents: [
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "PermissionRequest",
      "PostToolUse",
      "PostToolUseFailure",
      "Stop",
    ],
    hookHandlerType: "command",
    hookProtocol: "claude_snake_json",
    // docs/research/subagent-hook-support.md §4.3
    hookConfigLocation: "hooks_json",
    hookTrustGate: true,
    subagentFormat: "markdown",
    skills: true,
    rulesUser: true,
    rulesProject: true,
    subagents: true,
    commands: true,
    mcp: true,
    skillPrecedence: "user_first",
    // docs/spec/adapter-skills-spec.md §2.1 & §2.2
    projectSkillsDir: ".agents/skills",
    nativeProjectSkillsDir: ".zcode/skills",
    userSkillsDir: "~/.agents/skills",
    defaultSkillScope: "project",
    nativeVsAgentsPrecedence: "native_first",
    defaultSkillMode: "junction",
    supportsJunction: "unverified",
    maxSkillDepth: 1,
    requiresProjectTrust: false,
  },

  detect({ homeDir = homedir(), homeExplicit = false, configRoot = null, env = process.env, projectRoot = null } = {}) {
    const probeTrace = [];
    let selectedRoot = null;
    let resolvedFrom = null;

    // 優先序：1. --config-root > 2. 顯式 --home > 3. 預設家目錄 > 4. default_home_missing
    // （依宿主程式包實測：ZCode 不以 ZCODE_HOME / ZCODE_CONFIG_DIR 覆寫設定根，改以 ZCODE_STORAGE_DIR 覆寫 storage.dir）
    if (configRoot) {
      const p = resolve(configRoot);
      const exists = existsSync(p);
      probeTrace.push({ source: "cli_flag", path: p, exists, selected: true });
      selectedRoot = p;
      resolvedFrom = "cli_flag";
    }

    const defaultConfig = join(homeDir, ".zcode");
    const defaultExists = existsSync(defaultConfig);

    if (!selectedRoot && homeExplicit) {
      probeTrace.push({ source: "cli_home", path: defaultConfig, exists: defaultExists, selected: true });
      selectedRoot = defaultConfig;
      resolvedFrom = "cli_home";
    }

    if (!homeExplicit) {
      const selectDefault = !selectedRoot && defaultExists;
      probeTrace.push({ source: "default_home", path: defaultConfig, exists: defaultExists, selected: selectDefault });
      if (selectDefault) {
        selectedRoot = defaultConfig;
        resolvedFrom = "default_home";
      }
    }

    if (!selectedRoot) {
      selectedRoot = defaultConfig;
      resolvedFrom = "default_home_missing";
    }

    const cliDir = join(selectedRoot, "cli");
    const configJson = join(cliDir, "config.json");
    const cfgLoaded = readJsonSafe(configJson);
    const envStorageDir =
      typeof env?.ZCODE_STORAGE_DIR === "string" && env.ZCODE_STORAGE_DIR.trim()
        ? expandHome(env.ZCODE_STORAGE_DIR, homeDir)
        : null;
    if (envStorageDir) {
      probeTrace.push({
        source: "env",
        key: "ZCODE_STORAGE_DIR",
        path: envStorageDir,
        exists: existsSync(envStorageDir),
        selected: true,
      });
    }
    const configuredStorageDir =
      cfgLoaded.exists && cfgLoaded.data && typeof cfgLoaded.data?.storage?.dir === "string"
        ? expandHome(cfgLoaded.data.storage.dir, homeDir)
        : null;
    const agentsBase = envStorageDir ?? configuredStorageDir ?? selectedRoot;
    const agentsDir = join(agentsBase, "agents");

    const userSkillsPath = resolveSkillTargetDir({
      capabilities: this.capabilities,
      scope: "user",
      homeDir,
      configRoot: null,
      projectRoot: projectRoot ?? process.cwd(),
    });
    const projectSkillsPath = projectRoot
      ? resolveSkillTargetDir({
          capabilities: this.capabilities,
          scope: "project",
          homeDir,
          configRoot: null,
          projectRoot,
        })
      : null;

    if (userSkillsPath) {
      probeTrace.push({
        source: "user_skills",
        path: userSkillsPath,
        exists: existsSync(userSkillsPath),
        selected: false,
      });
    }
    if (projectSkillsPath) {
      probeTrace.push({
        source: "project_skills",
        path: projectSkillsPath,
        exists: existsSync(projectSkillsPath),
        selected: false,
      });
    }
    probeTrace.push({
      source: "user_agents",
      path: agentsDir,
      exists: existsSync(agentsDir),
      selected: false,
    });

    const rootInfo = inspectConfigRoot(selectedRoot);
    const installed = rootInfo.exists;
    return {
      id: "zcode",
      installed,
      installState: rootInfo.installState,
      configRoot: selectedRoot,
      resolvedConfigRoot: rootInfo.resolvedConfigRoot,
      isLink: rootInfo.isLink,
      resolvedFrom,
      cliDir,
      pluginsDir: join(cliDir, "plugins"),
      managedPluginsDir: join(selectedRoot, "plugins"),
      installedPluginsJson: join(cliDir, "plugins", "installed_plugins.json"),
      skillsDir: userSkillsPath,
      nativeSkillsDir: join(selectedRoot, "skills"),
      agentsDir,
      configJson,
      ...(projectSkillsPath ? { projectSkillsDir: projectSkillsPath } : {}),
      ...(projectRoot ? { projectAgentsDir: join(projectRoot, ".zcode", "agents") } : {}),
      ...(projectRoot ? { projectPluginsDir: join(projectRoot, ".zcode", "plugins") } : {}),
      probeTrace,
    };
  },

  plan({
    repoRoot,
    scope = "project",
    mode = "auto",
    only = null,
    exclude = null,
    homeDir = homedir(),
    homeExplicit = false,
    configRoot = null,
    env = process.env,
    projectRoot = process.cwd(),
  }) {
    const detected = this.detect({ homeDir, homeExplicit, configRoot, env, projectRoot });
    const onlySet = only && only.length ? new Set(only) : null;
    const excludeSet = exclude && exclude.length ? new Set(exclude) : null;
    const keep = (name) => (!onlySet || onlySet.has(name)) && (!excludeSet || !excludeSet.has(name));

    const actions = [];

    // 1. N8 三插件接管安裝（~/.zcode/plugins/<name> 或 <projectRoot>/.zcode/plugins/<name>，並登記至 config.json plugins.dirs）
    const managedPluginsBase =
      scope === "project" ? join(projectRoot, ".zcode", "plugins") : detected.managedPluginsDir;
    const targetConfigJson =
      scope === "project" ? join(projectRoot, ".zcode", "config.json") : detected.configJson;
    for (const pluginName of MANAGED_PLUGINS) {
      if (!keep(pluginName)) continue;
      const targetPath = join(managedPluginsBase, pluginName);
      const built = buildZcodePluginFiles(repoRoot, pluginName, targetPath);
      actions.push({
        harness: "zcode",
        scope,
        kind: "plugin",
        name: pluginName,
        version: built.version,
        mode: "copy",
        targetPath,
        sourceSha256: hashDirectory(built.sourceDir),
        renderedSha256: hashFileMap(built.files),
        files: built.files,
        configPatches: [
          {
            type: "json-array-add",
            filePath: targetConfigJson,
            keyPath: "plugins.dirs",
            value: targetPath,
          },
        ],
        degraded: [],
      });
    }

    // 2. Skills 同步（共享 .agents/skills 與 ~/.agents/skills，遵守 D-SK1 / D-SK4 / D-SK5）
    for (const s of STANDARD_SKILLS) {
      if (!keep(s.name)) continue;
      const act = planSkillAction({
        adapter: this,
        scope,
        mode,
        name: s.name,
        version: s.version,
        sourceDir: join(repoRoot, "skills", s.name),
        homeDir,
        configRoot: null,
        projectRoot,
        degraded: [],
      });
      if (act) actions.push(act);
    }

    // 2. Subagents 同步（~/.zcode/agents/<name>.md 或 <projectRoot>/.zcode/agents/<name>.md；保留本機 model/thoughtLevel 覆寫）
    const agentsDir = scope === "project" ? join(projectRoot, ".zcode", "agents") : detected.agentsDir;
    for (const subName of SUBAGENT_NAMES) {
      if (!keep(subName)) continue;
      const srcPath = join(repoRoot, "subagents", `${subName}.md`);
      const rawSrc = readFileSync(srcPath, "utf-8");
      const targetPath = join(agentsDir, `${subName}.md`);
      const existing = existsSync(targetPath) && !isLink(targetPath) ? readFileSync(targetPath, "utf-8") : null;
      const { merged } = mergeLocalAgentSettings(rawSrc, existing);
      const fileName = `${subName}.md`;

      actions.push({
        harness: "zcode",
        scope,
        kind: "subagent",
        name: subName,
        version: "1.0.0",
        mode: "copy",
        targetType: "file",
        targetPath,
        sourceSha256: hashFileMap({ [fileName]: rawSrc }),
        renderedSha256: hashFileMap({ [fileName]: merged }),
        portableSha256: hashFileMap({ [fileName]: portableAgent(merged) }),
        content: merged,
        degraded: [],
      });
    }

    return actions;
  },

  checkContract(
    {
      repoRoot = null,
      homeDir = homedir(),
      homeExplicit = false,
      configRoot = null,
      appDir = undefined,
      env = process.env,
      projectRoot = process.cwd(),
    } = {},
    entries = [],
  ) {
    const det = this.detect({ homeDir, homeExplicit, configRoot, env, projectRoot });
    const checks = [];

    // 1. config.json 合法性與 skills.metadataBudget 檢查（S2/S5：共用偵測到的 cliDir 與有效 appDir）
    const budgetRes = checkZcodeMetadataBudget({
      configJsonPath: det.configJson,
      homeDir,
      projectRoot,
      cliDir: det.cliDir,
      appDir,
      env,
    });
    checks.push(...budgetRes.checks);

    // 2. N8 三插件接管態對帳（唯讀，不碰 plugins/cache/）
    checks.push(
      ...reconcileZcodePlugins({
        cliDir: det.cliDir,
        config: budgetRes.config,
        projectRoot,
        entries,
      }),
    );

    // 3. 已安裝條目契約檢查（skills 與 subagents）
    for (const e of entries) {
      if (e.kind === "skill") {
        if (existsSync(join(e.targetPath, "SKILL.md"))) {
          checks.push({
            severity: "PASS",
            subject: e.id,
            message: `ZCode 技能契約合規（${e.mode}）`,
          });
        }
        continue;
      }

      if (e.kind === "subagent") {
        if (!existsSync(e.targetPath) || isLink(e.targetPath)) {
          checks.push({
            severity: "FAIL",
            subject: e.id,
            message: `ZCode 子智能體檔案缺失或為符號連結：${e.targetPath}`,
          });
          continue;
        }
        const destText = readFileSync(e.targetPath, "utf-8");
        if (repoRoot) {
          const srcPath = join(repoRoot, "subagents", `${e.name}.md`);
          if (existsSync(srcPath)) {
            const srcText = readFileSync(srcPath, "utf-8");
            const cmp = compareAgentDefinition(srcText, destText);
            if (cmp.equal) {
              const overrideNote = cmp.override.length ? `（保留本機設定：${cmp.override.join(", ")}）` : "";
              checks.push({
                severity: "PASS",
                subject: e.id,
                message: `ZCode 子智能體定義合規${overrideNote}`,
              });
            } else {
              checks.push({
                severity: "FAIL",
                subject: e.id,
                message: `ZCode 子智能體與分發源分叉：${cmp.diffs.join("；")}`,
              });
            }
            continue;
          }
        }
        checks.push({
          severity: "PASS",
          subject: e.id,
          message: "ZCode 子智能體檔案存在",
        });
      }
    }

    return checks;
  },
};
