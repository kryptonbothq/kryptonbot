// Krypton fork, October 2026: the show_chart built-in tool. It publishes a TradingView chart card
// (packages/contracts/src/krypton-tradingview.ts); the app shows TradingView's free Advanced Chart
// embed for it. No key, no external call from the run itself.
import type { ConnectorTool } from "@krypton/adapter-kit";
import {
  KRYPTON_TV_INTERVALS,
  KRYPTON_TV_MAX_STUDIES,
  KRYPTON_TV_STUDIES,
  KRYPTON_TV_STYLES,
  KryptonTradingViewChartBlock,
} from "@krypton/contracts";

const TV_SOURCE = "tradingview";

export const KRYPTON_SHOW_CHART_TOOL: ConnectorTool = {
  name: "show_chart",
  description:
    "Show a chart card in the chat: the real interactive TradingView chart for any symbol " +
    "written EXCHANGE:TICKER (stocks NASDAQ:AAPL, forex FX:EURUSD, indices SP:SPX, futures " +
    "CME_MINI:ES1!, crypto BITSTAMP:BTCUSD) with optional indicators. Charts update " +
    "themselves; describe what one shows, never give investment advice.",
  inputSchema: {
    type: "object",
    properties: {
      source: { type: "string", enum: [TV_SOURCE] },
      symbol: { type: "string", description: "EXCHANGE:TICKER such as NASDAQ:AAPL." },
      interval: {
        type: "string",
        enum: [...KRYPTON_TV_INTERVALS],
        description:
          "1 5 15 60 240 D W (minutes, then day and week; default D). Common spellings convert.",
      },
      style: {
        type: "string",
        enum: Object.keys(KRYPTON_TV_STYLES),
        description: "Default candles.",
      },
      studies: {
        type: "array",
        items: { type: "string", enum: Object.keys(KRYPTON_TV_STUDIES) },
        maxItems: KRYPTON_TV_MAX_STUDIES,
        description: "Indicators to add.",
      },
      title: { type: "string", description: "Short title, e.g. 'Apple (NASDAQ:AAPL)'." },
    },
    required: ["symbol"],
  },
};

/** Other common interval spellings the model may use, mapped to TradingView's. */
const TV_INTERVAL_ALIASES: Record<string, string> = {
  "1m": "1",
  "5m": "5",
  "15m": "15",
  "1h": "60",
  "4h": "240",
  "1d": "D",
  "1w": "W",
  d: "D",
  w: "W",
};

/** The card for valid arguments, or the reason they are not. */
export function kryptonChartBlock(
  args: Record<string, unknown>,
): { block: KryptonTradingViewChartBlock } | { error: string } {
  const usage =
    "Use source tradingview with a symbol like NASDAQ:AAPL, interval one of " +
    `${KRYPTON_TV_INTERVALS.join(", ")}, style one of ${Object.keys(KRYPTON_TV_STYLES).join(", ")} ` +
    `and at most ${KRYPTON_TV_MAX_STUDIES} studies from ${Object.keys(KRYPTON_TV_STUDIES).join(", ")}.`;
  if (args.source !== undefined && args.source !== TV_SOURCE) return { error: usage };
  const symbol = String(args.symbol ?? "")
    .trim()
    .toUpperCase();
  const raw = String(args.interval ?? "D").trim();
  const parsed = KryptonTradingViewChartBlock.safeParse({
    kind: "tradingview_chart",
    symbol,
    interval: TV_INTERVAL_ALIASES[raw.toLowerCase()] ?? raw.toUpperCase(),
    style: args.style,
    studies: args.studies,
    title: String(args.title ?? symbol).slice(0, 200),
  });
  return parsed.success ? { block: parsed.data } : { error: usage };
}
