// Krypton fork, November 2026: the free edition's catalog filter and its premium display data.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginMarketplaceEntry } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import {
  catalogIconSrc,
  freeCatalogPlugins,
  freeLocalPlugins,
  isCatalogPopular,
  KRYPTON_PREMIUM_APPS,
  premiumCatalogApps,
  premiumSections,
} from "./krypton-catalog-source.js";
import { isLocalProgramSource, LOCAL_PROGRAM_ORIGIN, runsLocally } from "./integrations/plugin-catalog.js";

const plugin = (
  name: string,
  extra: Partial<PluginMarketplaceEntry> = {},
): PluginMarketplaceEntry => ({
  id: name,
  name,
  displayName: name,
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
  ...extra,
});

const ids = (apps: readonly { id: string }[]) => apps.map((app) => app.id);

describe("KRYPTON_PREMIUM_APPS", () => {
  it("carries display fields only", () => {
    expect(KRYPTON_PREMIUM_APPS.length).toBeGreaterThan(10);
    for (const app of KRYPTON_PREMIUM_APPS)
      expect(Object.keys(app).sort()).toEqual(["description", "icon", "id", "name", "section"]);
  });

  it("bundles every icon it names, so no card loads an icon from another host", () => {
    const root = join(import.meta.dirname, "../../../apps/web/public/catalog-icons");
    for (const app of KRYPTON_PREMIUM_APPS) {
      if (!app.icon) continue;
      expect(app.icon).toMatch(/^[\w./-]+$/);
      expect(existsSync(join(root, app.icon)), app.icon).toBe(true);
      expect(catalogIconSrc(app)).toBe(`/catalog-icons/${app.icon}`);
    }
  });

  it("names no address to call", () => {
    const text = readFileSync(
      join(import.meta.dirname, "krypton-catalog-premium.generated.ts"),
      "utf8",
    );
    expect(text).not.toMatch(/https?:\/\//);
  });

  it("leaves out apps the free edition must not show as available on Cloud", () => {
    // WooCommerce runs on the merchant's own store; Coming soon apps cannot be bought yet.
    expect(ids(KRYPTON_PREMIUM_APPS)).not.toContain("woocommerce");
    expect(ids(KRYPTON_PREMIUM_APPS)).not.toContain("tiktok-ads");
  });
});

describe("premiumCatalogApps", () => {
  it("leads with the popular apps", () => {
    const first = premiumCatalogApps({ plugins: [] }).slice(0, 3);
    // Mailbux is no premium card here: it connects in Integrations in this edition.
    expect(ids(first)).toEqual(["google-ads", "meta-ads", "polymarket"]);
    expect(first.every((app) => isCatalogPopular(app.id))).toBe(true);
  });

  it("drops a vendor the open-source catalog already connects", () => {
    const all = ids(premiumCatalogApps({ plugins: [] }));
    expect(all).toContain("canva");
    const withPlugin = ids(premiumCatalogApps({ plugins: [plugin("canva")] }));
    expect(withPlugin).not.toContain("canva");
  });

  it("matches a plugin by alias and a managed app by name", () => {
    const aliasTarget = KRYPTON_PREMIUM_APPS.find((app) => app.id === "jira");
    if (aliasTarget)
      expect(ids(premiumCatalogApps({ plugins: [plugin("atlassian")] }))).not.toContain("jira");
    const managed = [{ name: "Canva", slug: "canva-managed" }];
    expect(ids(premiumCatalogApps({ plugins: [], managedApps: managed }))).not.toContain("canva");
  });

  it("keeps a vendor whose plugin is only a skill pack", () => {
    const skills = plugin("canva", { hasConnector: false, skillCount: 3 });
    expect(ids(premiumCatalogApps({ plugins: [skills] }))).toContain("canva");
  });

  it("filters by search and category", () => {
    expect(ids(premiumCatalogApps({ plugins: [], query: "meta ads" }))).toEqual(["meta-ads"]);
    const marketing = premiumCatalogApps({ plugins: [], category: "marketing" });
    expect(ids(marketing)).toContain("google-ads");
    expect(marketing.every((app) => app.section === "marketing")).toBe(true);
    const other = premiumCatalogApps({ plugins: [], category: "other" });
    expect(other.every((app) => app.section === null)).toBe(true);
  });

  it("lists the sections that have a card", () => {
    expect(premiumSections(KRYPTON_PREMIUM_APPS)).toContain("marketing");
    expect(premiumSections([])).toEqual([]);
  });
});

describe("curated sign-in vendors", () => {
  const vendors = [
    "linear",
    "atlassian",
    "paypal",
    "monday",
    "dropbox",
    "clickup",
    "miro",
    "webflow",
  ];

  it("show as display-only cards", () => {
    const listed = ids(premiumCatalogApps({ plugins: [] }));
    for (const vendor of vendors) expect(listed).toContain(vendor);
  });

  it("stay connectable when the open-source catalog already lists the vendor", () => {
    // Notion is an upstream featured connector, so it is never a locked card.
    expect(ids(premiumCatalogApps({ plugins: [] }))).not.toContain("notion");
    const managed = [{ name: "Linear", slug: "linear" }];
    expect(ids(premiumCatalogApps({ plugins: [], managedApps: managed }))).not.toContain("linear");
    expect(ids(premiumCatalogApps({ plugins: [plugin("linear")] }))).not.toContain("linear");
    expect(ids(premiumCatalogApps({ plugins: [plugin("atlassian")] }))).not.toContain("atlassian");
  });
});

describe("freeCatalogPlugins", () => {
  it("lists plugins that connect something, minus managed brands", () => {
    const plugins = [
      plugin("slack"),
      plugin("skills-only", { hasConnector: false }),
      plugin("notion"),
    ];
    expect(ids(freeCatalogPlugins(plugins))).toEqual(["slack", "notion"]);
    expect(ids(freeCatalogPlugins(plugins, [{ name: "Notion", slug: "notion" }]))).toEqual([
      "slack",
    ]);
  });
});

describe("local programs", () => {
  const plugins = [
    plugin("slack"),
    plugin("shopify-dev", { hasConnector: false, local: true }),
    plugin("mixed", { hasConnector: true, local: true }),
    plugin("skills-only", { hasConnector: false }),
    plugin("notion", { hasConnector: false, local: true }),
  ];

  it("lists plugins whose only connector is a program on the computer", () => {
    expect(ids(freeLocalPlugins(plugins))).toEqual(["shopify-dev", "notion"]);
    expect(ids(freeLocalPlugins(plugins, [{ name: "Notion", slug: "notion" }]))).toEqual([
      "shopify-dev",
    ]);
  });

  it("keeps them out of the connectable list and does not cover a premium app", () => {
    expect(ids(freeCatalogPlugins(plugins))).toEqual(["slack", "mixed"]);
    const shopify = KRYPTON_PREMIUM_APPS.find((app) => app.id === "shopify");
    if (shopify) expect(ids(premiumCatalogApps({ plugins }))).toContain("shopify");
  });

  it("knows the address of a built-in program", () => {
    expect(isLocalProgramSource(`${LOCAL_PROGRAM_ORIGIN}shopify-dev`)).toBe(true);
    expect(isLocalProgramSource("https://github.com/example/shopify-dev")).toBe(false);
    expect(runsLocally({ local: true, hasConnector: false })).toBe(true);
    expect(runsLocally({ local: true, hasConnector: true })).toBe(false);
    expect(runsLocally({ hasConnector: false })).toBe(false);
  });
});
