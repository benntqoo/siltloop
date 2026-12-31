// 测试里按相对路径取插件文件 —— 默认返回仓库源；
// 若设置 SILTLOOP_INSTALLED_ROOT（指向已安装插件根目录），则改指对应安装态路径。
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/**
 * `rel` 是相对测试文件的路径，形如 `../plugins/<插件>/…`。
 */
export function pluginFile(metaUrl, rel) {
  const repoPath = fileURLToPath(new URL(rel, metaUrl));
  const installedRoot = process.env.SILTLOOP_INSTALLED_ROOT;
  if (!installedRoot) return repoPath;
  const m = /^plugins[\\/]([^\\/]+)[\\/](.*)$/.exec(relative(ROOT, repoPath));
  if (!m) throw new Error(`SILTLOOP_INSTALLED_ROOT：${rel} 不在 plugins/<插件>/ 下`);
  return join(installedRoot, m[1], m[2]);
}
