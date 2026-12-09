// Krypton fork, October 2026: TradingView chart card contract and embed URL.
import { describe, expect, it } from "vitest";
import { MessageBlock } from "./threads/message-blocks.js";
import {
  KRYPTON_TV_STUDIES,
  KryptonTradingViewChartBlock,
  kryptonTvEmbedUrl,
  kryptonTvLocale,
} from "./krypton-tradingview.js";

const card = (over: Record<string, unknown> = {}) => ({
  kind: "tradingview_chart",
  symbol: "NASDAQ:AAPL",
  interval: "D",
  title: "Apple",
  ...over,
});

describe("TradingView chart block", () => {
  it("accepts EXCHANGE:TICKER symbols", () => {
    for (const symbol of [
      "NASDAQ:AAPL",
      "FX:EURUSD",
      "BITSTAMP:BTCUSD",
      "CME_MINI:ES1!",
      "NYSE:BRK.B",
    ])
      expect(KryptonTradingViewChartBlock.safeParse(card({ symbol })).success).toBe(true);
  });

  it("rejects anything that is not a strict symbol", () => {
    for (const symbol of [
      "AAPL",
      "nasdaq:aapl",
      "NASDAQ:",
      ":AAPL",
      "A:B C",
      "A:B&x=1",
      'A:B"}',
      "A:B#x",
      "A:B/../",
      "",
    ])
      expect(KryptonTradingViewChartBlock.safeParse(card({ symbol })).success).toBe(false);
  });

  it("limits interval, style and studies to the allowlists, at most 4 studies", () => {
    expect(KryptonTradingViewChartBlock.safeParse(card({ interval: "2h" })).success).toBe(false);
    expect(KryptonTradingViewChartBlock.safeParse(card({ style: "renko" })).success).toBe(false);
    expect(KryptonTradingViewChartBlock.safeParse(card({ studies: ["Script@evil"] })).success).toBe(
      false,
    );
    expect(
      KryptonTradingViewChartBlock.safeParse(card({ studies: ["rsi", "macd", "ema", "bollinger"] }))
        .success,
    ).toBe(true);
    expect(
      KryptonTradingViewChartBlock.safeParse(
        card({ studies: ["rsi", "macd", "ema", "bollinger", "sma"] }),
      ).success,
    ).toBe(false);
  });

  it("keeps stored cards without style or studies valid and part of MessageBlock", () => {
    expect(MessageBlock.safeParse(card()).success).toBe(true);
  });
});

describe("kryptonTvEmbedUrl", () => {
  const hash = (url: string) => JSON.parse(decodeURIComponent(new URL(url).hash.slice(1)));

  it("builds the official iframe shape: locale in the query, encoded JSON config in the hash", () => {
    const url = kryptonTvEmbedUrl(
      { symbol: "NASDAQ:AAPL", interval: "60", style: "heikin-ashi", studies: ["rsi", "macd"] },
      { theme: "dark", locale: "de", pageHost: "app.example.com" },
    );
    expect(
      url.startsWith(
        "https://www.tradingview-widget.com/embed-widget/advanced-chart/?locale=de_DE#%7B",
      ),
    ).toBe(true);
    expect(url).not.toMatch(/#.*[{}"]/);
    expect(hash(url)).toEqual({
      autosize: true,
      symbol: "NASDAQ:AAPL",
      interval: "60",
      timezone: "Etc/UTC",
      theme: "dark",
      style: "8",
      locale: "de_DE",
      allow_symbol_change: true,
      hide_side_toolbar: false,
      save_image: false,
      studies: [KRYPTON_TV_STUDIES.rsi, KRYPTON_TV_STUDIES.macd],
      support_host: "https://www.tradingview.com",
      width: "100%",
      height: "100%",
      "page-uri": "app.example.com",
    });
  });

  it("defaults to candles, no studies, English and the light theme as given", () => {
    const config = hash(
      kryptonTvEmbedUrl({ symbol: "FX:EURUSD", interval: "D" }, { theme: "light" }),
    );
    expect(config).toMatchObject({ style: "1", studies: [], locale: "en", theme: "light" });
    expect(config).not.toHaveProperty("page-uri");
  });

  it("encodes the whole config so a symbol cannot escape it", () => {
    const url = kryptonTvEmbedUrl({ symbol: 'A:B"},"x":"y', interval: "D" }, { theme: "dark" });
    expect(new URL(url).origin).toBe("https://www.tradingview-widget.com");
    expect(hash(url)).not.toHaveProperty("x");
  });

  it("falls back to English for locales TradingView has no code for", () => {
    expect(kryptonTvLocale("pt-BR")).toBe("br");
    expect(kryptonTvLocale("sv")).toBe("en");
    expect(kryptonTvLocale(undefined)).toBe("en");
  });
});
