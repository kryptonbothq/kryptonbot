// Krypton fork, November 2026: the free edition's catalog cards for Integrations and the onboarding
// Apps step (owner 2026-11-01). The open-source catalog connects with no limits through the
// existing Integrations flows; Krypton Cloud's premium apps are display-only cards whose button
// opens Krypton Cloud sign-up on the MCP plan. Both screens use core premiumCatalogApps and
// freeCatalogPlugins, so they list the same cards.
import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@krypton/contracts";
import type { KryptonPremiumApp } from "@krypton/core/krypton-catalog-source";
import {
  catalogIconSrc,
  freeCatalogPlugins,
  freeLocalPlugins,
  isCatalogPopular,
  premiumCatalogApps,
} from "@krypton/core/krypton-catalog-source";
import { Badge, Button, buttonVariants, cn } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Crown } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useSpaceQueries } from "../lib/query/query";
import { CloudVersionLink } from "./integrations/catalog-lock";
import { PluginLogo, ROW_HOVER } from "./integrations/plugin-marketplace";

/** Cards per section before "Show all". */
export const SECTION_PREVIEW = 6;

export type UpgradeTarget = { href: string; external: boolean };

function PopularBadge({ id }: { id: string }) {
  return isCatalogPopular(id) ? (
    <Badge variant="secondary" className="h-5 shrink-0">
      <Trans>Popular</Trans>
    </Badge>
  ) : null;
}

/** A Krypton Cloud app: its name, text and bundled icon, and "Cloud version". No connect code. */
export function PremiumAppRow({
  app,
  upgrade,
}: {
  app: KryptonPremiumApp;
  upgrade: UpgradeTarget;
}) {
  return (
    <li
      data-testid={`app-${app.id}`}
      data-premium="true"
      className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 ${ROW_HOVER}`}
    >
      <span className="relative shrink-0 opacity-70">
        <PluginLogo name={app.name} logo={catalogIconSrc(app)} />
        <Crown
          size={14}
          aria-hidden="true"
          className="absolute -end-1 -bottom-1 rounded-full bg-background p-0.5 text-amber-500"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-body-lg font-medium text-foreground" dir="ltr">
            {app.name}
          </span>
          <PopularBadge id={app.id} />
        </span>
        {/* The vendor's own text, in English, as on krypton.bot. */}
        <span
          className="block truncate text-body-sm text-muted-foreground"
          title={app.description}
          dir="auto"
        >
          {app.description}
        </span>
      </span>
      <CloudVersionLink name={app.name} upgrade={upgrade} className="shrink-0" />
    </li>
  );
}

/** One open-source app: Connect opens Integrations, where every connect flow lives. */
export function FreeAppRow({
  id,
  name,
  description,
  logo,
  local = false,
}: {
  id: string;
  name: string;
  description: string;
  logo: string | null;
  /** A program on the user's own computer: the button says Add. */
  local?: boolean;
}) {
  const { t } = useLingui();
  return (
    <li
      data-testid={`app-${id}`}
      className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 ${ROW_HOVER}`}
    >
      <PluginLogo name={name} logo={logo} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-lg font-medium text-foreground" dir="ltr">
          {name}
        </span>
        {description ? (
          <span className="block truncate text-body-sm text-muted-foreground" dir="auto">
            {description}
          </span>
        ) : null}
      </span>
      <Link
        className={cn(buttonVariants({ size: "sm" }), "shrink-0")}
        to="/app?integrations"
        aria-label={local ? t`Add ${name}` : t`Connect ${name}`}
      >
        {local ? <Trans>Add</Trans> : <Trans>Connect</Trans>}
      </Link>
    </li>
  );
}

/** Integrations' premium section: the same cards as onboarding, after the open-source plugins. */
export function KryptonPremiumSection({
  apps,
  upgrade,
  collapsed = true,
}: {
  apps: readonly KryptonPremiumApp[];
  upgrade: UpgradeTarget;
  /** Browsing shows a preview with "Show all"; a search or category lists every match. */
  collapsed?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const count = apps.length;
  if (!count) return null;
  const shown = collapsed && !showAll ? apps.slice(0, SECTION_PREVIEW) : apps;
  return (
    <section
      data-testid="krypton-premium-section"
      aria-labelledby="krypton-premium-title"
      className="mt-8"
    >
      <div className="mb-2 px-2.5">
        <h2 id="krypton-premium-title" className="text-body-lg font-medium text-foreground">
          <Trans>Krypton Cloud apps</Trans>
        </h2>
        <p className="text-body-sm text-muted-foreground">
          <Trans>One-click apps with the MCP plan on Krypton Cloud.</Trans>
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {shown.map((app) => (
          <PremiumAppRow key={app.id} app={app} upgrade={upgrade} />
        ))}
      </ul>
      {collapsed && count > SECTION_PREVIEW ? (
        <Button
          variant="ghost"
          className="mt-3 w-full"
          aria-expanded={showAll}
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? <Trans>Show fewer apps</Trans> : <Trans>Show all {count} apps</Trans>}
        </Button>
      ) : null}
    </section>
  );
}

const NO_PLUGINS: PluginMarketplaceEntry[] = [];
const NO_MANAGED: ConnectionCatalogItem[] = [];

/** The onboarding Apps step: the open-source catalog first (connectable), then Krypton Cloud's. */
export function KryptonCatalogApps({
  upgrade,
  plugins: givenPlugins,
  managedApps: givenManaged,
}: {
  upgrade: UpgradeTarget;
  /** Cards to show instead of this workspace's (tests). */
  plugins?: PluginMarketplaceEntry[];
  managedApps?: ConnectionCatalogItem[];
}) {
  const { t } = useLingui();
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
  const free = useMemo(() => freeCatalogPlugins(plugins, managedApps), [plugins, managedApps]);
  const localPrograms = useMemo(
    () => freeLocalPlugins(plugins, managedApps),
    [plugins, managedApps],
  );
  const premium = useMemo(
    () => premiumCatalogApps({ plugins, managedApps }),
    [plugins, managedApps],
  );
  const [showAll, setShowAll] = useState(false);
  const count = managedApps.length + free.length + 1;
  const freeRows = [
    // WooCommerce connects a merchant's own store, free for everyone (connect form in Integrations).
    {
      id: "woocommerce",
      name: "WooCommerce",
      description: t`Connect your own store: orders, products and customers.`,
      logo: null,
    },
    ...managedApps.map((item) => ({
      id: item.slug,
      name: item.name,
      description: "",
      logo: item.logo,
    })),
    ...free.map((entry) => ({
      id: entry.name,
      name: entry.displayName,
      description: entry.description,
      logo: entry.logo,
    })),
  ];
  return (
    <div data-testid="krypton-catalog-apps">
      {loading ? (
        <p role="status" className="mb-3 text-body-sm text-muted-foreground">
          <Trans>Loading apps…</Trans>
        </p>
      ) : null}
      {count ? (
        <section aria-labelledby="krypton-catalog-free" data-testid="krypton-catalog-section-free">
          <h2 id="krypton-catalog-free" className="text-body-lg font-medium">
            <Trans>Open source</Trans>
          </h2>
          <p className="mb-2 text-body-sm text-muted-foreground">
            <Trans>Included, with no limits.</Trans>
          </p>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(showAll ? freeRows : freeRows.slice(0, SECTION_PREVIEW)).map((row) => (
              <FreeAppRow key={row.id} {...row} />
            ))}
          </ul>
          {count > SECTION_PREVIEW ? (
            <Button
              variant="ghost"
              className="mt-3 w-full"
              aria-expanded={showAll}
              onClick={() => setShowAll((value) => !value)}
            >
              {showAll ? <Trans>Show fewer apps</Trans> : <Trans>Show all {count} apps</Trans>}
            </Button>
          ) : null}
        </section>
      ) : null}
      {localPrograms.length ? (
        <section
          aria-labelledby="krypton-catalog-local"
          data-testid="krypton-catalog-section-local"
          className="mt-8"
        >
          <h2 id="krypton-catalog-local" className="text-body-lg font-medium">
            <Trans>Runs on your computer</Trans>
          </h2>
          <p className="mb-2 text-body-sm text-muted-foreground">
            <Trans>Programs on your own computer. Included, with no limits.</Trans>
          </p>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {localPrograms.map((entry) => (
              <FreeAppRow
                key={entry.name}
                id={entry.name}
                name={entry.displayName}
                description={entry.description}
                logo={entry.logo}
                local
              />
            ))}
          </ul>
        </section>
      ) : null}
      <KryptonPremiumSection apps={premium} upgrade={upgrade} />
    </div>
  );
}
