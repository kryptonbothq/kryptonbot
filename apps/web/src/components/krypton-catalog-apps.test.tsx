// Krypton fork, November 2026: the free edition's catalog cards. Open-source apps link to
// Integrations to connect; Krypton Cloud apps are display-only with "Cloud version" to MCP sign-up.
// @vitest-environment jsdom
import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@krypton/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KryptonCatalogApps, KryptonPremiumSection, SECTION_PREVIEW } from "./krypton-catalog-apps";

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
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const plugin = (name: string): PluginMarketplaceEntry => ({
  id: name,
  name,
  displayName: name[0]!.toUpperCase() + name.slice(1),
  description: `${name} plugin`,
  keywords: [],
  category: null,
  logo: null,
  homepage: null,
  domains: [],
  registry: "test",
  source: `https://example.com/${name}`,
  installedSource: `https://example.com/${name}`,
  hasConnector: true,
  skillCount: 0,
});

const upgrade = { href: "https://cloud.example/sign-up?plan=mcp", external: true };

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function render(node: ReactNode) {
  await act(async () => root.render(<MemoryRouter>{node}</MemoryRouter>));
}

describe("KryptonCatalogApps", () => {
  it("lists open-source apps with Connect and Krypton Cloud apps with Cloud version", async () => {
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
    await render(
      <KryptonCatalogApps upgrade={upgrade} plugins={[plugin("canva")]} managedApps={managed} />,
    );
    const free = host.querySelector('[data-testid="krypton-catalog-section-free"]')!;
    const canva = free.querySelector('[data-testid="app-canva"]')!;
    const connect = canva.querySelector("a")!;
    expect(connect.textContent).toBe("Connect");
    expect(connect.getAttribute("href")).toBe("/app?integrations");
    expect(free.querySelector('[data-testid="app-linear"]')).not.toBeNull();

    const premium = host.querySelector('[data-testid="krypton-premium-section"]')!;
    // The open-source plugin and the managed app win over the Cloud cards of the same brand.
    expect(premium.querySelector('[data-testid="app-canva"]')).toBeNull();
    expect(premium.querySelector('[data-testid="app-linear"]')).toBeNull();
    const ads = premium.querySelector('[data-testid="app-google-ads"]')!;
    expect(ads.getAttribute("data-premium")).toBe("true");
    expect(ads.textContent).toContain("Popular");
    expect(ads.textContent).not.toContain("Connect");
    const link = ads.querySelector('[data-testid="catalog-cloud_version"]')!;
    expect(link.textContent).toBe("Cloud version");
    expect(link.getAttribute("href")).toBe(upgrade.href);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("lists programs on the computer in their own section with Add, never as Connect", async () => {
    const shopifyDev = {
      ...plugin("shopify-dev"),
      hasConnector: false,
      local: true,
      description: "A developer tool",
    };
    await render(
      <KryptonCatalogApps
        upgrade={upgrade}
        plugins={[plugin("canva"), shopifyDev]}
        managedApps={[]}
      />,
    );
    const local = host.querySelector('[data-testid="krypton-catalog-section-local"]')!;
    const row = local.querySelector('[data-testid="app-shopify-dev"]')!;
    expect(row.textContent).toContain("A developer tool");
    expect(row.querySelector("a")!.textContent).toBe("Add");
    expect(row.querySelector("a")!.getAttribute("href")).toBe("/app?integrations");
    // The connectable list does not repeat it.
    const free = host.querySelector('[data-testid="krypton-catalog-section-free"]')!;
    expect(free.querySelector('[data-testid="app-shopify-dev"]')).toBeNull();
  });

  it("shows no local section when no program is listed", async () => {
    await render(
      <KryptonCatalogApps upgrade={upgrade} plugins={[plugin("canva")]} managedApps={[]} />,
    );
    expect(host.querySelector('[data-testid="krypton-catalog-section-local"]')).toBeNull();
  });

  it("loads premium icons from this server only", async () => {
    await render(<KryptonCatalogApps upgrade={upgrade} plugins={[]} managedApps={[]} />);
    const images = [...host.querySelectorAll("img")];
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image.getAttribute("src")).toMatch(/^\/catalog-icons\//);
  });
});

describe("KryptonPremiumSection", () => {
  it("previews a few cards and shows the rest on request", async () => {
    const apps = Array.from({ length: SECTION_PREVIEW + 2 }, (_, index) => ({
      id: `app-${index}`,
      name: `App ${index}`,
      description: "Does things",
      section: null,
      icon: null,
    }));
    await render(<KryptonPremiumSection apps={apps} upgrade={upgrade} />);
    expect(host.querySelectorAll('[data-premium="true"]')).toHaveLength(SECTION_PREVIEW);
    const toggle = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith("Show all"),
    )!;
    await act(async () => toggle.click());
    expect(host.querySelectorAll('[data-premium="true"]')).toHaveLength(SECTION_PREVIEW + 2);
  });

  it("renders nothing when no app matches", async () => {
    await render(<KryptonPremiumSection apps={[]} upgrade={upgrade} />);
    expect(host.querySelector('[data-testid="krypton-premium-section"]')).toBeNull();
  });

  it("links Cloud version inside the app on Cloud", async () => {
    const apps = [{ id: "x", name: "X", description: "Posts", section: null, icon: null }];
    await render(
      <KryptonPremiumSection
        apps={apps}
        upgrade={{ href: "/app?settings=billing", external: false }}
        collapsed={false}
      />,
    );
    const link = host.querySelector('[data-testid="catalog-cloud_version"]')!;
    expect(link.getAttribute("href")).toBe("/app?settings=billing");
    expect(link.getAttribute("target")).toBeNull();
  });
});
