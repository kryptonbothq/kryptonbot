// Added for the Krypton fork, November 2026: the free edition's catalog (owner 2026-11-01): the
// open-source catalog connects with no limits, and Krypton Cloud's premium apps show as upsell cards
// only (name, description, icon). Integrations and the onboarding Apps step share this one filter, so
// both list the same cards. Premium cards carry no connect code: their button opens Krypton Cloud
// sign-up on the MCP plan. Icons are bundled with the web app (apps/web/public/catalog-icons).
import type { PluginMarketplaceEntry } from "@krypton/contracts";
import { KRYPTON_PREMIUM_APPS } from "./krypton-catalog-premium.generated.js";
import type { PluginCategory } from "./integrations/plugin-catalog.js";
import { managedAppFor, PLUGIN_CATEGORIES, runsLocally } from "./integrations/plugin-catalog.js";

/** A Krypton Cloud app as the free edition shows it: display fields only. */
export type KryptonPremiumApp = {
  id: string;
  name: string;
  description: string;
  /** A plugin category, or null for More. */
  section: string | null;
  /** A file under KRYPTON_CATALOG_LOCAL_ICONS, or null for a lettered tile. */
  icon: string | null;
};

export { KRYPTON_PREMIUM_APPS };

/** Where the web app serves the bundled catalog icons. */
export const KRYPTON_CATALOG_LOCAL_ICONS = "/catalog-icons";

export const catalogIconSrc = (app: Pick<KryptonPremiumApp, "icon">): string | null =>
  app.icon ? `${KRYPTON_CATALOG_LOCAL_ICONS}/${app.icon}` : null;

/**
 * The one ordering rule over the catalog: below 0 comes first. Google Ads, Meta Ads, Polymarket and
 * Mailbux lead in that order and carry a "Popular" badge (owner 2026-10-31).
 */
export const CATALOG_PRIORITY: Readonly<Record<string, number>> = {
  "google-ads": -4,
  "meta-ads": -3,
  polymarket: -2,
  mailbux: -1,
};
export const catalogPriority = (id: string): number =>
  Object.hasOwn(CATALOG_PRIORITY, id) ? (CATALOG_PRIORITY[id] ?? 0) : 0;
export const isCatalogPopular = (id: string): boolean => catalogPriority(id) < 0;

/** Registry plugin names that differ from the premium app id of the same vendor. */
const PLUGIN_APP_ALIASES: Readonly<Record<string, string>> = {
  exa: "exa-ai",
  calcom: "cal",
  "posthog-mcp": "posthog",
  outlook: "microsoft-outlook",
  "outlook-calendar": "microsoft-calendar",
  onedrive: "microsoft-onedrive",
  sharepoint: "share-point",
  teams: "microsoft-teams",
  elevenlabs: "eleven-labs",
  "tiktok-for-business": "tiktok-ads",
  atlassian: "jira",
};

const brandKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

type ManagedApp = { name: string; slug: string };

/**
 * The open-source catalog's plugins to list: ones that connect something, minus plugins for an
 * upstream managed app (that app's own tile lists the brand).
 */
export function freeCatalogPlugins(
  plugins: readonly PluginMarketplaceEntry[],
  managedApps: readonly ManagedApp[] = [],
): PluginMarketplaceEntry[] {
  return plugins.filter((entry) => entry.hasConnector && !managedAppFor(entry, managedApps));
}

/** The open-source catalog's local programs: listed in their own section, free, never metered. */
export function freeLocalPlugins(
  plugins: readonly PluginMarketplaceEntry[],
  managedApps: readonly ManagedApp[] = [],
): PluginMarketplaceEntry[] {
  return plugins.filter((entry) => runsLocally(entry) && !managedAppFor(entry, managedApps));
}

/**
 * Premium apps to show as upsell cards: every Krypton Cloud app whose vendor the free catalog does
 * not already connect (a plugin or managed app of the same brand wins), in catalog order, filtered
 * by a search query and a category (OTHER for apps with no section).
 */
export function premiumCatalogApps({
  plugins,
  managedApps = [],
  query = "",
  category = null,
  apps = KRYPTON_PREMIUM_APPS,
}: {
  plugins: readonly PluginMarketplaceEntry[];
  managedApps?: readonly ManagedApp[];
  query?: string;
  category?: string | null;
  apps?: readonly KryptonPremiumApp[];
}): KryptonPremiumApp[] {
  const covered = new Set<string>();
  for (const entry of plugins) {
    if (!entry.hasConnector) continue;
    covered.add(brandKey(entry.name));
    covered.add(brandKey(entry.displayName));
    const alias = PLUGIN_APP_ALIASES[entry.name];
    if (alias) covered.add(brandKey(alias));
  }
  for (const app of managedApps) {
    covered.add(brandKey(app.name));
    covered.add(brandKey(app.slug));
  }
  const needle = query.trim().toLocaleLowerCase();
  const sections = new Set<string>(PLUGIN_CATEGORIES);
  const listed = apps.filter((app) => {
    if (covered.has(brandKey(app.id)) || covered.has(brandKey(app.name))) return false;
    if (category) {
      const section = app.section && sections.has(app.section) ? app.section : "other";
      if (section !== category) return false;
    }
    return !needle || `${app.name} ${app.description}`.toLocaleLowerCase().includes(needle);
  });
  return [...listed].sort((a, b) => catalogPriority(a.id) - catalogPriority(b.id));
}

/** Premium apps' sections that have a card, for the category chips. */
export const premiumSections = (apps: readonly KryptonPremiumApp[]): PluginCategory[] =>
  PLUGIN_CATEGORIES.filter((name) => apps.some((app) => app.section === name));

/** Every link to an app vendor's site, docs or source: a new tab, no ranking credit, no opener, no referrer. */
export const VENDOR_LINK_ATTRS = { target: "_blank", rel: "nofollow noopener noreferrer" } as const;
