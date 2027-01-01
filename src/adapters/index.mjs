// src/adapters/index.mjs — Adapter 註冊表（M5：antigravity / zcode / minimax / pi / deepseek ＋ codex / opencode / gemini-cli / workbuddy 技能層）。
import { antigravityAdapter } from "./antigravity.mjs";
import { codexAdapter } from "./codex.mjs";
import { deepseekAdapter } from "./deepseek.mjs";
import { geminiCliAdapter } from "./gemini-cli.mjs";
import { minimaxAdapter } from "./minimax.mjs";
import { opencodeAdapter } from "./opencode.mjs";
import { piAdapter } from "./pi.mjs";
import { workbuddyAdapter } from "./workbuddy.mjs";
import { zcodeAdapter } from "./zcode.mjs";

export const ADAPTERS = new Map([
  [antigravityAdapter.id, antigravityAdapter],
  [codexAdapter.id, codexAdapter],
  [opencodeAdapter.id, opencodeAdapter],
  [geminiCliAdapter.id, geminiCliAdapter],
  [workbuddyAdapter.id, workbuddyAdapter],
  [zcodeAdapter.id, zcodeAdapter],
  [minimaxAdapter.id, minimaxAdapter],
  [piAdapter.id, piAdapter],
  [deepseekAdapter.id, deepseekAdapter],
]);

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
    if (!a) return { error: `未知 harness「${id}」—— 目前支援：${[...ADAPTERS.keys()].join(", ")}` };
    out.push(a);
  }
  return out;
}
