// Krypton fork, October 2026 : TradingView chart card in chat.
// @vitest-environment jsdom

import type { KryptonTradingViewChartBlock } from "@krypton/contracts";
import { KRYPTON_TV_ATTRIBUTION, KRYPTON_TV_HOME_URL } from "@krypton/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    i18n: { locale: "de" },
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
const onScreen = vi.hoisted(() => ({ value: true }));
vi.mock("./krypton-chart-hooks", () => ({
  useDocumentTheme: () => "dark",
  useOnScreen: () => onScreen.value,
}));

const { KryptonTradingViewChartCard } = await import("./krypton-tradingview-chart");

const BLOCK = {
  kind: "tradingview_chart",
  symbol: "NASDAQ:AAPL",
  interval: "60",
  studies: ["rsi"],
  title: "Apple",
} satisfies KryptonTradingViewChartBlock;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  onScreen.value = true;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  container.remove();
});

describe("KryptonTradingViewChartCard", () => {
  it("embeds the official widget in a sandboxed, titled iframe built from the card", async () => {
    await act(async () => root.render(<KryptonTradingViewChartCard block={BLOCK} />));
    const frame = container.querySelector("iframe");
    expect(frame?.title).toBe("TradingView chart: Apple");
    const src = new URL(frame?.getAttribute("src") ?? "");
    expect(src.origin + src.pathname).toBe(
      "https://www.tradingview-widget.com/embed-widget/advanced-chart/",
    );
    expect(src.searchParams.get("locale")).toBe("de_DE");
    expect(JSON.parse(decodeURIComponent(src.hash.slice(1)))).toMatchObject({
      symbol: "NASDAQ:AAPL",
      interval: "60",
      theme: "dark",
      studies: ["RSI@tv-basicstudies"],
    });
    expect(frame?.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox",
    );
    expect(frame?.getAttribute("loading")).toBe("lazy");
    expect(frame?.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
  });

  it("keeps the TradingView attribution link and the not-financial-advice line", async () => {
    await act(async () => root.render(<KryptonTradingViewChartCard block={BLOCK} />));
    const link = [...container.querySelectorAll("a")].find(
      (node) => node.textContent === KRYPTON_TV_ATTRIBUTION,
    );
    expect(link?.getAttribute("href")).toBe(KRYPTON_TV_HOME_URL);
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(container.textContent?.toLowerCase()).toContain("advice");
  });

  it("waits 15 s for the chart only while the card is on screen", async () => {
    vi.useFakeTimers();
    onScreen.value = false;
    await act(async () => root.render(<KryptonTradingViewChartCard block={BLOCK} />));
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(container.textContent).not.toContain("Could not load the chart.");
    onScreen.value = true;
    await act(async () => root.render(<KryptonTradingViewChartCard block={{ ...BLOCK }} />));
    await act(async () => vi.advanceTimersByTime(14_000));
    expect(container.textContent).not.toContain("Could not load the chart.");
    await act(async () => vi.advanceTimersByTime(2_000));
    expect(container.textContent).toContain("Could not load the chart.");
  });

  it("offers Try again after a failure, which remounts the iframe and waits again", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(<KryptonTradingViewChartCard block={BLOCK} />));
    const first = container.querySelector("iframe");
    await act(async () => vi.advanceTimersByTime(16_000));
    const retry = [...container.querySelectorAll("button")].find(
      (node) => node.textContent === "Try again",
    );
    expect(retry).toBeDefined();
    await act(async () => retry?.click());
    expect(container.querySelector("iframe")).not.toBe(first);
    expect(container.textContent).not.toContain("Could not load the chart.");
    await act(async () => vi.advanceTimersByTime(16_000));
    expect(container.textContent).toContain("Could not load the chart.");
  });
});
