// src/adapters/skills-adapter.mjs — 首批技能層 Adapter 工廠（codex / opencode / gemini-cli / workbuddy 共用）。
// 依 docs/spec/adapter-skills-spec.md §2 & §3.2 與 docs/research/subagent-hook-support.md §4.3 實作。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { inspectConfigRoot, isLink } from "../core/fs-ops.mjs";
import { planSkillAction, resolveSkillTargetDir } from "../core/planner.mjs";

export const STANDARD_SKILLS = [
  { name: "cross-review", version: "1.2.0" },
  { name: "doc-protocol", version: "1.0.0" },
];

/** 在 PATH 環境變數中搜尋指定 CLI 可執行檔（純檔案存在性檢查，零子行程、可注入 env 測試）。 */
function findCliOnPath(cliName, env = process.env, platform = process.platform) {
  const rawPath = env?.PATH ?? env?.Path ?? "";
  if (!rawPath) return null;
  const exts = platform === "win32" ? [".cmd", ".exe", ".bat", ""] : [""];
  for (const dir of rawPath.split(delimiter)) {
    const trimmed = dir.trim().replace(/^"|"$/g, "");
    if (!trimmed) continue;
    for (const ext of exts) {
      const candidate = join(trimmed, `${cliName}${ext}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * 建立純技能層 Harness Adapter。
 * - `defaultConfigRel`：宿主預設設定根（相對於 homeDir），例如 `[".codex"]`、`[".config", "opencode"]`。
 * - `envKeys`：宿主設定根環境變數（按優先序檢查）。
 * - `jsonConfigFile`：若宿主有頂層 JSON 設定檔（如 `settings.json`），於 `checkContract` 驗合法 JSON。
 */
export function createSkillsAdapter({
  id,
  displayName,
  tier = "tier2",
  defaultConfigRel,
  envKeys = [],
  jsonConfigFile = null,
  installMarkerFiles = null,
  installCliNames = null,
  capabilities,
  skills = STANDARD_SKILLS,
}) {
  return {
    id,
    displayName,
    tier,
    knownComponents: skills.map((s) => s.name),
    capabilities: { ...capabilities },

    detect({ homeDir = homedir(), homeExplicit = false, configRoot = null, env = process.env, projectRoot = null } = {}) {
      const probeTrace = [];
      let selectedRoot = null;
      let resolvedFrom = null;

      // 優先序：1. --config-root > 2. 顯式 --home > 3. 環境變數（僅存在時採用）> 4. 預設家目錄 > 5. default_home_missing
      if (configRoot) {
        const p = resolve(configRoot);
        const exists = existsSync(p);
        probeTrace.push({ source: "cli_flag", path: p, exists, selected: true });
        selectedRoot = p;
        resolvedFrom = "cli_flag";
      }

      const defaultConfig = join(homeDir, ...defaultConfigRel);
      const defaultExists = existsSync(defaultConfig);

      if (!selectedRoot && homeExplicit) {
        probeTrace.push({ source: "cli_home", path: defaultConfig, exists: defaultExists, selected: true });
        selectedRoot = defaultConfig;
        resolvedFrom = "cli_home";
      }

      for (const key of envKeys) {
        const val = env?.[key];
        if (!val) continue;
        const p = resolve(val);
        const exists = existsSync(p);
        const selected = !selectedRoot && exists;
        probeTrace.push({
          source: "env",
          key,
          path: p,
          exists,
          selected,
          ...(!exists ? { note: "env path does not exist, falling back to default_home" } : {}),
        });
        if (selected) {
          selectedRoot = p;
          resolvedFrom = "env";
        }
        break;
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

      const rootInfo = inspectConfigRoot(selectedRoot);
      let installed;
      if ((installMarkerFiles && installMarkerFiles.length > 0) || (installCliNames && installCliNames.length > 0)) {
        let markerFound = false;
        for (const rel of installMarkerFiles ?? []) {
          const markerPath = join(selectedRoot, rel);
          const exists = existsSync(markerPath);
          probeTrace.push({ source: "install_marker", path: markerPath, exists, selected: false });
          if (exists) markerFound = true;
        }
        let cliFound = false;
        for (const cliName of installCliNames ?? []) {
          const foundPath = findCliOnPath(cliName, env);
          probeTrace.push({
            source: "path_cli",
            cli: cliName,
            path: foundPath,
            exists: Boolean(foundPath),
            selected: false,
          });
          if (foundPath) cliFound = true;
        }
        installed = markerFound || cliFound;
      } else {
        installed = rootInfo.exists;
      }
      const installState =
        rootInfo.installState === "broken_link" ? "broken_link" : installed ? "installed" : "not_installed";
      return {
        id,
        installed,
        installState,
        configRoot: selectedRoot,
        resolvedConfigRoot: rootInfo.resolvedConfigRoot,
        isLink: rootInfo.isLink,
        resolvedFrom,
        pluginsDir: null,
        skillsDir: userSkillsPath,
        ...(jsonConfigFile ? { configJson: join(selectedRoot, jsonConfigFile) } : {}),
        ...(projectSkillsPath ? { projectSkillsDir: projectSkillsPath } : {}),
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
      configRoot = null,
      projectRoot = process.cwd(),
    }) {
      const onlySet = only && only.length ? new Set(only) : null;
      const excludeSet = exclude && exclude.length ? new Set(exclude) : null;
      const keep = (name) => (!onlySet || onlySet.has(name)) && (!excludeSet || !excludeSet.has(name));

      const actions = [];
      for (const s of skills) {
        if (!keep(s.name)) continue;
        const act = planSkillAction({
          adapter: this,
          scope,
          mode,
          name: s.name,
          version: s.version,
          sourceDir: join(repoRoot, "skills", s.name),
          homeDir,
          configRoot,
          projectRoot,
          degraded: [],
        });
        if (act) actions.push(act);
      }
      return actions;
    },

    checkContract({ homeDir = homedir(), homeExplicit = false, configRoot = null, env = process.env } = {}, entries = []) {
      const checks = [];
      if (jsonConfigFile) {
        const root = this.detect({ homeDir, homeExplicit, configRoot, env }).configRoot;
        const cfgPath = join(root, jsonConfigFile);
        if (existsSync(cfgPath)) {
          try {
            const cfg = JSON.parse(readFileSync(cfgPath, "utf-8"));
            if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
              checks.push({ severity: "FAIL", subject: cfgPath, message: `${displayName} ${jsonConfigFile} 頂層不是物件` });
            } else {
              checks.push({ severity: "PASS", subject: cfgPath, message: `${displayName} ${jsonConfigFile} JSON 合法` });
            }
          } catch (err) {
            checks.push({ severity: "FAIL", subject: cfgPath, message: `${displayName} ${jsonConfigFile} 解析失敗：${err.message}` });
          }
        }
      }

      for (const e of entries) {
        if (e.kind !== "skill") continue;
        if (this.capabilities.defaultSkillMode === "copy" && (e.mode === "junction" || isLink(e.targetPath))) {
          checks.push({
            severity: "WARN",
            subject: e.id,
            message: `${displayName} 尚未驗證 NTFS Junction（D-SK3 建議採 mode=copy）：${e.targetPath}`,
          });
        } else if (existsSync(join(e.targetPath, "SKILL.md"))) {
          checks.push({
            severity: "PASS",
            subject: e.id,
            message: `${displayName} 技能契約合規（${e.mode}）`,
          });
        }
      }
      return checks;
    },
  };
}
