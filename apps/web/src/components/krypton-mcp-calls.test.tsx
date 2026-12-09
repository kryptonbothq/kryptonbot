// Krypton fork, November 2026: owner 2026-11-05, the open-source edition's Integrations MCP calls
// pill: this month's catalog calls, all free, and a popover with no plan, price or settings.
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values),
    i18n: { locale: "en" },
  }),
}));

const state = vi.hoisted(() => ({ calls: 0, fail: false }));

vi.mock("../lib/query/query", () => ({
  useSpaceQueries: () => ({
    mcp: {
      callsThisMonth: {
        queryOptions: () => ({
          queryKey: ["mcp", "callsThisMonth"],
          queryFn: async () => {
            if (state.fail) throw new Error("down");
            return { calls: state.calls };
          },
        }),
      },
    },
  }),
}));

const { KryptonMcpCallsPill } = await import("./krypton-mcp-calls");

const roots: Root[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  document.body.innerHTML = "";
  state.calls = 0;
  state.fail = false;
});

async function render() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <KryptonMcpCallsPill />
      </QueryClientProvider>,
    ),
  );
  return container;
}

async function pillIn(container: HTMLElement) {
  await vi.waitFor(() => {
    if (!container.querySelector('[data-testid="krypton-mcp-calls-pill"]'))
      throw new Error("no pill");
  });
  return container.querySelector<HTMLElement>('[data-testid="krypton-mcp-calls-pill"]')!;
}

it("shows this month's calls as free, compact on a phone", async () => {
  state.calls = 21_500;
  const container = await render();
  const pill = await pillIn(container);
  expect(pill.getAttribute("aria-label")).toBe(
    "MCP calls this month: 21,500, all free. Show details",
  );
  expect(pill.textContent).toContain("MCP 21,500");
  expect(pill.textContent).toContain("21.5K");
  expect(pill.textContent).toContain("Free");
});

it("opens a popover with no limit, price, plan or settings", async () => {
  state.calls = 12;
  const container = await render();
  const pill = await pillIn(container);
  await act(async () => pill.click());
  const popover = document.querySelector<HTMLElement>('[data-testid="krypton-mcp-calls-popover"]');
  expect(popover?.textContent).toContain("12 calls, all free");
  expect(popover?.textContent).toContain("no monthly limit");
  expect(popover?.textContent).not.toMatch(/plan|top up|settings|\$|included/i);
  expect(popover?.querySelectorAll("a, button")).toHaveLength(0);
});

it("shows nothing when the count cannot be read", async () => {
  state.fail = true;
  const container = await render();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(container.querySelector('[data-testid="krypton-mcp-calls-pill"]')).toBeNull();
});
