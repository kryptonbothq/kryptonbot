// Krypton fork, November 2026: Settings, Logs panel.
// @vitest-environment jsdom
import type { Bot, UsageLog } from "@krypton/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => `${text}${values[index - 1] ?? ""}${part}`),
    i18n: { locale: "en" },
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const logs = vi.fn();
const detail = vi.fn();
vi.mock("../lib/query/query", () => ({
  useSpaceQueries: () => ({
    usage: {
      summary: {
        queryOptions: () => ({
          queryKey: ["summary"],
          queryFn: async () => ({
            models: [
              {
                provider: "openrouter",
                model: "deepseek/deepseek-v4.1-flash-1017",
              },
            ],
          }),
        }),
      },
      logs: {
        infiniteOptions: (options: {
          input: (cursor: string | undefined) => unknown;
          getNextPageParam: (page: unknown) => unknown;
          initialPageParam: unknown;
        }) => ({
          queryKey: ["logs"],
          queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
            logs(options.input(pageParam)),
          ...options,
        }),
      },
      logDetail: {
        queryOptions: ({ input }: { input: { id: string } }) => ({
          queryKey: ["detail", input.id],
          queryFn: () => detail(input),
        }),
      },
    },
    bots: {
      list: {
        queryOptions: () => ({
          queryKey: ["bots"],
          queryFn: async () => [{ id: "bot-1", name: "Scout" } as Bot],
        }),
      },
    },
  }),
}));

import { callStatus, formatLatency, UsageLogsPanel } from "./usage-logs";

let cleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function render() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <UsageLogsPanel />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  cleanup = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return container;
}

const log = (id: string, extra: Partial<UsageLog> = {}): UsageLog => ({
  id,
  createdAt: "2026-11-01T10:00:00.000Z",
  botId: "bot-1",
  runId: "run-1",
  provider: "openrouter",
  model: "deepseek/deepseek-v4.1-flash-1017",
  operationKind: "answer",
  inputTokens: 1200,
  outputTokens: 80,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  reasoningTokens: null,
  totalTokens: 1280,
  costUsd: 0.00042,
  latencyMs: 1500,
  finishReason: "stop",
  viaDeploymentKey: false,
  creditsUsd: null,
  ...extra,
});

describe("helpers", () => {
  it("reads how a call ended, and says nothing when it was not recorded", () => {
    expect(callStatus("stop")).toBe("ok");
    expect(callStatus("toolUse")).toBe("ok");
    expect(callStatus("error")).toBe("failed");
    expect(callStatus("aborted")).toBe("cancelled");
    expect(callStatus(null)).toBeNull();
  });
  it("formats latency", () => {
    expect(formatLatency(340)).toBe("340 ms");
    expect(formatLatency(1500)).toBe("1.5 s");
    expect(formatLatency(12_000)).toBe("12 s");
    expect(formatLatency(null)).toBeNull();
  });
});

describe("UsageLogsPanel", () => {
  it("says so when nothing was recorded", async () => {
    logs.mockResolvedValue({ items: [], nextCursor: null });
    const container = await render();
    expect(container.querySelector('[data-testid="usage-logs-empty"]')?.textContent).toBe(
      "No model calls yet.",
    );
  });

  it("lists calls and loads more by cursor", async () => {
    logs.mockImplementation(async (input: { cursor?: string }) =>
      input.cursor
        ? { items: [log("b")], nextCursor: null }
        : { items: [log("a")], nextCursor: "next" },
    );
    const container = await render();
    expect(container.querySelectorAll('[data-testid="usage-log-row"]')).toHaveLength(1);
    expect(container.querySelector("tbody a")).toBeNull();
    expect(container.querySelector("tbody")?.textContent).toContain("Scout");
    expect(container.querySelector("tbody")?.textContent).toContain("$0.00042");
    const more = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Load more",
    );
    await act(async () => more?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(container.querySelectorAll('[data-testid="usage-log-row"]')).toHaveLength(2);
    expect(logs).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "next" }));
  });

  it("opens the drawer from anywhere on the row", async () => {
    logs.mockResolvedValue({ items: [log("a")], nextCursor: null });
    detail.mockRejectedValue(new Error("down"));
    const container = await render();
    await act(async () =>
      container
        .querySelector<HTMLElement>('[data-testid="usage-log-row"] td:nth-child(5)')
        ?.click(),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const drawer = document.querySelector('[data-testid="usage-log-drawer"]');
    expect(drawer?.querySelector('[role="alert"]')?.textContent).toBe("Could not load");
  });

  it("opens the drawer with the breakdown and a link to the chat", async () => {
    logs.mockResolvedValue({
      items: [log("a", { cacheReadTokens: 900 })],
      nextCursor: null,
    });
    detail.mockResolvedValue({
      ...log("a", { cacheReadTokens: 900 }),
      providerRequestId: "gen-abc",
      cacheWrite1hTokens: null,
      costSource: null,
      usageSource: null,
      upstream: {
        provider: "DeepInfra",
        latencyMs: 1400,
        finishReason: "stop",
      },
    });
    const container = await render();
    await act(async () => container.querySelector<HTMLButtonElement>("tbody button")?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const drawer = document.querySelector('[data-testid="usage-log-drawer"]');
    expect(drawer?.textContent).toContain("gen-abc");
    expect(drawer?.textContent).toContain("DeepInfra");
    expect(drawer?.textContent).toContain("900");
    expect(drawer?.querySelector<HTMLAnchorElement>('a[href="/app/bot-1"]')).not.toBeNull();
  });
});
