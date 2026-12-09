// Krypton fork, October 2026: Settings, Usage, "Activity": runs, model calls, tokens and cost since
// the first recorded call, then the same per model. A figure only some calls reported shows what
// was reported and how many calls that covers; one no call reported says why instead of "—".
// Counts read short (19.7B, 189K); the exact figure is the hover title. "By connection" says which
// of the member's connections served those calls, with each one's share of them.
import type { UsageSummary } from "@krypton/contracts";
import { Button } from "@krypton/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@krypton/ui-web/components/ui/table";
import { Trans, useLingui } from "@lingui/react/macro";
import type { RefObject } from "react";

type Figure =
  | { kind: "value"; text: string; exact?: string }
  | { kind: "partial"; text: string; exact?: string; covered: number; calls: number }
  | { kind: "none" };

/** The complete total, else the sum over calls that reported it, else nothing to show. */
export function usageFigure(
  complete: number | null | undefined,
  tracked: number | undefined,
  covered: number | undefined,
  calls: number,
  format: (value: number) => string,
  exactFormat?: (value: number) => string,
): Figure {
  const exact = (value: number) => (exactFormat ? { exact: exactFormat(value) } : {});
  if (complete != null) return { kind: "value", text: format(complete), ...exact(complete) };
  if (tracked !== undefined && covered)
    return { kind: "partial", text: format(tracked), ...exact(tracked), covered, calls };
  return { kind: "none" };
}

const TILE = "rounded-lg border border-border px-3 py-2.5";

function Tile({
  label,
  value,
  hint,
  title,
  muted = false,
}: {
  label: string;
  value: string;
  hint: string;
  title?: string;
  /** No figure to show: the value is a reason, so it reads quieter than a number. */
  muted?: boolean;
}) {
  return (
    <div className={TILE}>
      <dt className="text-body-sm text-muted-foreground">{label}</dt>
      <dd
        title={title}
        className={`mt-1 font-medium tabular-nums break-words ${
          muted
            ? "text-body-lg text-muted-foreground"
            : "text-body-lg text-foreground sm:text-heading3"
        }`}
      >
        {value}
      </dd>
      <dd className="mt-0.5 text-label leading-snug text-muted-foreground">{hint}</dd>
    </div>
  );
}

export function UsageSettingsPanel({
  usage,
  panelRef,
  error = false,
  onRetry,
}: {
  usage?: UsageSummary | null;
  panelRef?: RefObject<HTMLDivElement | null>;
  error?: boolean;
  onRetry?: () => void;
}) {
  const { t, i18n } = useLingui();
  const locale = i18n.locale || "en";
  const count = new Intl.NumberFormat(locale);
  const short = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const usd = new Intl.NumberFormat(locale, { style: "currency", currency: "USD" });
  const full = (value: number) => count.format(value);
  const number = (value: number) => short.format(value);
  const cost = (value: number) =>
    value > 0 && value < 0.01 ? `<${usd.format(0.01)}` : usd.format(value);
  const since = usage?.since ? new Date(usage.since) : null;
  const sinceText =
    since && !Number.isNaN(since.getTime())
      ? new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(since)
      : null;
  const models = usage?.models ?? [];
  const connections = usage?.connections ?? [];
  const calls = usage?.modelCalls ?? 0;

  const coverage = (figure: Extract<Figure, { kind: "partial" }>) => {
    const share = `${Math.max(1, Math.floor((figure.covered / figure.calls) * 100))}%`;
    return t`Reported on ${share} of calls`;
  };
  const tokens = usage
    ? usageFigure(usage.totalTokens, usage.trackedTokens, usage.tokenCalls, calls, number, full)
    : null;
  const spend = usage
    ? usageFigure(usage.costUsd, usage.trackedCostUsd, usage.costCalls, calls, cost)
    : null;

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby="usage-activity-title"
      aria-busy={!usage && !error}
      data-testid="usage-settings"
      className="rounded-xl border border-border px-4 py-4 outline-none"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3
          id="usage-activity-title"
          className="text-body-sm font-medium tracking-wide text-muted-foreground uppercase"
        >
          <Trans>Activity</Trans>
        </h3>
        {sinceText ? (
          <span className="text-body-sm text-muted-foreground" data-testid="usage-since">
            <Trans>Since {sinceText}</Trans>
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-body-sm text-muted-foreground">
        <Trans>What your bots did in this workspace.</Trans>
      </p>

      {error && !usage ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-body-sm">
          <span className="text-destructive">
            <Trans>Couldn't load your activity.</Trans>
          </span>
          {onRetry ? (
            <Button size="sm" variant="outline" onClick={onRetry}>
              <Trans>Try again</Trans>
            </Button>
          ) : null}
        </div>
      ) : !usage || !tokens || !spend ? (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="usage-loading">
          {[0, 1, 2, 3].map((key) => (
            <div key={key} className={`${TILE} h-[84px] animate-pulse bg-muted/50`} />
          ))}
        </div>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="usage-tiles">
            <Tile
              label={t`Runs`}
              value={number(usage.runs)}
              title={full(usage.runs)}
              hint={t`One run is one task you gave a bot.`}
            />
            <Tile
              label={t`Model calls`}
              value={number(calls)}
              title={full(calls)}
              hint={t`AI requests made during those runs.`}
            />
            <Tile
              label={t`Tokens`}
              value={tokens.kind === "none" ? t`Not reported` : tokens.text}
              title={tokens.kind === "none" ? undefined : tokens.exact}
              muted={tokens.kind === "none"}
              hint={
                tokens.kind === "partial"
                  ? coverage(tokens)
                  : tokens.kind === "none"
                    ? t`The AI provider didn't report token counts.`
                    : t`Text read and written by the AI.`
              }
            />
            <Tile
              label={t`Cost`}
              value={spend.kind === "none" ? t`Not tracked` : spend.text}
              muted={spend.kind === "none"}
              hint={
                spend.kind === "partial"
                  ? coverage(spend)
                  : spend.kind === "none"
                    ? t`No price on these calls, as with your own key or subscription.`
                    : t`What these calls cost at provider prices.`
              }
            />
          </dl>
          {calls === 0 ? (
            <p className="mt-3 text-body-sm text-muted-foreground" data-testid="usage-empty">
              <Trans>No activity yet. It shows here once your bots start working.</Trans>
            </p>
          ) : null}
          {models.length > 0 ? (
            <div className="mt-4 hidden overflow-x-auto rounded-lg border border-border px-2 sm:block">
              <Table className="text-body">
                <caption className="sr-only">
                  <Trans>Activity by model</Trans>
                </caption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead scope="col" className="text-start text-muted-foreground">
                      <Trans>Model</Trans>
                    </TableHead>
                    <TableHead scope="col" className="text-end text-muted-foreground">
                      <Trans>Calls</Trans>
                    </TableHead>
                    <TableHead scope="col" className="text-end text-muted-foreground">
                      <Trans>Tokens</Trans>
                    </TableHead>
                    <TableHead scope="col" className="text-end text-muted-foreground">
                      <Trans>Cost</Trans>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {models.map((row) => (
                    <TableRow key={`${row.provider}:${row.model}`} className="hover:bg-transparent">
                      <TableCell>
                        <div className="text-foreground">{row.model}</div>
                        <div className="text-label text-muted-foreground">{row.provider}</div>
                      </TableCell>
                      <TableCell className="text-end tabular-nums" title={full(row.modelCalls)}>
                        {number(row.modelCalls)}
                      </TableCell>
                      <FigureCell
                        figure={usageFigure(
                          row.totalTokens,
                          row.trackedTokens,
                          row.tokenCalls,
                          row.modelCalls,
                          number,
                          full,
                        )}
                        none={t`Not reported`}
                        coverage={coverage}
                      />
                      <FigureCell
                        figure={usageFigure(
                          row.costUsd,
                          row.trackedCostUsd,
                          row.costCalls,
                          row.modelCalls,
                          cost,
                        )}
                        none={t`Not tracked`}
                        coverage={coverage}
                      />
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
          {models.length > 0 ? (
            // A phone gets one card per model instead of a table it would have to scroll.
            <ul
              className="mt-4 flex flex-col gap-2 sm:hidden"
              aria-label={t`Activity by model`}
              data-testid="usage-model-cards"
            >
              {models.map((row) => {
                const rowTokens = usageFigure(
                  row.totalTokens,
                  row.trackedTokens,
                  row.tokenCalls,
                  row.modelCalls,
                  number,
                  full,
                );
                const rowCost = usageFigure(
                  row.costUsd,
                  row.trackedCostUsd,
                  row.costCalls,
                  row.modelCalls,
                  cost,
                );
                return (
                  <li key={`${row.provider}:${row.model}`} className={TILE}>
                    <div className="text-body break-all text-foreground">{row.model}</div>
                    <div className="text-label text-muted-foreground">{row.provider}</div>
                    <dl className="mt-2 grid grid-cols-3 gap-2 text-body-sm">
                      <div>
                        <dt className="text-muted-foreground">{t`Calls`}</dt>
                        <dd className="tabular-nums text-foreground" title={full(row.modelCalls)}>
                          {number(row.modelCalls)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">{t`Tokens`}</dt>
                        <dd
                          className={
                            rowTokens.kind === "none"
                              ? "text-muted-foreground"
                              : "tabular-nums text-foreground"
                          }
                        >
                          {rowTokens.kind === "none" ? t`Not reported` : rowTokens.text}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">{t`Cost`}</dt>
                        <dd
                          className={
                            rowCost.kind === "none"
                              ? "text-muted-foreground"
                              : "tabular-nums text-foreground"
                          }
                        >
                          {rowCost.kind === "none" ? t`Not tracked` : rowCost.text}
                        </dd>
                      </div>
                    </dl>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {connections.length > 0 && calls > 0 ? (
            <ConnectionUsage connections={connections} calls={calls} number={number} full={full} />
          ) : null}
        </>
      )}
    </section>
  );
}

/** Which connection served the calls, so a subscription's used percent can be traced to it. */
function ConnectionUsage({
  connections,
  calls,
  number,
  full,
}: {
  connections: NonNullable<UsageSummary["connections"]>;
  calls: number;
  number: (value: number) => string;
  full: (value: number) => string;
}) {
  const { t } = useLingui();
  return (
    <div className="mt-4" data-testid="usage-connections">
      <h4 className="text-body-sm font-medium text-muted-foreground">
        <Trans>By connection</Trans>
      </h4>
      <ul className="mt-1.5 divide-y divide-border rounded-lg border border-border">
        {connections.map((row) => {
          const share = `${Math.round((row.modelCalls / calls) * 100)}%`;
          const callCount = number(row.modelCalls);
          const name = row.label ?? row.provider;
          const detail = !row.credentialId
            ? t`Included AI, or calls from before connections were recorded`
            : row.label === null
              ? t`Removed connection`
              : row.provider;
          return (
            <li
              key={`${row.credentialId ?? ""}:${row.provider}`}
              className="flex items-center justify-between gap-3 px-3 py-2 text-body-sm"
            >
              <div className="min-w-0">
                <div className="truncate text-foreground">{name}</div>
                <div className="text-label text-muted-foreground">{detail}</div>
              </div>
              <div className="shrink-0 text-end tabular-nums">
                <div className="text-foreground">{share}</div>
                <div className="text-label text-muted-foreground" title={full(row.modelCalls)}>
                  {t`${callCount} calls`}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function FigureCell({
  figure,
  none,
  coverage,
}: {
  figure: Figure;
  none: string;
  coverage: (figure: Extract<Figure, { kind: "partial" }>) => string;
}) {
  if (figure.kind === "none")
    return <TableCell className="text-end text-body-sm text-muted-foreground">{none}</TableCell>;
  return (
    <TableCell className="text-end tabular-nums" title={figure.exact}>
      {figure.text}
      {figure.kind === "partial" ? (
        <div className="text-label text-muted-foreground">{coverage(figure)}</div>
      ) : null}
    </TableCell>
  );
}
