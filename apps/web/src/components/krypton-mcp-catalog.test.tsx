// Krypton fork, November 2026: Settings > MCP catalog in the open-source edition: search, category
// chips, Load more, Connect opens Integrations. Only open-source apps list; no Krypton Cloud cards.
// @vitest-environment jsdom
import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@krypton/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KryptonMcpCatalog, MCP_CATALOG_PAGE } from "./krypton-mcp-catalog";

vi.mock("../lib/query/query", () => ({
  useSpaceQueries: () => ({
    marketplace: { catalog: { queryOptions: () => ({ queryKey: ["p"], queryFn: vi.fn() }) } },
    connections: { catalog: { queryOptions: () => ({ queryKey: ["c"], queryFn: vi.fn() }) } },
  }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined, isPending: false }),
}));
vi.mock("@krypton/chat-ui/web", () => ({
  useLinkFavicon: () => ({ icon: null, unusable: vi.fn() }),
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
    i18n: { locale: "en" },
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const plugin = (name: string, category: string | null = null): PluginMarketplaceEntry => ({
  id: name,
  name,
  displayName: name[0]!.toUpperCase() + name.slice(1),
  description: `${name} plugin`,
  keywords: [],
  category,
  logo: null,
  homepage: null,
  domains: [],
  registry: "test",
  source: `https://example.com/${name}`,
  installedSource: `https://example.com/${name}`,
  hasConnector: true,
  skillCount: 0,
});
const plugins = Array.from({ length: 30 }, (_, index) => plugin(`zapp${index}`));
const managed: ConnectionCatalogItem[] = [
  {
    connectorId: "c1",
    slug: "linear",
    name: "Linear",
    logo: null,
    connected: false,
    noAuth: false,
  },
];

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const render = () =>
  act(async () =>
    root.render(
      <MemoryRouter>
        <KryptonMcpCatalog plugins={plugins} managedApps={managed} />
      </MemoryRouter>,
    ),
  );
const cards = () => host.querySelectorAll('[data-testid="mcp-catalog-list"] > li');
const more = () => host.querySelector<HTMLButtonElement>('[data-testid="mcp-catalog-more"]');
async function type(value: string) {
  const input = host.querySelector<HTMLInputElement>('[data-testid="mcp-catalog-search"]')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("KryptonMcpCatalog (free)", () => {
  it("pages the open-source apps with Load more, Connect opens Integrations, no cloud cards", async () => {
    await render();
    // 30 plugins + Linear + WooCommerce.
    expect(host.textContent).toContain("32 apps your bots can use");
    expect(cards()).toHaveLength(MCP_CATALOG_PAGE);
    while (more()) await act(async () => more()!.click());
    expect(cards()).toHaveLength(32);
    expect(host.querySelector('[data-premium="true"]')).toBeNull();
    const connect = host.querySelector<HTMLAnchorElement>('[data-testid="app-linear"] a');
    expect(connect?.getAttribute("href")).toBe("/app?integrations");
  });

  it("searches, resets to the first page, and clears from the empty state", async () => {
    await render();
    await act(async () => more()!.click());
    await type("linear");
    expect([...cards()].map((card) => card.getAttribute("data-testid"))).toEqual(["app-linear"]);
    await type("zzzz-no-app");
    expect(host.textContent).toContain("No apps match your search.");
    const clear = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Clear search",
    );
    await act(async () => clear!.click());
    expect(cards()).toHaveLength(MCP_CATALOG_PAGE);
  });

  it("filters by category chip as one radio group", async () => {
    await render();
    const group = host.querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute("aria-label")).toBe("Categories");
    const chips = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const sales = chips.find((chip) => chip.textContent === "Sales & CRM")!;
    await act(async () => sales.click());
    expect(sales.getAttribute("aria-checked")).toBe("true");
    expect([...cards()].map((card) => card.getAttribute("data-testid"))).toContain(
      "app-woocommerce",
    );
    expect(cards().length).toBeLessThan(32);
  });
});
