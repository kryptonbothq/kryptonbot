// Krypton fork, November 2026: Settings > MCP's "What's in the catalog" for the open-source edition
// (owner 2026-11-07 for Krypton Cloud: "our catalog with real icons etc and laod more, proreoply
// with filter and categories"). The same cards as Integrations and onboarding (real icons, names,
// text, Connect), a search box, category chips and a flat list paged with Load more. Connecting
// stays in Integrations. Only the open-source catalog lists here; Krypton Cloud's apps do not.
import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@krypton/contracts";
import type { PluginCategory } from "@krypton/core";
import { PLUGIN_CATEGORIES, pluginCategory } from "@krypton/core";
import { freeCatalogPlugins, freeLocalPlugins } from "@krypton/core/krypton-catalog-source";
import { Button, Input, Skeleton } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useSpaceQueries } from "../lib/query/query";
import { FreeAppRow } from "./krypton-catalog-apps";
import { ChipGroup } from "./krypton-chip-group";

/** Cards per page; Load more adds as many again. */
export const MCP_CATALOG_PAGE = 24;

const NO_PLUGINS: PluginMarketplaceEntry[] = [];
const NO_MANAGED: ConnectionCatalogItem[] = [];
const MORE = "other";

type Row = {
  id: string;
  name: string;
  description: string;
  logo: string | null;
  local: boolean;
  category: string;
};

const row = (
  id: string,
  name: string,
  description: string,
  logo: string | null,
  local: boolean,
  category: PluginCategory | null,
): Row => ({ id, name, description, logo, local, category: category ?? MORE });

export function KryptonMcpCatalog({
  plugins: givenPlugins,
  managedApps: givenManaged,
}: {
  /** Cards to show instead of this workspace's (tests). */
  plugins?: PluginMarketplaceEntry[];
  managedApps?: ConnectionCatalogItem[];
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const pluginsQuery = useQuery({
    ...queries.marketplace.catalog.queryOptions({ input: { query: "" }, staleTime: 60_000 }),
    enabled: !givenPlugins,
  });
  const managedQuery = useQuery({
    ...queries.connections.catalog.queryOptions({ input: {} }),
    staleTime: 60_000,
    retry: false,
    enabled: !givenManaged,
  });
  const plugins = givenPlugins ?? pluginsQuery.data?.entries ?? NO_PLUGINS;
  const managedApps = givenManaged ?? managedQuery.data ?? NO_MANAGED;
  const loading = !givenPlugins && pluginsQuery.isPending;
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<string | null>(null);
  const [shown, setShown] = useState(MCP_CATALOG_PAGE);
  const searchId = useId();
  const listId = useId();
  const number = new Intl.NumberFormat(i18n.locale || "en");
  const needle = query.trim().toLowerCase();
  // A new search or category starts from the first page.
  const search = (value: string) => {
    setQuery(value);
    setShown(MCP_CATALOG_PAGE);
  };
  const pick = (value: string | null) => {
    setOnly(value);
    setShown(MCP_CATALOG_PAGE);
  };

  const labels: Record<string, string> = {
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
    [MORE]: t`More`,
  };
  const woo = t`Connect your own store: orders, products and customers.`;
  const rows = useMemo<Row[]>(() => {
    const connectable = freeCatalogPlugins(plugins, managedApps);
    const listed = new Set(connectable.map((entry) => entry.name));
    return [
      // WooCommerce connects a merchant's own store, free for everyone (connect form in Integrations).
      row("woocommerce", "WooCommerce", woo, null, false, "sales"),
      ...managedApps.map((item) =>
        row(
          item.slug,
          item.name,
          "",
          item.logo,
          false,
          pluginCategory({ name: item.slug, category: null }),
        ),
      ),
      ...connectable.map((entry) =>
        row(
          entry.name,
          entry.displayName,
          entry.description,
          entry.logo,
          false,
          pluginCategory(entry),
        ),
      ),
      ...freeLocalPlugins(plugins, managedApps)
        .filter((entry) => !listed.has(entry.name))
        .map((entry) =>
          row(
            entry.name,
            entry.displayName,
            entry.description,
            entry.logo,
            true,
            pluginCategory(entry),
          ),
        ),
    ];
  }, [plugins, managedApps, woo]);
  const chips = [
    { id: null as string | null, label: t`All` },
    ...[...PLUGIN_CATEGORIES, MORE]
      .filter((name) => rows.some((entry) => entry.category === name))
      .map((name) => ({ id: name as string | null, label: labels[name] ?? name })),
  ];
  const list = useMemo(
    () =>
      rows.filter(
        (entry) =>
          (!only || entry.category === only) &&
          (!needle || `${entry.name} ${entry.description}`.toLowerCase().includes(needle)),
      ),
    [rows, only, needle],
  );
  const page = list.slice(0, shown);
  const more = list.length - page.length;
  const total = number.format(rows.length);
  const showing = number.format(page.length);
  const of = number.format(list.length);

  return (
    <section
      aria-labelledby="krypton-mcp-catalog-title"
      className="flex flex-col gap-3 rounded-xl border border-border p-4"
      data-testid="krypton-mcp-catalog"
    >
      <div>
        <h3 id="krypton-mcp-catalog-title" className="text-body font-medium">
          <Trans>What's in the catalog</Trans>
        </h3>
        <p className="mt-0.5 text-label text-muted-foreground">
          {loading ? (
            <Trans>Loading apps…</Trans>
          ) : (
            <Trans>{total} apps your bots can use. Connect them in Integrations.</Trans>
          )}
        </p>
      </div>
      <div className="relative">
        <label htmlFor={searchId} className="sr-only">
          <Trans>Search apps</Trans>
        </label>
        <Search
          size={15}
          aria-hidden="true"
          className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={searchId}
          type="search"
          value={query}
          placeholder={t`Search apps`}
          onChange={(event) => search(event.target.value)}
          aria-controls={listId}
          className="ps-9 [&::-webkit-search-cancel-button]:[filter:grayscale(1)]"
          data-testid="mcp-catalog-search"
        />
      </div>
      {chips.length > 1 ? (
        <ChipGroup label={t`Categories`} chips={chips} value={only} onChange={pick} />
      ) : null}
      <p className="sr-only" role="status" data-testid="mcp-catalog-status">
        {loading ? "" : t`Showing ${showing} of ${of} apps`}
      </p>
      {loading ? (
        <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2" aria-busy="true">
          {Array.from({ length: 4 }, (_, position) => (
            <li key={position}>
              <Skeleton className="h-[76px] rounded-xl" />
            </li>
          ))}
        </ul>
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-6 text-center">
          <p className="text-body font-medium">
            {needle ? <Trans>No apps match your search.</Trans> : <Trans>No apps here yet.</Trans>}
          </p>
          {needle ? (
            <Button variant="outline" size="sm" className="mt-3" onClick={() => search("")}>
              <Trans>Clear search</Trans>
            </Button>
          ) : null}
        </div>
      ) : (
        <ul
          id={listId}
          className="grid grid-cols-1 gap-2.5 md:grid-cols-2"
          data-testid="mcp-catalog-list"
        >
          {page.map((entry) => (
            <FreeAppRow
              key={entry.id}
              id={entry.id}
              name={entry.name}
              description={entry.description}
              logo={entry.logo}
              local={entry.local}
            />
          ))}
        </ul>
      )}
      {more > 0 ? (
        <Button
          variant="outline"
          className="w-full"
          aria-controls={listId}
          onClick={() => setShown((count) => count + MCP_CATALOG_PAGE)}
          data-testid="mcp-catalog-more"
        >
          <Trans>
            Load more ({showing} of {of})
          </Trans>
        </Button>
      ) : null}
    </section>
  );
}
