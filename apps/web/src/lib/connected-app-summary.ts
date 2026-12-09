// Krypton fork, November 2026: one connected-apps count and icon stack for the sidebar's
// "Connect apps" badge and the Integrations header chip, read from the same cached queries.
import type {
  CapabilityInstall,
  Connection,
  ConnectionCatalogItem,
  McpServer,
  PluginMarketplaceEntry,
} from "@krypton/contracts";
import { mcpServerConnection } from "@krypton/contracts";
import {
  catalogItemKey,
  catalogWithOrganizationConnections,
  installedPluginParts,
  isCatalogItemConnected,
} from "@krypton/core";
import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { optionalCatalogFeedProbe } from "./integrations/optional-catalog-feed";
import type { SpaceQueries } from "./query/query";
import { useSpaceQueries } from "./query/query";
import { rpc } from "./query/rpc";

export type ConnectedAppMark = { key: string; name: string; logo: string | null };

export async function loadIntegrations() {
  // The catalog call reconciles connection rows, so list them after it settles.
  const catalog = rpc.connections.catalog({});
  const [items, installs, rows, catalogFeed] = await Promise.all([
    catalog,
    rpc.capabilities.list(),
    catalog.catch(() => undefined).then(() => rpc.connections.list()),
    optionalCatalogFeedProbe(rpc.capabilities.catalogSearch({ query: "" })),
  ]);
  return {
    catalog: catalogWithOrganizationConnections(items, rows),
    connections: rows,
    sources: installs.filter(
      (install) => install.kind === "mcp" || install.kind === "api" || install.kind === "graphql",
    ),
    plugins: installs.filter((install) => install.kind === "plugin"),
    catalogFeedEnabled: catalogFeed.enabled,
  };
}

/** The Integrations overlay's data: catalog, connections and installs. */
export function integrationsQueryOptions(queries: SpaceQueries) {
  return queryOptions({
    queryKey: [...queries.connections.catalog.queryKey({ input: {} }), "integrations"],
    queryFn: loadIntegrations,
  });
}

/**
 * What counts as a connected app (the user's own rows, as the API scopes them): connected catalog
 * apps, MCP servers added on their own, custom sources, and plugins that bring a connector
 * (skills live in their own dialog).
 */
export function connectedAppSummary({
  catalog,
  connections,
  servers,
  sources,
  plugins,
  entries,
}: {
  catalog: readonly ConnectionCatalogItem[];
  connections: readonly Connection[];
  servers: readonly McpServer[];
  sources: readonly CapabilityInstall[];
  plugins: readonly CapabilityInstall[];
  entries: readonly PluginMarketplaceEntry[];
}) {
  const items = catalog.filter((item) => isCatalogItemConnected(connections, item));
  const standalone = servers.filter((server) => !server.installId);
  const connectors = plugins.filter((install) =>
    installedPluginParts(install.config).includes("connector"),
  );
  // Upstream rule (clear connection states): only servers that are connected count, and a plugin
  // counts once every one of its servers is.
  const readyStandalone = standalone.filter(
    (server) => mcpServerConnection(server) === "connected",
  );
  const readyConnectors = connectors.filter((install) => {
    const own = servers.filter((server) => server.installId === install.id);
    return own.length > 0 && own.every((server) => mcpServerConnection(server) === "connected");
  });
  const marks: ConnectedAppMark[] = [
    ...items.map((item) => ({ key: catalogItemKey(item), name: item.name, logo: item.logo })),
    ...readyConnectors.map((install) => {
      const entry = entries.find((row) => row.installedSource === install.source);
      return { key: install.id, name: entry?.displayName ?? install.name, logo: entry?.logo };
    }),
    ...readyStandalone.map((server) => ({ key: server.id, name: server.name, logo: null })),
    ...sources.map((install) => ({ key: install.id, name: install.name, logo: null })),
  ].map((mark) => ({ ...mark, logo: mark.logo ?? null }));
  return {
    count: items.length + readyStandalone.length + sources.length + readyConnectors.length,
    // Everything the Manage list shows, connected or not.
    listedCount: items.length + standalone.length + sources.length + connectors.length,
    // Real artwork first; apps without any fall back to a neutral glyph, never a letter.
    marks: [...marks.filter((mark) => mark.logo), ...marks.filter((mark) => !mark.logo)].slice(
      0,
      3,
    ),
    connectedItems: items,
    standaloneServers: standalone,
    connectorInstalls: connectors,
  };
}

const NO_ROWS: never[] = [];

/** The summary from the overlay's own queries (shared cache: no extra requests once loaded). */
export function useConnectedApps({ enabled = true }: { enabled?: boolean } = {}) {
  const queries = useSpaceQueries();
  const integrations = useQuery({ ...integrationsQueryOptions(queries), enabled });
  const servers = useQuery({ ...queries.mcp.servers.list.queryOptions(), enabled });
  const pluginCatalog = useQuery(
    queries.marketplace.catalog.queryOptions({
      input: enabled ? { query: "" } : skipToken,
      staleTime: 60_000,
    }),
  );
  return connectedAppSummary({
    catalog: integrations.data?.catalog ?? NO_ROWS,
    connections: integrations.data?.connections ?? NO_ROWS,
    servers: servers.data ?? NO_ROWS,
    sources: integrations.data?.sources ?? NO_ROWS,
    plugins: integrations.data?.plugins ?? NO_ROWS,
    entries: pluginCatalog.data?.entries ?? NO_ROWS,
  });
}
