// Krypton fork, October 2026: show_chart publishes only TradingView chart cards.
import { describe, expect, it } from "vitest";
import { KRYPTON_SHOW_CHART_TOOL, kryptonChartBlock } from "./krypton-chart.js";

describe("show_chart", () => {
  it("builds a TradingView card and converts common interval spellings", () => {
    expect(
      kryptonChartBlock({ source: "tradingview", symbol: " nasdaq:aapl ", interval: "1h" }),
    ).toEqual({
      block: {
        kind: "tradingview_chart",
        symbol: "NASDAQ:AAPL",
        interval: "60",
        title: "NASDAQ:AAPL",
      },
    });
    expect(kryptonChartBlock({ symbol: "FX:EURUSD", studies: ["rsi"] })).toMatchObject({
      block: { interval: "D", studies: ["rsi"] },
    });
  });

  it("refuses other sources, bad symbols and unknown studies", () => {
    expect(kryptonChartBlock({ source: "other", symbol: "NASDAQ:AAPL" })).toHaveProperty("error");
    expect(kryptonChartBlock({ symbol: "AAPL" })).toHaveProperty("error");
    expect(kryptonChartBlock({ symbol: "NASDAQ:AAPL", studies: ["nope"] })).toHaveProperty("error");
  });

  it("offers only the tradingview source", () => {
    const properties = KRYPTON_SHOW_CHART_TOOL.inputSchema.properties as Record<
      string,
      { enum?: string[] }
    >;
    expect(properties.source?.enum).toEqual(["tradingview"]);
  });
});
