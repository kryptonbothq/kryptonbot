// Krypton fork, November 2026: the onboarding Apps step in the free edition: the open-source catalog
// connects through Integrations, and Krypton Cloud's apps are upsell cards to MCP plan sign-up.
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
    i18n: { locale: "en", _: (value: unknown) => String(value) },
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
}));
vi.mock("@krypton/chat-ui/web", () => ({
  useLinkFavicon: () => ({ icon: null, unusable: () => undefined }),
}));
vi.mock("../lib/krypton-features", () => ({
  useKryptonFeatures: () => ({ cloud: false, features: {} }),
  useKryptonClientConfig: () => ({
    cloud: false,
    loaded: true,
    onboardingSteps: true,
    cloudUrl: "https://cloud.example",
  }),
  kryptonUpgradeTarget: (_features: unknown, config: { cloudUrl: string }, plan?: string) => ({
    href: `${config.cloudUrl}/sign-up${plan ? `?plan=${plan}` : ""}`,
    external: true,
  }),
}));
vi.mock("../lib/query/query", () => ({
  useSpaceQueries: () => ({
    marketplace: {
      catalog: {
        queryOptions: () => ({
          queryKey: ["m"],
          queryFn: async () => ({
            entries: [
              {
                id: "slack",
                name: "slack",
                displayName: "Slack",
                description: "Team chat",
                keywords: [],
                category: "communication",
                logo: null,
                homepage: null,
                domains: [],
                registry: "test",
                source: "https://example.com/slack",
                installedSource: "https://example.com/slack",
                hasConnector: true,
                skillCount: 0,
              },
            ],
            unavailableRegistries: [],
            skippedEntries: 0,
          }),
        }),
      },
    },
    connections: {
      catalog: { queryOptions: () => ({ queryKey: ["c"], queryFn: async () => [] }) },
    },
  }),
}));
vi.mock("../components/krypton-marketplace", () => ({
  KryptonMarketplace: () => null,
  useKryptonPresets: () => ({ created: () => true, add: async () => undefined, loading: false }),
}));

const { KryptonOnboarding } = await import("./krypton-onboarding");

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function openStep(continues: number) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <KryptonOnboarding onDone={() => undefined} />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  for (let i = 0; i < continues; i++) {
    const next = [...host.querySelectorAll("button")].find((b) => b.textContent === "Continue")!;
    await act(async () => next.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}
const openAppsStep = () => openStep(1);

describe("KryptonOnboarding Apps step (free edition)", () => {
  it("shows the open-source catalog to connect and Krypton Cloud apps to sign up for", async () => {
    await openAppsStep();
    expect(host.querySelector('[data-testid="krypton-onboarding-apps"]')).not.toBeNull();
    const slack = host.querySelector(
      '[data-testid="krypton-catalog-section-free"] [data-testid="app-slack"]',
    )!;
    expect(slack.querySelector("a")?.getAttribute("href")).toBe("/app?integrations");
    const premium = host.querySelector('[data-testid="krypton-premium-section"]')!;
    const cloud = premium.querySelector('[data-testid="catalog-cloud_version"]')!;
    expect(cloud.getAttribute("href")).toBe("https://cloud.example/sign-up?plan=mcp");
    // Nothing on the step offers a premium app's own connect flow.
    expect(premium.textContent).not.toContain("Connect");
  });

  it("ends self-host onboarding with a skippable Try the cloud step that shows public prices", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ plans: [{ id: "pro", priceCents: 2900 }, { id: "bogus" }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await openStep(3);
    expect(host.querySelector('[data-testid="krypton-onboarding-cloud"]')).not.toBeNull();
    expect(host.textContent).toContain("Step 4 of 4");
    expect(host.querySelector('[data-testid="krypton-try-cloud"] a')?.getAttribute("href")).toBe(
      "https://cloud.example/sign-up",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://cloud.example/api/v1/krypton/plans",
      expect.objectContaining({ credentials: "omit" }),
    );
    expect(host.querySelector('[data-testid="krypton-try-cloud-price"]')?.textContent).toContain(
      "$29",
    );
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Skip")).toBe(true);
    vi.unstubAllGlobals();
  });

  it("still works without prices when Cloud is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await openStep(3);
    expect(host.querySelector('[data-testid="krypton-try-cloud"] a')).not.toBeNull();
    expect(host.querySelector('[data-testid="krypton-try-cloud-price"]')).toBeNull();
    vi.unstubAllGlobals();
  });
});
