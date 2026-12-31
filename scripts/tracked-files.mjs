// scripts/tracked-files.mjs — 取倉內追蹤檔清單（git ls-files）。
// 以追蹤檔為準的檢查（tarball 對帳、去識別化守衛、文件聲明守衛）共用這一份：未追蹤的本機檔案不算，已追蹤的 docs/review/ 也不能漏。
import { execFileSync } from "node:child_process";

export function trackedFiles(repoRoot) {
  try {
    return execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
      .split("\0")
      .filter(Boolean);
  } catch (err) {
    throw new Error(`無法取得追蹤檔清單（git ls-files）：${String(err?.message ?? err)}`, { cause: err });
  }
}
