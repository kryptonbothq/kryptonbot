// Krypton fork, October 2026: TradingView chart WebView navigation rules.
import { kryptonTvEmbedUrl } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import { tradingViewNavigation } from "./krypton-tradingview-chart";

describe("tradingViewNavigation", () => {
  it("keeps the embed in the card", () => {
    expect(
      tradingViewNavigation(
        "https://www.tradingview-widget.com/embed-widget/advanced-chart/?locale=en#x",
        true,
      ),
    ).toBe("allow");
    expect(tradingViewNavigation("about:blank", true)).toBe("allow");
  });
  it("sends top-level https links to the system browser and blocks the rest", () => {
    expect(tradingViewNavigation("https://www.tradingview.com/symbols/NASDAQ-AAPL/", true)).toBe(
      "external",
    );
    expect(tradingViewNavigation("javascript:alert(1)", true)).toBe("block");
    expect(tradingViewNavigation("http://evil.example/", true)).toBe("block");
  });
  it("lets the widget load its own https sub-frames and nothing else", () => {
    expect(tradingViewNavigation("https://s.tradingview.com/x", false)).toBe("allow");
    expect(tradingViewNavigation("https://www.tradingview-widget.com.evil.example/", false)).toBe(
      "block",
    );
    expect(tradingViewNavigation("https://evil.example/", false)).toBe("block");
    expect(tradingViewNavigation("tel:123", false)).toBe("block");
    expect(tradingViewNavigation("intent://x#Intent;end", false)).toBe("block");
    expect(tradingViewNavigation("http://s.tradingview.com/x", false)).toBe("block");
  });
  it("reaches the handler: the real embed URL is allowed and the whitelist is catch-all", () => {
    const url = kryptonTvEmbedUrl({ symbol: "NASDAQ:AAPL", title: "AAPL" } as never, {
      theme: "light",
      locale: "en",
    });
    expect(tradingViewNavigation(url, true)).toBe("allow");
    // react-native-webview compares whitelist regexes with the URL origin (no path); a "/*"
    // pattern can never match it, "*" always does.
    const origin = url.match(/^[A-Za-z][A-Za-z0-9+\-.]+:(\/\/)?[^/]*/)?.[0] ?? "";
    expect(/^https:\/\/www.tradingview-widget.com\/.*/.test(origin)).toBe(false);
    expect(/^.*$/.test(origin)).toBe(true);
  });
});
