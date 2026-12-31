// src/adapters/index.mjs — Adapter 註冊表（antigravity 先行）。
import { antigravityAdapter } from "./antigravity.mjs";

export const ADAPTERS = new Map([[antigravityAdapter.id, antigravityAdapter]]);

/** 這些 adapter 宣告能裝的組件名。CLI 驗證 --only／--exclude 與文件聲明守衛共用同一份，不各自重算。 */
export function knownComponentNames(adapters = ADAPTERS.values()) {
  return new Set([...adapters].flatMap((a) => a.knownComponents ?? []));
}

export function getAdapters(harnessArg) {
  if (!harnessArg || harnessArg === "all") return [...ADAPTERS.values()];
  const ids = harnessArg.split(",").map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const id of ids) {
    const a = ADAPTERS.get(id);
    if (!a) return { error: `未知 harness「${id}」—— Phase 1 目前支援：${[...ADAPTERS.keys()].join(", ")}` };
    out.push(a);
  }
  return out;
}
