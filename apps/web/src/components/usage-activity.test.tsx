// Krypton fork, October 2026: Settings, Usage, Activity panel.
// @vitest-environment jsdom
import type { UsageSummary } from "@krypton/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => `${text}${values[index - 1] ?? ""}${part}`),
    i18n: { locale: "en" },
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

import { UsageSettingsPanel, usageFigure } from "./usage-activity";

let cleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
  vi.unstubAllGlobals();
});

async function render(props: Parameters<typeof UsageSettingsPanel>[0]) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<UsageSettingsPanel {...props} />));
  cleanup = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return container;
}

const values = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-testid="usage-tiles"] > div > dd:first-of-type')].map(
    (node) => node.textContent,
  );
const hints = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-testid="usage-tiles"] > div > dd:last-of-type')].map(
    (node) => node.textContent,
  );
const rows = (container: HTMLElement) =>
  [...container.querySelectorAll("tbody tr")].map((row) =>
    [...row.querySelectorAll("td")].map((cell) => cell.textContent),
  );

// The owner's account: a Claude subscription (no prices) and a few failed calls (no usage).
const OWNER: UsageSummary = {
  runs: 10050,
  modelCalls: 183351,
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
  costUsd: null,
  trackedTokens: 912_000_000,
  tokenCalls: 183000,
  trackedCostUsd: 0,
  costCalls: 0,
  since: "2026-10-03T08:00:00.000Z",
  models: [
    {
      provider: "anthropic",
      model: "claude-opus-5-5",
      modelCalls: 106859,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      costUsd: null,
      trackedTokens: 600_000_000,
      tokenCalls: 106800,
      trackedCostUsd: 0,
      costCalls: 0,
    },
  ],
};

describe("usageFigure", () => {
  const format = (value: number) => String(value);
  it("prefers the complete total, then what was reported, then nothing", () => {
    expect(usageFigure(5, 4, 1, 2, format)).toEqual({ kind: "value", text: "5" });
    expect(usageFigure(null, 4, 1, 2, format)).toEqual({
      kind: "partial",
      text: "4",
      covered: 1,
      calls: 2,
    });
    expect(usageFigure(null, 0, 0, 2, format)).toEqual({ kind: "none" });
    expect(usageFigure(null, undefined, undefined, 2, format)).toEqual({ kind: "none" });
  });
});

describe("UsageSettingsPanel", () => {
  it("names the block, its period, and what runs and calls are", async () => {
    const container = await render({ usage: OWNER });
    expect(container.querySelector("section")?.getAttribute("aria-labelledby")).toBe(
      "usage-activity-title",
    );
    expect(container.querySelector("#usage-activity-title")?.textContent).toBe("Activity");
    expect(container.querySelector('[data-testid="usage-since"]')?.textContent).toBe(
      "Since Oct 3, 2026",
    );
    expect(
      [...container.querySelectorAll('[data-testid="usage-tiles"] dt')].map(
        (node) => node.textContent,
      ),
    ).toEqual(["Runs", "Model calls", "Tokens", "Cost"]);
    expect(hints(container).slice(0, 2)).toEqual([
      "One run is one task you gave a bot.",
      "AI requests made during those runs.",
    ]);
  });

  it("shows reported tokens with their coverage and says why cost is missing", async () => {
    const container = await render({ usage: OWNER });
    expect(values(container)).toEqual(["10.1K", "183.4K", "912M", "Not tracked"]);
    // Counts read short; the exact figure is the hover title.
    expect(
      [...container.querySelectorAll('[data-testid="usage-tiles"] dd[title]')].map((node) =>
        node.getAttribute("title"),
      ),
    ).toEqual(["10,050", "183,351", "912,000,000"]);
    expect(hints(container).slice(2)).toEqual([
      "Reported on 99% of calls",
      "No price on these calls, as with your own key or subscription.",
    ]);
    expect(rows(container)).toEqual([
      ["claude-opus-5-5anthropic", "106.9K", "600MReported on 99% of calls", "Not tracked"],
    ]);
    expect(container.textContent).not.toContain("—");
  });

  it("gives the table a caption and column headers", async () => {
    const container = await render({ usage: OWNER });
    expect(container.querySelector("caption")?.textContent).toBe("Activity by model");
    expect(
      [...container.querySelectorAll("thead th")].map((th) => th.getAttribute("scope")),
    ).toEqual(["col", "col", "col", "col"]);
    expect(container.querySelector("table")?.parentElement?.className).toContain("overflow-x-auto");
  });

  it("stacks the tiles two by two on a phone and four across from sm", async () => {
    const container = await render({ usage: OWNER });
    const grid = container.querySelector('[data-testid="usage-tiles"]');
    expect(grid?.className).toContain("grid-cols-2");
    expect(grid?.className).toContain("sm:grid-cols-4");
  });

  it("swaps the table for one card per model on a phone", async () => {
    const container = await render({ usage: OWNER });
    const wrapper = container.querySelector("table")?.parentElement?.parentElement;
    expect(wrapper?.classList.contains("hidden")).toBe(true);
    expect(wrapper?.classList.contains("sm:block")).toBe(true);
    const cards = container.querySelector('[data-testid="usage-model-cards"]');
    expect(cards?.classList.contains("sm:hidden")).toBe(true);
    expect(cards?.getAttribute("aria-label")).toBe("Activity by model");
    expect([...(cards?.querySelectorAll("dd") ?? [])].map((node) => node.textContent)).toEqual([
      "106.9K",
      "600M",
      "Not tracked",
    ]);
  });

  it("shows placeholders while loading", async () => {
    const container = await render({ usage: null });
    expect(container.querySelector('[data-testid="usage-loading"]')).not.toBeNull();
    expect(container.querySelector("section")?.getAttribute("aria-busy")).toBe("true");
  });

  it("offers a retry when the summary fails", async () => {
    const onRetry = vi.fn();
    const container = await render({ usage: null, error: true, onRetry });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't load your activity.",
    );
    await act(async () => container.querySelector("button")?.click());
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("says there is nothing yet for a new account", async () => {
    const container = await render({
      usage: {
        runs: 0,
        modelCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        since: null,
        models: [],
      },
    });
    expect(values(container)).toEqual(["0", "0", "0", "$0.00"]);
    expect(container.querySelector('[data-testid="usage-empty"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="usage-since"]')).toBeNull();
    expect(container.querySelector("table")).toBeNull();
  });
});

describe("usage by connection", () => {
  const totals = {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    costUsd: null,
    trackedTokens: 0,
    tokenCalls: 0,
    trackedCostUsd: 0,
    costCalls: 0,
  };
  it("shows each connection's label and share of calls, removed and unrecorded ones named", async () => {
    const container = await render({
      usage: {
        ...totals,
        runs: 3,
        modelCalls: 200,
        models: [],
        connections: [
          {
            ...totals,
            credentialId: "a",
            provider: "anthropic",
            label: "Claude (Work)",
            modelCalls: 150,
          },
          { ...totals, credentialId: "gone", provider: "anthropic", label: null, modelCalls: 30 },
          { ...totals, credentialId: null, provider: "openrouter", label: null, modelCalls: 20 },
        ],
      },
    });
    const items = [...container.querySelectorAll('[data-testid="usage-connections"] li')].map(
      (item) => item.textContent,
    );
    expect(items).toEqual([
      "Claude (Work)anthropic75%150 calls",
      "anthropicRemoved connection15%30 calls",
      "openrouterIncluded AI, or calls from before connections were recorded10%20 calls",
    ]);
  });
});
