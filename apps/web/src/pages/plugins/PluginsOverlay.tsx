// Modified for the Krypton fork, October 2026: application identity and runtime namespace; Krypton Cloud apps as upsell cards after the open-source plugins (November 2026).
// Modified for the Krypton fork, November 2026: MCP calls pill before the connected chip.

import type {
  CapabilityInstall,
  Connection,
  ConnectionCatalogItem,
  IntegrationCatalogResult,
  IntegrationCatalogSurface,
  PluginMarketplaceEntry,
} from "@krypton/contracts";
import {
  CONNECTION_LABEL_MAX_LENGTH,
  MCP_OAUTH_CLIENT_REQUIRED,
  PluginPreviewSchema,
  SUBMIT_PLUGIN_URL,
} from "@krypton/contracts";
import type {
  CatalogConnectionTarget,
  ConnectionOwnerChoice,
  PluginCategory,
} from "@krypton/core";
import {
  appToolLabel,
  buildFeaturedConnectorTiles,
  connectedAppMarks,
  CONNECTION_CATALOG_PAGE_SIZE,
  catalogConnectionBegin,
  catalogItemAccounts,
  catalogItemKey,
  connectCatalogItem,
  connectionSharingOrganization,
  customMcpServerInput,
  filterConnectionCatalogItems,
  installedPluginSelection,
  isCatalogItemConnected,
  isRecommendedPlugin,
  managedAppFor,
  matchesPluginQuery,
  matchesWordPrefixes,
  organizationOfSpace,
  OTHER_PLUGINS,
  PLUGIN_CATEGORIES,
  runsLocally,
} from "@krypton/core";
import { premiumCatalogApps, premiumSections } from "@krypton/core/krypton-catalog-source"; // Krypton fork hook
import { fetchFresh, writeSaved } from "@krypton/core/query";
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Disclosure,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  Spinner,
} from "@krypton/ui-web";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, ChevronDown, ChevronLeft, Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { GitHubSection } from "../../components/github-connect"; // Krypton fork hook
import { withoutGitHubPlugin } from "../../components/github-search"; // Krypton fork hook
import { ConnectionOwnerPicker } from "../../components/integrations/connection-owner-picker";
import { ConnectedAppsChip } from "../../components/integrations/connected-apps-chip"; // Krypton fork hook
import { IntegrationSetup } from "../../components/integrations/IntegrationSetup";
import { McpRedirectUriField } from "../../components/integrations/McpOAuthClientSetup";
import type {
  ManagedAppLink,
  PluginSelection,
} from "../../components/integrations/plugin-marketplace";
import {
  mcpServerReady,
  PluginDetail,
  PluginLogo,
  PluginRow,
  pluginSelection,
  ROW_HOVER,
} from "../../components/integrations/plugin-marketplace";
import {
  AvailabilityControl,
  AvailabilityLabel,
  reachesOtherSpaces,
  useOwnSpaces,
} from "../../components/integrations/space-availability";
import { KryptonPremiumSection } from "../../components/krypton-catalog-apps"; // Krypton fork hook
import { KryptonMcpCallsPill } from "../../components/krypton-mcp-calls"; // Krypton fork hook
import { LimrunSection } from "../../components/limrun-connect"; // Krypton fork hook
import { MailbuxSection } from "../../components/mailbux-section";
import { McpSignInWaiting } from "../../components/mcp-sign-in-waiting"; // Krypton fork hook
import { WooCommerceSection } from "../../components/woocommerce-connect"; // Krypton fork hook
import {
  connectedAppSummary,
  integrationsQueryOptions,
  loadIntegrations,
} from "../../lib/connected-app-summary"; // Krypton fork hook
import { openConnectWindow } from "../../lib/desktop-connect"; // Krypton fork hook
import { connectMcpOauth, mcpOAuthRedirectUri } from "../../lib/integrations/mcp-connect";
import {
  kryptonUpgradeTarget,
  useKryptonClientConfig,
  useKryptonFeatures,
} from "../../lib/krypton-features"; // Krypton fork hook
import { useSpaceQueries } from "../../lib/query/query";
import { rpc } from "../../lib/query/rpc";
import { useBoundSpaceId } from "../../lib/query/space-rpc";
import { errorCode, errorText } from "../../lib/query/user-error";
import { useOrganizations } from "../../lib/spaces/organizations";

function ConnectorIcon({ name, logo }: { name: string; logo?: string | null }) {
  return logo ? (
    <img
      src={logo}
      alt=""
      loading="lazy"
      decoding="async"
      className="h-9 w-9 shrink-0 rounded-xl bg-accent object-contain"
    />
  ) : (
    <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent text-body font-semibold text-foreground">
      {Array.from(name)[0]}
    </div>
  );
}

/** Leads from an app's tools to messaging the bot from that app. */
function ChatAppLink({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      onClick={onOpen}
    >
      <Trans>Chat from {name}</Trans>
    </button>
  );
}

type SourceKind = "treg" | "executor" | "mcp" | "api" | "graphql";
type OverlayView = "browse" | "manage" | "github" | "source" | "browseMcp" | "domain";

const NO_CATALOG: ConnectionCatalogItem[] = [];
const NO_CONNECTIONS: Connection[] = [];
const NO_SOURCES: CapabilityInstall[] = [];
const NO_PLUGINS: PluginMarketplaceEntry[] = [];
const SECTION_SIZE = 6;
const CHIP_COUNT = 6;
const PLUGIN_PAGE_SIZE = 24;

function markConnected(
  items: ConnectionCatalogItem[],
  connectorId: string,
  slug: string,
  connected: boolean,
) {
  return items.map((entry) =>
    entry.connectorId === connectorId && entry.slug === slug ? { ...entry, connected } : entry,
  );
}

export function PluginsOverlay({
  onConnectedAppsChange,
  onClose,
  onOpenMcp,
  onOpenMessaging,
  activeBotId,
  initialQuery = "",
  initialAppName,
}: {
  onConnectedAppsChange?: (apps: ReturnType<typeof connectedAppMarks>) => void;
  onClose: () => void;
  onOpenMcp?: () => void;
  onOpenMessaging?: () => void;
  activeBotId?: string;
  /** Onboarding opens Integrations on the app whose Connect was pressed. */
  initialQuery?: string;
  /** Onboarding opens straight on this app's page (its name). */
  initialAppName?: string;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState(initialQuery);
  const [visibleCount, setVisibleCount] = useState(CONNECTION_CATALOG_PAGE_SIZE);
  // Only accounts whose label is being edited; the rest follow the saved name.
  const [labelDrafts, setLabelDrafts] = useState<Record<string, string>>({});
  const [sourceKind, setSourceKind] = useState<SourceKind | null>(null);
  const [sourceName, setSourceName] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [credential, setCredential] = useState("");
  const [authType, setAuthType] = useState<"none" | "bearer" | "header" | "oauth">("bearer");
  const [authName, setAuthName] = useState("x-api-key");
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [oauthClientOpen, setOauthClientOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [confirmingSource, setConfirmingSource] = useState<string | null>(null);
  const [owner, setOwner] = useState<ConnectionOwnerChoice>("me");
  const boundSpaceId = useBoundSpaceId();
  const { organizations, activeOrganizationId } = useOrganizations();
  const organizationName = connectionSharingOrganization(
    boundSpaceId
      ? organizationOfSpace(organizations, boundSpaceId)
      : organizations.find(({ id }) => id === activeOrganizationId),
  );
  const spaceCount = useOwnSpaces().length;
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [sourceHint, setSourceHint] = useState<string | null>(null);
  const [catalogFeedQuery, setCatalogFeedQuery] = useState("");
  const [catalogFeedResults, setCatalogFeedResults] = useState<IntegrationCatalogResult[]>([]);
  const [catalogFeedError, setCatalogFeedError] = useState<string | null>(null);
  const [catalogFeedPending, setCatalogFeedPending] = useState(false);
  const [catalogFeedSearched, setCatalogFeedSearched] = useState(false);
  const sourceAction = useRef(0);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [view, setView] = useState<OverlayView>("browse");
  // Where a source form returns: the domain search that prefilled it, or browse.
  const [sourceBack, setSourceBack] = useState<OverlayView>("browse");
  const [plugin, setPlugin] = useState<PluginSelection | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [pluginCount, setPluginCount] = useState(PLUGIN_PAGE_SIZE);
  const [gitSource, setGitSource] = useState("");
  const [detailKey, setDetailKey] = useState<{
    connectorId: string;
    slug: string;
  } | null>(null);
  const connectionAttempt = useRef<AbortController | null>(null);
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  // Krypton fork hook: Krypton Cloud cards open MCP plan sign-up.
  const clientConfig = useKryptonClientConfig();
  const premiumUpgrade = kryptonUpgradeTarget(useKryptonFeatures(), clientConfig, "mcp");
  // Krypton fork: Submit a plugin goes to the Discord #submit-plugin channel, else the community
  // link the sidebar menu uses, else the guide.
  const submitPluginUrl =
    clientConfig.submitPluginUrl ?? clientConfig.supportUrl ?? SUBMIT_PLUGIN_URL;
  const mcpOptions = queries.mcp.servers.list.queryOptions();
  const mcpQuery = useQuery(mcpOptions);
  const mcpServers = mcpQuery.data ?? [];
  const mcpError = mcpQuery.error ? errorText(mcpQuery.error, t`Could not load MCP servers`) : null;
  // Krypton fork hook: shared with the sidebar's connected count (lib/connected-app-summary.ts).
  const integrationsOptions = integrationsQueryOptions(queries);
  const integrations = useQuery(integrationsOptions);
  const catalogLoaded = integrations.data !== undefined;
  const loading = !catalogLoaded && integrations.isFetching;
  const catalog = integrations.data?.catalog ?? NO_CATALOG;
  const connections = integrations.data?.connections ?? NO_CONNECTIONS;
  const sources = integrations.data?.sources ?? NO_SOURCES;
  const pluginInstalls = integrations.data?.plugins ?? NO_SOURCES;
  const pluginCatalog = useQuery(
    queries.marketplace.catalog.queryOptions({ input: { query: "" }, staleTime: 60_000 }),
  );
  const assignmentsQuery = useQuery(
    queries.mcp.assignments.list.queryOptions({
      input: activeBotId ? { botId: activeBotId } : skipToken,
    }),
  );
  const assigned = useMemo(
    () => new Set((assignmentsQuery.data ?? []).map((row) => row.serverId)),
    [assignmentsQuery.data],
  );
  const catalogFeedEnabled = integrations.data?.catalogFeedEnabled ?? false;
  // A failed refresh is shown even over what was cached, so stale apps never pass as current.
  const loadError = integrations.error
    ? errorText(integrations.error, t`Could not load integrations`)
    : null;
  const toolsQuery = useQuery(
    queries.connections.tools.queryOptions({
      input: detailKey
        ? { connectorId: detailKey.connectorId, provider: detailKey.slug }
        : skipToken,
    }),
  );
  const tools = (detailKey && toolsQuery.data) || [];
  const toolsLoading = detailKey !== null && toolsQuery.isPending && toolsQuery.isFetching;

  function updateIntegrations(
    update: (
      current: NonNullable<typeof integrations.data>,
    ) => NonNullable<typeof integrations.data>,
  ) {
    return writeSaved(queryClient, integrationsOptions.queryKey, (current) =>
      update(
        current ?? {
          catalog: NO_CATALOG,
          connections: NO_CONNECTIONS,
          sources: NO_SOURCES,
          plugins: NO_SOURCES,
          catalogFeedEnabled: false,
        },
      ),
    );
  }

  /** Reads integrations again with requests sent after a change. */
  async function refresh() {
    void fetchFresh(queryClient, mcpOptions).catch(() => undefined);
    void queryClient.invalidateQueries({ queryKey: queries.mcp.assignments.key() });
    await fetchFresh(queryClient, {
      queryKey: integrationsOptions.queryKey,
      queryFn: loadIntegrations,
    });
  }

  function refreshTools() {
    void queryClient.invalidateQueries({
      queryKey: queries.connections.tools.key(),
    });
  }

  useEffect(() => {
    return () => connectionAttempt.current?.abort();
  }, []);

  useEffect(() => {
    if (catalogLoaded) onConnectedAppsChange?.(connectedAppMarks(catalog, connections));
  }, [catalog, catalogLoaded, connections, onConnectedAppsChange]);

  const detailItem = useMemo(() => {
    if (!detailKey) return null;
    return (
      catalog.find(
        (entry) => entry.connectorId === detailKey.connectorId && entry.slug === detailKey.slug,
      ) ?? null
    );
  }, [catalog, detailKey]);

  const featuredTiles = useMemo(() => buildFeaturedConnectorTiles(catalog), [catalog]);
  const showFeatured = !query.trim();

  const visible = useMemo(() => filterConnectionCatalogItems(catalog, query), [catalog, query]);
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
  // One row per brand: a plugin for a managed app lends that app its skills instead of being
  // listed again. Skill packs with nothing to connect belong to Skills, not here.
  // Krypton fork hook: programs on the user's own computer get a section of their own.
  const { plugins, localPrograms, pluginForApp } = useMemo(() => {
    const forApp = new Map<string, PluginMarketplaceEntry>();
    const listed: PluginMarketplaceEntry[] = [];
    const local: PluginMarketplaceEntry[] = [];
    for (const entry of catalogEntries) {
      const app = managedAppFor(entry, catalog);
      if (app) {
        if (entry.skillCount && !forApp.has(catalogItemKey(app)))
          forApp.set(catalogItemKey(app), entry);
      } else if (entry.hasConnector) listed.push(entry);
      else if (runsLocally(entry)) local.push(entry);
    }
    return { plugins: listed, localPrograms: local, pluginForApp: forApp };
  }, [catalog, catalogEntries]);
  const categoryLabels: Record<PluginCategory, string> = {
    productivity: t`Productivity`,
    communication: t`Communication`,
    sales: t`Sales & CRM`,
    marketing: t`Marketing`,
    finance: t`Finance`,
    people: t`Recruiting & HR`,
    design: t`Design`,
    code: t`Developer`,
    data: t`Data`,
    ops: t`Security & Ops`,
  };
  const categoryLabel = (name: string) => categoryLabels[name as PluginCategory] ?? name;
  // Managed apps standing in for a plugin keep that plugin's category, so a category lists them too.
  const mergedBrands = catalog.flatMap((item) => {
    const entry = pluginForApp.get(catalogItemKey(item));
    return entry ? [{ item, entry }] : [];
  });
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
  const brandMatches = category
    ? mergedBrands.filter(
        ({ item, entry }) =>
          entry.category === (category === OTHER_PLUGINS ? null : category) &&
          (matchesWordPrefixes(item.name, query) ||
            matchesPluginQuery(entry, query, categoryLabel(entry.category ?? ""))),
      )
    : [];
  const searching = query.trim().length > 0;
  const pluginMatches = [...plugins, ...localPrograms].filter(
    (entry) =>
      (!category || entry.category === (category === OTHER_PLUGINS ? null : category)) &&
      matchesPluginQuery(entry, query, entry.category ? categoryLabel(entry.category) : ""),
  );
  const premium = premiumCatalogApps({ plugins: [], query, category, apps: premiumAll });
  const installedPlugin = (installedSource: string) =>
    pluginInstalls.find((row) => row.source === installedSource);
  const pluginServers = (install: CapabilityInstall | undefined) =>
    install ? mcpServers.filter((server) => server.installId === install.id) : [];
  // Krypton fork hook: one count and icon stack with the sidebar (lib/connected-app-summary.ts).
  // Skills live in their own dialog, so only installs with a connector count as apps here.
  const {
    count: connectedCount,
    marks: connectedMarks,
    connectedItems,
    standaloneServers,
    connectorInstalls,
  } = connectedAppSummary({
    catalog,
    connections,
    servers: mcpServers,
    sources,
    plugins: pluginInstalls,
    entries: catalogEntries,
  });

  const browsing = !plugin && !detailItem && view === "browse";

  function openPlugin(selection: PluginSelection) {
    setCatalogError(null);
    setPlugin(selection);
  }

  /** A managed app whose brand also has a plugin opens one page with its skills. */
  function openApp(item: ConnectionCatalogItem) {
    const entry = pluginForApp.get(catalogItemKey(item));
    if (entry) openPlugin(pluginSelection(entry));
    else openDetail(item);
  }

  const appForPlugin = (selection: PluginSelection) => {
    const entry = catalogEntries.find((row) => row.installedSource === selection.installedSource);
    return entry ? managedAppFor(entry, catalog) : undefined;
  };

  function installedSelection(install: CapabilityInstall): PluginSelection {
    return installedPluginSelection(install, catalogEntries);
  }

  function managedLink(selection: PluginSelection): ManagedAppLink | undefined {
    const item = appForPlugin(selection);
    if (!item) return undefined;
    return {
      name: item.name,
      logo: item.logo,
      connected: itemConnected(item),
      connecting: pending === catalogItemKey(item),
      onConnect: () => {
        if (organizationName) {
          setPlugin(null);
          openDetail(item);
        } else void connect(item);
      },
      onManage: () => {
        setPlugin(null);
        openDetail(item);
      },
    };
  }

  function openDetail(item: ConnectionCatalogItem) {
    setCatalogError(null);
    setDetailKey({ connectorId: item.connectorId, slug: item.slug });
  }

  function closeDetail() {
    setDetailKey(null);
  }

  function itemConnected(item: ConnectionCatalogItem) {
    return isCatalogItemConnected(connections, item);
  }

  async function notifyAppConnected(
    item: ConnectionCatalogItem,
    organizationConnectionId?: string,
  ) {
    if (!activeBotId) return;
    await rpc.onboarding
      .appConnected({
        botId: activeBotId,
        provider: item.slug,
        connectorId: item.connectorId,
        ...(organizationConnectionId && { organizationConnectionId }),
      })
      .catch(() => undefined);
  }

  function setItemConnected(item: ConnectionCatalogItem, connected: boolean) {
    return updateIntegrations((current) => ({
      ...current,
      catalog: markConnected(current.catalog, item.connectorId, item.slug, connected),
    }));
  }

  async function connect(item: ConnectionCatalogItem, target: CatalogConnectionTarget = "me") {
    connectionAttempt.current?.abort();
    const controller = new AbortController();
    connectionAttempt.current = controller;
    setCatalogError(null);
    const key = catalogItemKey(item);
    setPending(key);
    try {
      const result = await connectCatalogItem(item, connections, {
        begin: catalogConnectionBegin(item, target, rpc.connections),
        complete: (input) => rpc.connections.complete(input),
        // Krypton fork hook: on desktop the vendor page opens in the system browser.
        openUrl: (url) => openConnectWindow(url, "krypton-plugin-connect", "noopener,noreferrer"),
        signal: controller.signal,
      });
      if (result.status === "aborted") return;
      if (result.status === "connected") {
        await setItemConnected(item, true);
        void notifyAppConnected(item, target !== "me" ? result.connectionId : undefined);
        await refresh().catch(() => undefined);
        refreshTools();
        return;
      }
      setCatalogError(
        target === "me"
          ? t`Connection to ${item.name} is still pending. You can close this and check again.`
          : t`Finish signing in to ${item.name} in the browser. If the connection stays pending, select Reconnect.`,
      );
      await refresh().catch(() => undefined);
    } catch (err) {
      if (controller.signal.aborted) return;
      setCatalogError(errorText(err, t`Could not connect`));
    } finally {
      if (connectionAttempt.current === controller) {
        connectionAttempt.current = null;
        setPending(null);
      }
    }
  }

  async function revokeAccount(row: Connection, item: ConnectionCatalogItem) {
    setCatalogError(null);
    setPending(row.id);
    try {
      await rpc.connections.revoke({ connectionId: row.id });
      const remaining = catalogItemAccounts(connections, item).filter(
        (entry) => entry.id !== row.id,
      );
      if (remaining.every((entry) => entry.status !== "connected")) {
        await setItemConnected(item, false);
      }
      await refresh().catch(() => undefined);
      refreshTools();
    } catch (err) {
      setCatalogError(errorText(err, t`Could not revoke connection`));
    } finally {
      setPending(null);
    }
  }

  async function uninstall(item: ConnectionCatalogItem) {
    // Organization accounts this member cannot manage stay; only their own are revoked.
    const matches = catalogItemAccounts(connections, item).filter(
      (row) => row.manageable !== false,
    );
    if (matches.length === 0) {
      void setItemConnected(item, false);
      closeDetail();
      return;
    }
    setCatalogError(null);
    setPending(`uninstall:${catalogItemKey(item)}`);
    try {
      for (const row of matches) {
        await rpc.connections.revoke({ connectionId: row.id });
      }
      await setItemConnected(item, false);
      await refresh().catch(() => undefined);
      closeDetail();
    } catch (err) {
      setCatalogError(errorText(err, t`Could not revoke connection`));
      await refresh().catch(() => undefined);
    } finally {
      setPending(null);
    }
  }

  async function renameAccount(row: Connection) {
    const displayName = (labelDrafts[row.id] ?? row.displayName).trim();
    const clearDraft = () => setLabelDrafts(({ [row.id]: _draft, ...rest }) => rest);
    if (!displayName || displayName === row.displayName) {
      clearDraft();
      return;
    }
    setPending(`rename:${row.id}`);
    setCatalogError(null);
    try {
      const updated = await rpc.connections.rename({
        connectionId: row.id,
        displayName,
      });
      await updateIntegrations((current) => ({
        ...current,
        connections: current.connections.map((entry) =>
          entry.id === row.id ? { ...entry, displayName: updated.displayName } : entry,
        ),
      }));
      clearDraft();
    } catch (err) {
      setCatalogError(errorText(err, t`Could not rename connection`));
    } finally {
      setPending(null);
    }
  }

  function beginSource(kind: SourceKind) {
    setPlugin(null);
    setDetailKey(null);
    setSourceBack("browse");
    setView("source");
    setSourceKind(kind);
    setSourceError(null);
    setSourceHint(null);
    setSourceName(kind === "treg" ? "Treg" : kind === "executor" ? "Executor" : "");
    setSourceUrl(kind === "treg" ? "https://treg.to/mcp/" : "");
    setCredential("");
    setOauthClientId("");
    setOauthClientSecret("");
    setOauthClientOpen(false);
    setAuthType(kind === "treg" || kind === "executor" ? "bearer" : "none");
    setAuthName("x-api-key");
    setOauthError(null);
    sourceAction.current += 1;
    if (pending === "install-source") setPending(null);
  }

  async function searchCatalogFeed() {
    setCatalogFeedError(null);
    setCatalogFeedPending(true);
    setCatalogFeedSearched(false);
    setCatalogFeedResults([]);
    try {
      const response = await rpc.capabilities.catalogSearch({
        query: catalogFeedQuery,
      });
      setCatalogFeedResults(response.results);
      setCatalogFeedSearched(true);
    } catch (err) {
      setCatalogFeedError(errorText(err, t`Could not search catalog`));
    } finally {
      setCatalogFeedPending(false);
    }
  }

  function beginCatalogSurface(
    result: IntegrationCatalogResult,
    surface: IntegrationCatalogSurface,
  ) {
    if (!surface.source || (surface.kind !== "mcp" && surface.kind !== "openapi")) return;
    setSourceBack("domain");
    setView("source");
    setSourceKind(surface.kind === "mcp" ? "mcp" : "api");
    setSourceName(result.name);
    setSourceUrl(surface.source);
    setCredential("");
    setOauthClientId("");
    setOauthClientSecret("");
    setOauthClientOpen(false);
    setAuthType(surface.auth?.type ?? "none");
    setAuthName(surface.auth?.headerName ?? "x-api-key");
    setSourceHint(surface.auth?.note ?? null);
    setSourceError(null);
    setOauthError(null);
    sourceAction.current += 1;
    if (pending === "install-source") setPending(null);
  }

  async function installSource() {
    if (!sourceKind) return;
    const name =
      sourceName.trim() ||
      (sourceKind === "treg"
        ? "Treg"
        : sourceKind === "executor"
          ? "Executor"
          : sourceKind === "graphql"
            ? "GraphQL"
            : "Custom connector");
    setSourceError(null);
    setOauthError(null);
    sourceAction.current += 1;
    setPending("install-source");
    const action = sourceAction.current;
    let savedForOauth = false;
    try {
      // OAuth is the MCP server itself signing in, so it is saved first and then authorized.
      if (sourceKind === "mcp" && authType === "oauth") {
        const trimmedClientId = oauthClientId.trim();
        const oauthClient = trimmedClientId
          ? {
              clientId: trimmedClientId,
              ...(oauthClientSecret ? { clientSecret: oauthClientSecret } : {}),
            }
          : undefined;
        const server = await rpc.mcp.servers.create({
          ...customMcpServerInput(name, sourceUrl),
          ...(oauthClient ? { oauthClient } : {}),
        });
        savedForOauth = true;
        if (action !== sourceAction.current) {
          await refresh().catch(() => undefined);
          return;
        }
        setPending(null);
        setCredential("");
        setOauthClientId("");
        setOauthClientSecret("");
        setOauthClientOpen(false);
        setSourceKind(null);
        setView("manage");
        await refresh().catch(() => undefined);
        if (action !== sourceAction.current) return;
        const result = await connectMcpOauth(server.id);
        await refresh().catch(() => undefined);
        if (action !== sourceAction.current) return;
        if (result === "cancelled") {
          setOauthError(t`Sign-in cancelled. Retry in Manage MCP servers.`);
          return;
        }
        if (result === "authorization_not_requested")
          setOauthError(t`This server did not request browser authorization.`);
        return;
      }
      const auth =
        authType === "header"
          ? { type: "header" as const, name: authName.trim() }
          : { type: authType === "bearer" ? ("bearer" as const) : ("none" as const) };
      await rpc.capabilities.install({
        kind: sourceKind === "treg" || sourceKind === "executor" ? "mcp" : sourceKind,
        name,
        source: sourceUrl.trim(),
        credential: credential.trim() || undefined,
        config:
          sourceKind === "treg"
            ? { preset: "treg", auth: { type: "bearer" } }
            : sourceKind === "api"
              ? { openApi: true, auth }
              : sourceKind === "graphql"
                ? { auth }
                : {
                    preset: "custom",
                    auth: sourceKind === "executor" ? { type: "bearer" } : auth,
                  },
      });
      setCredential("");
      setSourceKind(null);
      setView("manage");
      await refresh();
    } catch (err) {
      if (savedForOauth) {
        await refresh().catch(() => undefined);
        if (action !== sourceAction.current) return;
        setOauthError(
          errorCode(err) === MCP_OAUTH_CLIENT_REQUIRED
            ? t`This server needs an OAuth client ID. Add one in Manage MCP servers.`
            : errorText(err, t`Could not complete OAuth`),
        );
        return;
      }
      if (action === sourceAction.current)
        setSourceError(errorText(err, t`Could not install connector`));
    } finally {
      if (!savedForOauth && action === sourceAction.current) setPending(null);
    }
  }

  async function removeSource(install: CapabilityInstall) {
    if (reachesOtherSpaces(install.availability, spaceCount) && confirmingSource !== install.id) {
      setConfirmingSource(install.id);
      return;
    }
    setConfirmingSource(null);
    setPending(install.id);
    setSourceError(null);
    setOauthError(null);
    sourceAction.current += 1;
    try {
      await rpc.capabilities.remove({ id: install.id });
      await updateIntegrations((current) => ({
        ...current,
        sources: current.sources.filter((source) => source.id !== install.id),
      }));
    } catch (err) {
      setSourceError(errorText(err, t`Could not remove connector`));
    } finally {
      setPending(null);
    }
  }

  function renderCatalogActions(item: ConnectionCatalogItem) {
    const key = catalogItemKey(item);
    const connected = itemConnected(item);
    const connecting = pending === key;
    if (connected) {
      return (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={connecting}
          onClick={(event) => {
            event.stopPropagation();
            openDetail(item);
          }}
        >
          {connecting ? <Trans>Adding…</Trans> : <Trans>Added</Trans>}
        </Button>
      );
    }
    return (
      // Krypton fork: Add is the row's call to action, filled so it stands out (owner 2026-11-03).
      <Button
        type="button"
        size="sm"
        disabled={connecting}
        onClick={(event) => {
          event.stopPropagation();
          // An organization member picks who owns the account on the app's page.
          if (organizationName) openDetail(item);
          else void connect(item);
        }}
      >
        {connecting ? <Trans>Adding…</Trans> : <Trans>Add</Trans>}
      </Button>
    );
  }

  function renderCatalogTile(
    item: ConnectionCatalogItem,
    label: string,
    logo?: string | null,
    opts?: { tileTestId?: boolean },
  ) {
    const connected = itemConnected(item);
    const openable = connected || pluginForApp.has(catalogItemKey(item));
    const tileTestId = opts?.tileTestId !== false && connected;
    const icon = <ConnectorIcon name={label} logo={logo} />;
    const title = (
      <div className="min-w-0 flex-1 text-start">
        <div className="truncate text-body-lg font-medium text-foreground">{label}</div>
        {catalogItemAccounts(connections, item).some((row) => row.organization) ? (
          <div className="text-body-sm text-muted-foreground">
            <Trans>Organization</Trans>
          </div>
        ) : null}
      </div>
    );
    const tile = (
      <div
        key={catalogItemKey(item)}
        data-testid={tileTestId ? `connection-tile-${item.slug.toLowerCase()}` : undefined}
        className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2${openable ? ` ${ROW_HOVER}` : ""}`}
      >
        {openable ? (
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-none"
            onClick={() => openApp(item)}
          >
            {icon}
            {title}
          </button>
        ) : (
          <>
            {icon}
            {title}
          </>
        )}
        {renderCatalogActions(item)}
      </div>
    );
    // Before connecting is when the two are mixed up; a connected app says it on its page.
    if (!item.chatApp || connected || !onOpenMessaging) return tile;
    return (
      <div key={catalogItemKey(item)} className="min-w-0">
        {tile}
        <p
          data-testid="chat-app-hint"
          className="-mt-1.5 flex flex-wrap gap-x-1.5 ps-14.5 pe-2.5 pb-2 text-body-sm text-muted-foreground"
        >
          <Trans>Tools for your bot.</Trans>
          <ChatAppLink name={label} onOpen={onOpenMessaging} />
        </p>
      </div>
    );
  }

  function renderDetail(item: ConnectionCatalogItem) {
    const accounts = catalogItemAccounts(connections, item);
    const shared = accounts.some((row) => row.organization);
    const adding = !accounts.length && !item.connected;
    const key = catalogItemKey(item);
    const connecting = pending === key;
    const uninstalling = pending === `uninstall:${key}`;
    const toolCount = tools.length;

    return (
      <div data-testid="connection-detail" className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label={t`Back`}
              onClick={closeDetail}
            >
              <ChevronLeft className="rtl:rotate-180" />
            </Button>
            {item.logo ? (
              <img
                src={item.logo}
                alt=""
                loading="lazy"
                decoding="async"
                className="h-9 w-9 shrink-0 rounded-xl bg-accent object-contain"
              />
            ) : (
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent text-body font-semibold text-foreground">
                {item.name[0]}
              </div>
            )}
            <div className="truncate text-heading3 font-medium text-foreground">{item.name}</div>
          </div>
          {!shared && !adding ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={uninstalling || connecting}
              onClick={() => void uninstall(item)}
            >
              {uninstalling ? <Trans>Removing…</Trans> : <Trans>Uninstall</Trans>}
            </Button>
          ) : null}
        </div>

        <section data-testid="connection-accounts" className="space-y-1">
          {accounts.map((row) => (
            <div key={row.id} className="group/account flex items-center gap-2">
              <div className="min-w-0 flex-1">
                {row.manageable === false ? (
                  <div className="truncate px-2 text-body">{row.displayName}</div>
                ) : (
                  <Input
                      value={labelDrafts[row.id] ?? row.displayName}
                      aria-label={t`Account label`}
                      maxLength={CONNECTION_LABEL_MAX_LENGTH}
                      className="h-9 rounded-lg border-transparent bg-transparent px-2 text-body shadow-none hover:bg-accent/60 focus-visible:bg-background dark:bg-transparent"
                      onChange={(event) =>
                        setLabelDrafts((current) => ({
                          ...current,
                          [row.id]: event.target.value,
                        }))
                      }
                      onBlur={() => void renameAccount(row)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) {
                          if (event.key === "Escape") event.stopPropagation();
                          return;
                        }
                        if (event.key === "Enter") {
                          event.currentTarget.blur();
                        }
                      }}
                    />
                )}
                {row.organization ? (
                  <div className="px-2 text-body-sm text-muted-foreground">
                    <Trans>Organization</Trans>
                  </div>
                ) : null}
              </div>
              {row.organization && row.status !== "connected" ? (
                row.manageable !== false ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={connecting}
                    onClick={() => void connect(item, { reconnectId: row.id })}
                  >
                    <Trans>Reconnect</Trans>
                  </Button>
                ) : (
                  <span className="text-body-sm text-muted-foreground">
                    <Trans>Needs sign-in</Trans>
                  </span>
                )
              ) : null}
              {row.manageable !== false ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 shrink-0 px-2.5 text-label text-muted-foreground pointer-fine:opacity-0 pointer-fine:group-focus-within/account:opacity-100 pointer-fine:group-hover/account:opacity-100"
                  size="sm"
                  disabled={pending === row.id || uninstalling}
                  onClick={() => void revokeAccount(row, item)}
                >
                  {pending === row.id ? <Trans>Removing…</Trans> : <Trans>Remove</Trans>}
                </Button>
              ) : null}
            </div>
          ))}
          {organizationName ? (
            <FieldGroup className="px-2">
              <ConnectionOwnerPicker
                organizationName={organizationName}
                value={owner}
                onChange={setOwner}
              />
            </FieldGroup>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            className="h-9 px-2 text-body text-muted-foreground"
            size="sm"
            disabled={connecting || uninstalling}
            onClick={() => void connect(item, organizationName ? owner : "me")}
          >
            <Plus />
            {connecting ? (
              <Trans>Adding…</Trans>
            ) : adding ? (
              <Trans>Connect</Trans>
            ) : (
              <Trans>Add another</Trans>
            )}
          </Button>
        </section>

        {toolsLoading || tools.length > 0 ? (
          <Disclosure
            data-testid="connection-tools"
            className="px-2"
            summaryClassName="text-body-sm text-muted-foreground"
            summary={
              toolsLoading ? (
                <Trans>Tools</Trans>
              ) : (
                <Plural value={toolCount} one="# tool" other="# tools" />
              )
            }
          >
            <div className="flex flex-wrap gap-1.5 pt-3">
              {tools.map((tool) => (
                <Badge
                  key={tool.name}
                  variant="secondary"
                  className="h-6 px-2.5 text-label font-normal"
                  title={tool.description || undefined}
                >
                  {appToolLabel(tool.name, item.slug)}
                </Badge>
              ))}
            </div>
          </Disclosure>
        ) : null}

        {item.chatApp && onOpenMessaging ? (
          <p data-testid="chat-app-hint" className="px-2 text-body-sm">
            <ChatAppLink name={item.name} onOpen={onOpenMessaging} />
          </p>
        ) : null}
      </div>
    );
  }

  function renderPluginRow(entry: PluginMarketplaceEntry) {
    const selection = pluginSelection(entry);
    return (
      <PluginRow
        key={entry.id}
        name={entry.displayName}
        description={entry.description}
        logo={entry.logo}
        site={selection.site}
        installed={Boolean(installedPlugin(entry.installedSource))}
        onOpen={() => openPlugin(selection)}
      />
    );
  }

  function renderPluginSections() {
    if (pluginCatalog.isPending)
      return (
        <div className="grid place-items-center py-8">
          <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading plugins…`} />
        </div>
      );
    const unavailable =
      pluginCatalog.error || pluginCatalog.data?.unavailableRegistries.length ? (
        <div role="alert" className="mt-6 flex items-center gap-3 text-body text-muted-foreground">
          <Trans>Some plugins could not be loaded.</Trans>
          <Button variant="outline" size="sm" onClick={() => void pluginCatalog.refetch()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : null;
    return (
      <>
        {unavailable}
        <MailbuxSection query={query} category={category} />
        <WooCommerceSection query={query} category={category} />
        <GitHubSection query={query} category={category} />
        <LimrunSection query={query} category={category} />
        {renderPluginResults()}
        <KryptonPremiumSection
          apps={premium}
          upgrade={premiumUpgrade}
          collapsed={!(category || searching)}
        />
      </>
    );
  }

  function renderPluginResults() {
    if (category || searching)
      return pluginMatches.length || brandMatches.length ? (
        <section data-testid="plugin-results" className="mt-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {brandMatches.map(({ item }) => renderCatalogTile(item, item.name, item.logo))}
            {pluginMatches.slice(0, pluginCount).map(renderPluginRow)}
          </div>
          {pluginCount < pluginMatches.length ? (
            <div className="mt-4 flex justify-center">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPluginCount((count) => count + PLUGIN_PAGE_SIZE)}
              >
                <Trans>Show more</Trans>
              </Button>
            </div>
          ) : null}
        </section>
      ) : null;
    // A recommended brand this deployment already offers as a managed app is listed as that app.
    const recommended = catalogEntries
      .filter(isRecommendedPlugin)
      .map((entry) => ({ entry, item: managedAppFor(entry, catalog) }))
      .filter(({ entry, item }) => item || entry.hasConnector)
      .slice(0, SECTION_SIZE);
    const uncategorized = plugins.filter((entry) => !entry.category);
    const sections: Array<[string, string, PluginMarketplaceEntry[]]> = [
      ...categories.map((name): [string, string, PluginMarketplaceEntry[]] => [
        name,
        categoryLabel(name),
        plugins.filter((entry) => entry.category === name),
      ]),
      ...(uncategorized.length
        ? [[OTHER_PLUGINS, t`More`, uncategorized] as [string, string, PluginMarketplaceEntry[]]]
        : []),
    ].filter(([, , entries]) => entries.length);
    return (
      <>
        {recommended.length ? (
          <section data-testid="plugin-section" className="mt-8">
            <h2 className="mb-2 px-2.5 text-body-lg font-medium text-foreground">
              <Trans>Recommended</Trans>
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {recommended.map(({ entry, item }) =>
                item ? renderCatalogTile(item, item.name, item.logo) : renderPluginRow(entry),
              )}
            </div>
          </section>
        ) : null}
        {sections.map(([name, label, entries]) => (
          <section key={name} data-testid="plugin-section" className="mt-8">
            <div className="mb-2 flex items-center justify-between px-2.5">
              <h2 className="text-body-lg font-medium text-foreground">{label}</h2>
              {entries.length > SECTION_SIZE ? (
                <Button variant="text" size="sm" onClick={() => setCategory(name)}>
                  <Trans>View all</Trans>
                </Button>
              ) : null}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {entries.slice(0, SECTION_SIZE).map(renderPluginRow)}
            </div>
          </section>
        ))}
        {localPrograms.length ? (
          <section data-testid="plugin-section-local" className="mt-8">
            <div className="mb-2 px-2.5">
              <h2 className="text-body-lg font-medium text-foreground">
                <Trans>Runs on your computer</Trans>
              </h2>
              <p className="text-body-sm text-muted-foreground">
                <Trans>Programs on your own computer. Included, with no limits.</Trans>
              </p>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {localPrograms.map(renderPluginRow)}
            </div>
          </section>
        ) : null}
      </>
    );
  }

  function openAddView(next: OverlayView) {
    setPlugin(null);
    setDetailKey(null);
    setSourceError(null);
    setOauthError(null);
    sourceAction.current += 1;
    if (pending === "install-source") setPending(null);
    setView(next);
  }

  function leaveSource() {
    setSourceKind(null);
    setSourceError(null);
    setSourceHint(null);
    setOauthError(null);
    sourceAction.current += 1;
    if (pending === "install-source") setPending(null);
    setView(sourceBack);
  }

  function renderAddMenu() {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon-sm" aria-label={t`Add custom`} />}
        >
          <Plus />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={() => openAddView("github")}>
            <Trans>From GitHub</Trans>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => beginSource("mcp")}>
            <Trans>MCP server</Trans>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => beginSource("api")}>OpenAPI</DropdownMenuItem>
          <DropdownMenuItem onClick={() => beginSource("graphql")}>GraphQL</DropdownMenuItem>
          <DropdownMenuItem onClick={() => beginSource("executor")}>Executor</DropdownMenuItem>
          <DropdownMenuItem onClick={() => beginSource("treg")}>Treg</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => openAddView("browseMcp")}>
            <Trans>Browse MCP servers</Trans>
          </DropdownMenuItem>
          {catalogFeedEnabled ? (
            <DropdownMenuItem onClick={() => openAddView("domain")}>
              <Trans>Search by domain</Trans>
            </DropdownMenuItem>
          ) : null}
          {onOpenMcp ? (
            <DropdownMenuItem onClick={onOpenMcp}>
              <Trans>Manage MCP servers</Trans>
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  function renderViewTitle(title: ReactNode, onBack: () => void) {
    return (
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="-ms-2 text-muted-foreground"
          aria-label={t`Back`}
          onClick={onBack}
        >
          <ChevronLeft className="rtl:rotate-180" />
        </Button>
        <h2 className="text-heading3 font-medium text-foreground">{title}</h2>
      </div>
    );
  }

  function renderGithubImport() {
    return (
      <div data-testid="plugin-git-import" className="max-w-xl space-y-6">
        {renderViewTitle(<Trans>From GitHub</Trans>, () => setView("browse"))}
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const source = gitSource.trim();
            if (!source) return;
            openPlugin({
              source,
              installedSource: source.replace(/\/$/, ""),
              name: source.replace(/\/$/, "").split("/").pop() ?? source,
            });
          }}
        >
          <Field>
            <FieldLabel htmlFor="plugin-git-url">
              <Trans>Plugin GitHub URL</Trans>
            </FieldLabel>
            <Input
              id="plugin-git-url"
              value={gitSource}
              onChange={(event) => setGitSource(event.target.value)}
              placeholder="https://github.com/owner/plugin"
              maxLength={2048}
              autoFocus
            />
          </Field>
          <Button type="submit" disabled={!gitSource.trim()}>
            <Trans>Preview</Trans>
          </Button>
        </form>
      </div>
    );
  }

  function renderSourceForm() {
    if (!sourceKind) return null;
    const custom = sourceKind !== "treg" && sourceKind !== "executor";
    return (
      <div data-testid="integrations-source-form" className="max-w-xl space-y-6">
        {renderViewTitle(
          sourceKind === "treg" ? (
            "Treg"
          ) : sourceKind === "executor" ? (
            "Executor"
          ) : sourceKind === "mcp" ? (
            <Trans>MCP server</Trans>
          ) : sourceKind === "graphql" ? (
            "GraphQL"
          ) : (
            "OpenAPI"
          ),
          leaveSource,
        )}
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void installSource();
          }}
        >
          <Field>
            <FieldLabel htmlFor="source-name">
              <Trans>Name</Trans>
            </FieldLabel>
            <Input
              id="source-name"
              value={sourceName}
              onChange={(event) => setSourceName(event.target.value)}
              autoFocus
            />
          </Field>
          {sourceKind !== "treg" ? (
            <Field>
              <FieldLabel htmlFor="source-url">URL</FieldLabel>
              <Input
                id="source-url"
                value={sourceUrl}
                onChange={(event) => setSourceUrl(event.target.value)}
                placeholder={
                  sourceKind === "mcp"
                    ? "https://example.com/mcp"
                    : sourceKind === "executor"
                      ? "https://executor.example/mcp"
                      : sourceKind === "graphql"
                        ? "https://example.com/graphql"
                        : "https://example.com/openapi.json"
                }
              />
            </Field>
          ) : null}
          {custom ? (
            <Field>
              <FieldLabel htmlFor="source-auth">
                <Trans>Authentication</Trans>
              </FieldLabel>
              <OptionSelect<typeof authType>
                id="source-auth"
                value={authType}
                options={[
                  { value: "none", label: t`No authentication` },
                  { value: "bearer", label: t`Bearer token` },
                  { value: "header", label: t`API key header` },
                  // OAuth is a remote MCP server's own browser sign-in.
                  ...(sourceKind === "mcp" ? [{ value: "oauth" as const, label: t`OAuth` }] : []),
                ]}
                onValueChange={setAuthType}
              />
            </Field>
          ) : null}
          {custom && sourceKind === "mcp" && authType === "oauth" ? (
            <Disclosure
              open={oauthClientOpen}
              onOpenChange={setOauthClientOpen}
              className="group rounded-xl border border-border"
              summary={<Trans>OAuth client (optional)</Trans>}
              summaryClassName="w-full flex items-center justify-between px-3 py-2.5 text-body text-foreground"
            >
              <div className="space-y-3 border-t border-border p-3">
                <McpRedirectUriField id="source-oauth-redirect-uri" value={mcpOAuthRedirectUri()} />
                <Field>
                  <FieldLabel htmlFor="source-oauth-client-id">
                    <Trans>Client ID</Trans>
                  </FieldLabel>
                  <Input
                    id="source-oauth-client-id"
                    autoComplete="off"
                    value={oauthClientId}
                    onChange={(event) => setOauthClientId(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="source-oauth-client-secret">
                    <Trans>Client secret (optional)</Trans>
                  </FieldLabel>
                  <Input
                    id="source-oauth-client-secret"
                    type="password"
                    autoComplete="new-password"
                    value={oauthClientSecret}
                    onChange={(event) => setOauthClientSecret(event.target.value)}
                  />
                </Field>
              </div>
            </Disclosure>
          ) : null}
          {custom && authType === "header" ? (
            <Field>
              <FieldLabel htmlFor="source-header">
                <Trans>Header name</Trans>
              </FieldLabel>
              <Input
                id="source-header"
                value={authName}
                onChange={(event) => setAuthName(event.target.value)}
              />
            </Field>
          ) : null}
          {(!custom || authType !== "none") && authType !== "oauth" ? (
            <Field>
              <FieldLabel htmlFor="source-credential">
                {sourceKind === "treg" ? (
                  <Trans>Treg token</Trans>
                ) : sourceKind === "executor" ? (
                  <Trans>Executor token</Trans>
                ) : (
                  <Trans>Credential</Trans>
                )}
              </FieldLabel>
              <Input
                id="source-credential"
                type="password"
                autoComplete="new-password"
                value={credential}
                onChange={(event) => setCredential(event.target.value)}
              />
              <FieldDescription>
                <Trans>Credentials are encrypted and never sent to the model.</Trans>
              </FieldDescription>
            </Field>
          ) : null}
          {sourceHint ? <p className="text-body text-muted-foreground">{sourceHint}</p> : null}
          {sourceError ? (
            <p role="alert" className="text-body text-destructive">
              {sourceError}
            </p>
          ) : null}
          <Button type="submit" disabled={pending === "install-source"}>
            {/* OAuth saves the server before the browser sign-in, so it is not a check of typed credentials. */}
            {pending === "install-source" ? (
              authType === "oauth" ? (
                <Trans>Connecting…</Trans>
              ) : (
                <Trans>Verifying…</Trans>
              )
            ) : authType === "oauth" ? (
              <Trans>Save and sign in</Trans>
            ) : (
              <Trans>Verify and add</Trans>
            )}
          </Button>
        </form>
      </div>
    );
  }

  function renderDomainSearch() {
    return (
      <div data-testid="integrations-catalog-feed" className="max-w-2xl space-y-6">
        {renderViewTitle(<Trans>Search by domain</Trans>, () => setView("browse"))}
        <div className="space-y-3">
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void searchCatalogFeed();
            }}
          >
            <Input
              value={catalogFeedQuery}
              disabled={catalogFeedPending}
              onChange={(event) => {
                setCatalogFeedQuery(event.target.value);
                setCatalogFeedResults([]);
                setCatalogFeedError(null);
                setCatalogFeedSearched(false);
              }}
              placeholder="github.com"
              aria-label={t`Integration domain`}
            />
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={!catalogFeedQuery.trim() || catalogFeedPending}
            >
              {catalogFeedPending ? <Trans>Searching…</Trans> : <Trans>Search</Trans>}
            </Button>
          </form>
          {catalogFeedError ? (
            <p className="text-body text-destructive">{catalogFeedError}</p>
          ) : null}
          {catalogFeedSearched && !catalogFeedPending && catalogFeedResults.length === 0 ? (
            <p className="text-body text-muted-foreground">
              <Trans>No results</Trans>
            </p>
          ) : null}
          {catalogFeedResults.map((result) => (
            <div
              key={`${result.domain}:${result.name}:${result.pageUrl ?? ""}`}
              className="rounded-xl border border-border/70 p-3"
            >
              <div className="font-medium text-foreground">
                {result.pageUrl ? (
                  <a
                    href={result.pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:underline"
                  >
                    {result.name}
                  </a>
                ) : (
                  result.name
                )}
              </div>
              <div className="text-label text-muted-foreground">{result.domain}</div>
              {result.description ? (
                <p className="mt-2 text-body leading-5 text-muted-foreground">
                  {result.description}
                </p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {result.surfaces.map((surface) => {
                  const canAdd =
                    Boolean(surface.source) &&
                    (surface.kind === "mcp" || surface.kind === "openapi");
                  return (
                    <Button
                      key={`${result.domain}:${surface.slug}`}
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!canAdd}
                      title={canAdd ? undefined : t`Manual setup required`}
                      onClick={() => beginCatalogSurface(result, surface)}
                    >
                      <span>{surface.kind.toUpperCase()}</span>
                      <span>{canAdd ? t`Add` : t`Manual`}</span>
                    </Button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  function renderBrowseMcp() {
    return (
      <div className="space-y-6">
        {renderViewTitle(<Trans>Browse MCP servers</Trans>, () => setView("browse"))}
        <IntegrationSetup
          botId={activeBotId}
          onDone={() => {
            setView("manage");
            void refresh().catch((err: unknown) =>
              setCatalogError(errorText(err, t`Could not load integrations`)),
            );
          }}
        />
      </div>
    );
  }

  function renderInstalledPlugin(install: CapabilityInstall, part: "connector" | "skills") {
    const selection = installedSelection(install);
    const servers = pluginServers(install);
    const parsed = PluginPreviewSchema.safeParse(install.config);
    const skillCount = parsed.success ? parsed.data.skills.length : 0;
    const signInNeeded =
      part === "connector" && install.manageable !== false && !servers.every(mcpServerReady);
    return (
      <div
        key={`${install.id}:${part}`}
        data-testid="installed-plugin"
        className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 ${ROW_HOVER}`}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-none"
          onClick={() => openPlugin(selection)}
        >
          <PluginLogo name={selection.name} logo={selection.logo} site={selection.site} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body-lg font-medium">{selection.name}</span>
            <span className="block truncate text-body-sm text-muted-foreground">
              {part === "connector" ? (
                <Plural value={servers.length} one="# connector" other="# connectors" />
              ) : (
                <Plural value={skillCount} one="# skill" other="# skills" />
              )}
            </span>
          </span>
        </button>
        {install.organization ? (
          <span className="text-body-sm text-muted-foreground">
            <Trans>Organization</Trans>
          </span>
        ) : (
          <AvailabilityLabel availability={install.availability} />
        )}
        {signInNeeded ? (
          <Button size="sm" onClick={() => openPlugin(selection)}>
            <Trans>Sign in</Trans>
          </Button>
        ) : null}
      </div>
    );
  }

  function renderManage() {
    const appPlugins = connectorInstalls;
    const hasApps = connectedCount > 0 || Boolean(mcpError);
    const sectionTitle = "mb-2 px-2.5 text-body font-medium text-muted-foreground";
    return (
      <div data-testid="integrations-manage" className="space-y-8">
        {renderViewTitle(<Trans>Connected</Trans>, () => setView("browse"))}

        {hasApps ? (
          <section data-testid="connected-apps">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 className={sectionTitle}>
                <Trans>Apps</Trans>
              </h3>
              {onOpenMcp && standaloneServers.length ? (
                <Button variant="link" size="xs" onClick={onOpenMcp}>
                  <Trans>Manage MCP servers</Trans>
                </Button>
              ) : null}
            </div>
            {mcpError ? (
              <div
                role="alert"
                className="mb-2 flex items-center gap-2 px-2.5 text-body text-destructive"
              >
                {mcpError}
                <Button variant="link" size="xs" onClick={() => void mcpQuery.refetch()}>
                  <Trans>Retry</Trans>
                </Button>
              </div>
            ) : null}
            {sourceError || oauthError ? (
              <p role="alert" className="mb-2 px-2.5 text-body text-destructive">
                {sourceError ?? oauthError}
              </p>
            ) : null}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {connectedItems.map((item) =>
                renderCatalogTile(item, item.name, item.logo, { tileTestId: false }),
              )}
              {appPlugins.map((install) => renderInstalledPlugin(install, "connector"))}
              <div data-testid="registered-mcp-servers" className="contents">
                {standaloneServers.map((server) => (
                  <div
                    key={server.id}
                    data-testid="registered-mcp-server"
                    className="flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2"
                  >
                    <ConnectorIcon name={server.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-lg font-medium">{server.name}</span>
                      <span className="block truncate text-body-sm text-muted-foreground">
                        {!server.enabled ? (
                          <Trans>Disabled</Trans>
                        ) : server.oauthStatus === "reconnect" ? (
                          <Trans>OAuth expired</Trans>
                        ) : server.oauthStatus === "connected" ? (
                          <Trans>OAuth connected</Trans>
                        ) : server.hasSecret ? (
                          <Trans>Credential saved</Trans>
                        ) : (
                          <Trans>No auth</Trans>
                        )}
                      </span>
                    </span>
                    {server.organization ? (
                      <span className="shrink-0 text-body-sm text-muted-foreground">
                        <Trans>Organization</Trans>
                      </span>
                    ) : (
                      <AvailabilityLabel availability={server.availability} />
                    )}
                  </div>
                ))}
              </div>
              <div data-testid="tool-sources" className="contents">
                {sources.map((source) => (
                  <div
                    key={source.id}
                    data-testid="tool-source"
                    className="flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2"
                  >
                    <ConnectorIcon name={source.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-lg font-medium">{source.name}</span>
                      <span className="block truncate text-body-sm text-muted-foreground">
                        {source.kind === "api"
                          ? "OpenAPI"
                          : source.kind === "graphql"
                            ? "GraphQL"
                            : "MCP"}{" "}
                        {source.source}
                      </span>
                      <span className="mt-1 block">
                        <AvailabilityControl
                          kind="install"
                          id={source.id}
                          availability={source.availability}
                          onChanged={refresh}
                        />
                      </span>
                    </span>
                    <Button
                      type="button"
                      variant={confirmingSource === source.id ? "destructive" : "secondary"}
                      size="sm"
                      disabled={pending === source.id}
                      onClick={() => void removeSource(source)}
                    >
                      {pending === source.id ? (
                        <Trans>Removing…</Trans>
                      ) : confirmingSource === source.id ? (
                        <Trans>Remove from every space?</Trans>
                      ) : (
                        <Trans>Remove</Trans>
                      )}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : null}
      </div>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex h-[760px] max-h-[calc(100%-2rem)] w-[1080px] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-2xl bg-card p-0 sm:max-w-[1080px]"
      >
        <DialogHeader className="flex-row flex-wrap items-start gap-x-2 px-4 pt-7 sm:px-8">
          <DialogTitle className="me-auto text-heading2 text-foreground">
            <Trans>Integrations</Trans>
          </DialogTitle>
          {/* Krypton fork hook: on a phone the MCP pill and the chip take their own row under the title. */}
          {browsing ? (
            <div className="order-last mt-3 flex basis-full flex-wrap items-center gap-2 empty:hidden sm:order-none sm:mt-0 sm:basis-auto">
              <KryptonMcpCallsPill />
              <ConnectedAppsChip
                count={connectedCount}
                marks={connectedMarks}
                onClick={() => setView("manage")}
              />
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            {browsing || view === "manage" ? renderAddMenu() : null}
            <DialogClose
              render={<Button variant="ghost" size="icon-sm" aria-label={t`Close integrations`} />}
            >
              <X />
            </DialogClose>
          </div>
        </DialogHeader>

        {browsing ? (
          <div className="space-y-4 px-4 pt-4 sm:px-8">
            <Input
              disabled={loading}
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setVisibleCount(CONNECTION_CATALOG_PAGE_SIZE);
              }}
              aria-label={t`Search apps`}
              placeholder={t`Search apps`}
              size="xl"
            />
            {categories.length >= 2 || category ? (
              <fieldset
                className="rk-scroll -mx-4 flex min-w-0 gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0"
                data-testid="integration-categories"
              >
                <legend className="sr-only">
                  <Trans>Filter apps by category</Trans>
                </legend>
                {[null, ...categories.slice(0, CHIP_COUNT)].map((name) => (
                  <Button
                    key={name ?? "all"}
                    type="button"
                    variant={category === name ? "default" : "secondary"}
                    aria-pressed={category === name}
                    className="h-8 shrink-0 rounded-full px-3.5 text-body-sm"
                    onClick={() => {
                      setCategory(name);
                      setPluginCount(PLUGIN_PAGE_SIZE);
                    }}
                  >
                    {name ? categoryLabel(name) : <Trans>All</Trans>}
                  </Button>
                ))}
                {categories.length > CHIP_COUNT ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant={
                            category && !categories.slice(0, CHIP_COUNT).includes(category)
                              ? "default"
                              : "secondary"
                          }
                          className="h-8 shrink-0 rounded-full px-3.5 text-body-sm"
                        />
                      }
                    >
                      {category && !categories.slice(0, CHIP_COUNT).includes(category) ? (
                        categoryLabel(category)
                      ) : (
                        <Trans>More</Trans>
                      )}
                      <ChevronDown />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-auto">
                      {categories.slice(CHIP_COUNT).map((name) => (
                        <DropdownMenuItem
                          key={name}
                          onClick={() => {
                            setCategory(name);
                            setPluginCount(PLUGIN_PAGE_SIZE);
                          }}
                        >
                          {categoryLabel(name)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </fieldset>
            ) : null}
          </div>
        ) : null}

        {loading ? (
          <div className="grid flex-1 place-items-center" aria-busy="true">
            <Spinner
              className="size-5 text-muted-foreground"
              aria-label={t`Loading integrations…`}
            />
          </div>
        ) : null}

        <div
          id="integration-list"
          hidden={loading}
          className="rk-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-8"
        >
          {catalogError || loadError ? (
            <div className="mb-4 flex items-center gap-3">
              <p className="text-body text-destructive">{catalogError ?? loadError}</p>
              {!catalogLoaded || (loadError && !catalogError) ? (
                <Button variant="outline" size="sm" onClick={() => void integrations.refetch()}>
                  <Trans>Retry</Trans>
                </Button>
              ) : null}
            </div>
          ) : null}

          {plugin ? (
            <PluginDetail
              key={plugin.installId ?? plugin.installedSource}
              selection={plugin}
              installs={pluginInstalls}
              servers={mcpServers}
              assigned={assigned}
              activeBotId={activeBotId}
              managed={managedLink(plugin)}
              onBack={() => setPlugin(null)}
              onChanged={refresh}
            />
          ) : detailItem ? (
            renderDetail(detailItem)
          ) : view === "manage" ? (
            renderManage()
          ) : view === "github" ? (
            renderGithubImport()
          ) : view === "source" ? (
            renderSourceForm()
          ) : view === "domain" ? (
            renderDomainSearch()
          ) : view === "browseMcp" ? (
            renderBrowseMcp()
          ) : (
            <>
              {catalogLoaded && showFeatured && !category ? (
                <div className="mb-6" data-testid="featured-connectors">
                  {catalog.length === 0 ? (
                    plugins.length ? null : (
                      <p className="text-body leading-6 text-muted-foreground/80">
                        <Trans>Configure a plugin catalog on the server to connect apps.</Trans>
                      </p>
                    )
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {featuredTiles.map((tile) => {
                        const item = tile.item;
                        const key = item ? catalogItemKey(item) : tile.id;
                        const disabled = tile.missing || !item;
                        if (item && !tile.missing) {
                          // Featured is the stable hit target for connection-tile-* in E2E.
                          return renderCatalogTile(item, tile.label, item.logo, {
                            tileTestId: true,
                          });
                        }
                        return (
                          <div
                            key={key}
                            className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 ${
                              disabled ? "opacity-70" : ""
                            }`}
                          >
                            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent text-body font-semibold text-foreground">
                              {tile.label[0]}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-body-lg font-medium text-foreground">
                                {tile.label}
                              </div>
                              {disabled ? (
                                <div className="truncate text-body-sm text-muted-foreground">
                                  <Trans>Not in the plugin catalog</Trans>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}

              {catalogLoaded &&
              catalog.length === 0 &&
              !showFeatured &&
              !pluginMatches.length &&
              !brandMatches.length &&
              !premium.length ? (
                <p className="text-muted-foreground/80">
                  <Trans>No managed app catalog is configured on this deployment.</Trans>
                </p>
              ) : null}
              {catalogLoaded &&
              visible.length === 0 &&
              !showFeatured &&
              !pluginMatches.length &&
              !brandMatches.length &&
              !premium.length ? (
                <p className="text-muted-foreground/80">
                  <Trans>No apps match your search.</Trans>
                </p>
              ) : null}
              {showFeatured ? (
                <>
                  {renderPluginSections()}
                  {catalogLoaded && catalog.length > 0 && !category ? (
                    <h2 className="mt-8 mb-2 px-2.5 text-body-lg font-medium text-foreground">
                      <Trans>More apps</Trans>
                    </h2>
                  ) : null}
                  {visible.length > 0 && !category ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {rendered.map((item) =>
                        renderCatalogTile(item, item.name, item.logo, {
                          // Avoid duplicate connection-tile-* ids while featured is also shown.
                          tileTestId: !showFeatured,
                        }),
                      )}
                    </div>
                  ) : null}
                  {rendered.length < visible.length && !category ? (
                    <div className="mt-4 flex justify-center">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          setVisibleCount((count) => count + CONNECTION_CATALOG_PAGE_SIZE)
                        }
                      >
                        <Trans>Show more</Trans>
                      </Button>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  {strongMatches.length > 0 && !category ? (
                    <div className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {strongMatches.map((item) =>
                        renderCatalogTile(item, item.name, item.logo, { tileTestId: true }),
                      )}
                    </div>
                  ) : null}
                  {renderPluginSections()}
                  {rendered.length > 0 && !category ? (
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {rendered.map((item) =>
                        renderCatalogTile(item, item.name, item.logo, { tileTestId: true }),
                      )}
                    </div>
                  ) : null}
                  {rendered.length < weakMatches.length && !category ? (
                    <div className="mt-4 flex justify-center">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          setVisibleCount((count) => count + CONNECTION_CATALOG_PAGE_SIZE)
                        }
                      >
                        <Trans>Show more</Trans>
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
              {catalogLoaded && !category ? (
                <div className="mt-10 flex justify-center">
                  <a
                    href={submitPluginUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-body-sm text-muted-foreground hover:text-foreground"
                  >
                    <Trans>Submit a plugin</Trans>
                    <ArrowUpRight size={14} />
                  </a>
                </div>
              ) : null}
            </>
          )}
        </div>
        <McpSignInWaiting className="mx-4 mb-4 sm:mx-8" /* Krypton fork hook */ />
      </DialogContent>
    </Dialog>
  );
}
