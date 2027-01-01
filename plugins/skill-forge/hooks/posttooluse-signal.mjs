// Hook — posttooluse-signal.mjs  (PostToolUse, 无 matcher)
//
// 作用（skill-forge v2 Phase 2）：轻量观察终端机测试与文件读写结果，
// 仅在宿主插件数据目录（signal-buffer.json）暂存高信噪比外部信号
// （test_red_to_green、review_finding），绝不直接改写项目目录的 MEMORY.md 或 SKILL.md。
//
// 全链路 try/catch 采 fail-open（emitFailOpen）：任何异常绝不阻塞工具执行。

import { readStdinAsync, field, emitPass, emitFailOpen } from "./lib/io.mjs";
import { resolveSkillTarget } from "./lib/project.mjs";
import { recordPostToolUse } from "./lib/signals.mjs";

try {
  const payload = await readStdinAsync();
  const eventName = field(payload, "hook_event_name", "hookEventName");

  if (eventName !== "PostToolUse") {
    emitPass();
  }

  const target = resolveSkillTarget(field(payload, "cwd"));
  if (target.isUserLevel) {
    emitPass();
  }

  recordPostToolUse(payload, { targetRoot: target.root });
  emitPass();
} catch (err) {
  emitFailOpen(err);
}
