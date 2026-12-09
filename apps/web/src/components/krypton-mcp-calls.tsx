// Krypton fork, November 2026: owner 2026-11-05, the Integrations header's MCP calls pill for the
// open-source edition. It counts this month's catalog app calls, all free: no limit, no price and
// no plan, so its popover only says what counts.
import { Popover, PopoverContent, PopoverTrigger } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Cable, ChevronDown } from "lucide-react";
import { useSpaceQueries } from "../lib/query/query";
import { KryptonMcpCatalog } from "./krypton-mcp-catalog";

/** Integrations header: "MCP 1,234 · Free" (compact on a phone); the popover says what counts. */
export function KryptonMcpCallsPill() {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const { data } = useQuery({ ...queries.mcp.callsThisMonth.queryOptions(), staleTime: 60_000 });
  if (!data) return null;
  const locale = i18n.locale || "en";
  const used = new Intl.NumberFormat(locale).format(data.calls);
  const compact = new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(data.calls);
  return (
    <Popover>
      <PopoverTrigger
        data-testid="krypton-mcp-calls-pill"
        aria-label={t`MCP calls this month: ${used}, all free. Show details`}
        className="-my-1 inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/70 px-2.5 text-body-sm font-medium text-foreground outline-none hover:border-foreground/25 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Cable aria-hidden="true" className="size-4 text-muted-foreground" />
        <span aria-hidden="true" className="tabular-nums" dir="ltr">
          <span className="hidden sm:inline">MCP {used}</span>
          <span className="sm:hidden">{compact}</span>
        </span>
        <span aria-hidden="true" className="text-muted-foreground">
          · <Trans>Free</Trans>
        </span>
        <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 max-w-[calc(100vw-2rem)] gap-2 p-3"
        data-testid="krypton-mcp-calls-popover"
      >
        <p className="text-body font-medium">
          <Trans>MCP calls this month</Trans>
        </p>
        <p className="text-body-sm tabular-nums" data-testid="krypton-mcp-calls-used">
          {t`${used} calls, all free`}
        </p>
        <p className="text-label text-muted-foreground">
          <Trans>Catalog apps are free, with no monthly limit.</Trans>
        </p>
        <p className="text-label text-muted-foreground">
          <Trans>Only Krypton catalog app calls count. Your own MCP servers are free.</Trans>
        </p>
      </PopoverContent>
    </Popover>
  );
}

/** Settings > MCP: this month's calls (all free), then what the catalog holds. */
export function KryptonMcpSettingsPanel() {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const { data } = useQuery({ ...queries.mcp.callsThisMonth.queryOptions(), staleTime: 60_000 });
  const used = data ? new Intl.NumberFormat(i18n.locale || "en").format(data.calls) : null;
  return (
    <div className="flex flex-col gap-4" data-testid="settings-mcp">
      {used ? (
        <section
          className="flex flex-col gap-1 rounded-xl border border-border p-4"
          aria-labelledby="krypton-mcp-calls-title"
        >
          <h3 id="krypton-mcp-calls-title" className="text-body font-medium">
            <Trans>Calls this month</Trans>
          </h3>
          <p className="text-body-sm tabular-nums" data-testid="krypton-mcp-calls-used">
            {t`${used} calls, all free`}
          </p>
          <p className="text-label text-muted-foreground">
            <Trans>Catalog apps are free, with no monthly limit.</Trans>
          </p>
        </section>
      ) : null}
      <KryptonMcpCatalog />
    </div>
  );
}
