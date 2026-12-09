// Krypton fork, October 2026: the show_chart handler (definition and checks in krypton-chart.ts,
// kept apart so the tool list does not import the run machinery).
import { kryptonChartBlock } from "./krypton-chart.js";
import { publishMessage } from "./runs/assembly/run-messages.js";
import type { ToolHandlers } from "./runs/tools/run-tool-gate.js";

export const kryptonChartTools: ToolHandlers = {
  async show_chart(ctx, call) {
    const result = kryptonChartBlock(call.args);
    if ("error" in result) return call.finish({ error: result.error });
    await publishMessage(ctx.deps, ctx.run, "bot", [result.block]);
    return call.finish({ ok: true, shown: `tradingview:${result.block.symbol}` });
  },
};
