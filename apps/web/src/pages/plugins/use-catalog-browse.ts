// Modified for the Krypton fork, December 2026: GitHub entry, local programs and Krypton Cloud upsell cards.
import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@krypton/contracts";
import {
  browsablePlugins,
  buildFeaturedConnectorTiles,
  CONNECTION_CATALOG_PAGE_SIZE,
  filterConnectionCatalogItems,
  filterPluginBrands,
  filterPlugins,
  integrationCatalogsReady,
  matchesWordPrefixes,
  PLUGIN_CATEGORIES,
  pluginBrands,
} from "@krypton/core";
import {
  freeLocalPlugins,
  premiumCatalogApps,
  premiumSections,
} from "@krypton/core/krypton-catalog-source"; // Krypton fork hook
import { pluginCategoryLabel } from "@krypton/i18n/plugin-catalog";
import { useMemo, useState } from "react";
import { withoutGitHubPlugin } from "../../components/github-search"; // Krypton fork hook
import type { PluginConnections } from "./use-plugin-connections";

const NO_PLUGINS: PluginMarketplaceEntry[] = [];
export const PLUGIN_PAGE_SIZE = 24;

export type CatalogBrowse = ReturnType<typeof useCatalogBrowse>;

/**
 * The browse page's search, category, and paging, and what they pick from the app catalog and
 * the plugin marketplace.
 */
export function useCatalogBrowse({
  catalog,
  catalogLoaded,
  loadError,
  pluginCatalog,
}: {
  catalog: ConnectionCatalogItem[];
  catalogLoaded: boolean;
  loadError: string | null;
  pluginCatalog: Pick<PluginConnections["pluginCatalog"], "data" | "isSuccess">;
}) {
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(CONNECTION_CATALOG_PAGE_SIZE);
  const [category, setCategory] = useState<string | null>(null);
  const [pluginCount, setPluginCount] = useState(PLUGIN_PAGE_SIZE);

  const featuredTiles = useMemo(() => buildFeaturedConnectorTiles(catalog), [catalog]);
  const showFeatured = !query.trim();

  const visible = useMemo(
    () => (category ? [] : filterConnectionCatalogItems(catalog, query)),
    [catalog, query, category],
  );
  // Apps whose name starts with the query come before plugins; mid-word matches trail them.
  const strongMatches = showFeatured
    ? []
    : visible.filter((item) => matchesWordPrefixes(item.name, query));
  const weakMatches = showFeatured
    ? visible
    : visible.filter((item) => !matchesWordPrefixes(item.name, query));
  const rendered = weakMatches.slice(0, visibleCount);

  const feedEntries = pluginCatalog.data?.entries;
  // Krypton fork hook: GitHubSection is the one GitHub entry, so the feed's own plugin is left out.
  const catalogEntries = useMemo(
    () => withoutGitHubPlugin(feedEntries ?? NO_PLUGINS),
    [feedEntries],
  );
  // An empty managed catalog says nothing about plugins that are still loading or unavailable.
  const catalogsReady = integrationCatalogsReady({
    catalogLoaded,
    catalogFailed: !!loadError,
    pluginsLoaded: pluginCatalog.isSuccess,
    pluginsUnavailable: !!pluginCatalog.data?.unavailableRegistries.length,
  });
  const { plugins, pluginForApp } = useMemo(
    () => browsablePlugins(catalogEntries, catalog),
    [catalog, catalogEntries],
  );
  // Krypton fork hook: programs on the user's own computer get a section of their own.
  const localPrograms = useMemo(
    () => freeLocalPlugins(catalogEntries, catalog),
    [catalog, catalogEntries],
  );
  const mergedBrands = pluginBrands(catalog, pluginForApp);
  // Krypton fork hook: Krypton Cloud's apps the open-source catalog does not already connect.
  const premiumAll = useMemo(
    () => premiumCatalogApps({ plugins: catalogEntries, managedApps: catalog }),
    [catalogEntries, catalog],
  );
  const premiumCategories = premiumSections(premiumAll);
  const categories: string[] = PLUGIN_CATEGORIES.filter(
    (name) =>
      plugins.some((entry) => entry.category === name) ||
      localPrograms.some((entry) => entry.category === name) ||
      mergedBrands.some(({ entry }) => entry.category === name) ||
      premiumCategories.includes(name),
  );
  const brandMatches = filterPluginBrands(mergedBrands, query, category, pluginCategoryLabel);
  const searching = query.trim().length > 0;
  const pluginMatches = filterPlugins(
    [...plugins, ...localPrograms],
    query,
    category,
    pluginCategoryLabel,
  );
  const premium = premiumCatalogApps({ plugins: [], query, category, apps: premiumAll });

  return {
    query,
    setQuery,
    visibleCount,
    setVisibleCount,
    category,
    setCategory,
    pluginCount,
    setPluginCount,
    featuredTiles,
    showFeatured,
    visible,
    strongMatches,
    weakMatches,
    rendered,
    catalogEntries,
    catalogsReady,
    plugins,
    localPrograms,
    premium,
    pluginForApp,
    categoryLabel: pluginCategoryLabel,
    categories,
    brandMatches,
    searching,
    pluginMatches,
  };
}
