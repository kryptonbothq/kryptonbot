// Krypton fork, November 2026: Settings, Logs. Every model call the member's bots made, newest
// first, from the slim usage record (time, model, tokens, cost, latency, how it ended). A row
// opens a drawer with the breakdown; the prompt and reply are not stored here, so the drawer
// links to the chat that holds them. The model name opens its page on the Krypton site in a new tab.
import type { Bot, UsageLog, UsageLogDetail } from "@krypton/contracts";
import { Button } from "@krypton/ui-web";
import { NativeSelect, NativeSelectOption } from "@krypton/ui-web/components/ui/native-select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@krypton/ui-web/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@krypton/ui-web/components/ui/table";
import { Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useSpaceQueries } from "../lib/query/query";
import { errorText } from "../lib/query/user-error";

const PAGE_SIZE = 25;
const DAY_MS = 24 * 60 * 60 * 1000;
const RANGES = {
  all: null,
  day: DAY_MS,
  week: 7 * DAY_MS,
  month: 30 * DAY_MS,
} as const;
type Range = keyof typeof RANGES;

export type CallStatus = "ok" | "failed" | "cancelled";

/** How a call ended; unknown (older rows, other runtimes) reads as nothing rather than as success. */
export function callStatus(finishReason: string | null): CallStatus | null {
  if (!finishReason) return null;
  if (finishReason === "error") return "failed";
  if (finishReason === "aborted") return "cancelled";
  return "ok";
}

export function formatLatency(ms: number | null): string | null {
  if (ms === null) return null;
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

function useFormats() {
  const { i18n } = useLingui();
  const locale = i18n.locale || "en";
  const count = new Intl.NumberFormat(locale);
  const usd = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
  const when = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "medium",
  });
  return {
    tokens: (value: number | null) => (value === null ? "—" : count.format(value)),
    cost: (value: number | null) => (value === null ? "—" : usd.format(value)),
    time: (iso: string) => when.format(new Date(iso)),
  };
}

function useStatusLabel() {
  const { t } = useLingui();
  return (status: CallStatus | null) =>
    status === "ok"
      ? t`OK`
      : status === "failed"
        ? t`Failed`
        : status === "cancelled"
          ? t`Cancelled`
          : "—";
}

function ModelName({
  log,
  className = "",
}: {
  log: Pick<UsageLog, "provider" | "model">;
  className?: string;
}) {
  return <span className={`break-all ${className}`}>{log.model}</span>;
}

/** The host that served the call when the provider says, else the provider. */
function providerLabel(log: Pick<UsageLog, "provider">, served: string | null | undefined) {
  return served ?? log.provider;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border py-2 last:border-b-0">
      <dt className="text-body-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-end text-body-sm tabular-nums break-words">{children}</dd>
    </div>
  );
}

function botLabel(bot: Bot | undefined, fallback: string) {
  return bot?.name ?? fallback;
}

export function UsageLogDrawer({
  log,
  detail,
  detailLoading,
  detailFailed = false,
  bot,
  botsLoading = false,
  onClose,
}: {
  log: UsageLog | null;
  detail: UsageLogDetail | undefined;
  detailLoading: boolean;
  detailFailed?: boolean;
  bot: Bot | undefined;
  botsLoading?: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const format = useFormats();
  const statusLabel = useStatusLabel();
  const row = detail ?? log;
  // The provider's own record fills what an older row never stored.
  const latency = row?.latencyMs ?? detail?.upstream?.latencyMs ?? null;
  const finish = row?.finishReason ?? detail?.upstream?.finishReason ?? null;
  return (
    <Sheet open={log !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        className="w-full gap-0 overflow-y-auto p-5 sm:max-w-md"
        data-testid="usage-log-drawer"
      >
        {row ? (
          <>
            <SheetTitle className="pe-8 text-body-lg font-medium">
              <ModelName log={row} />
            </SheetTitle>
            <SheetDescription className="mt-1 text-body-sm">
              {format.time(row.createdAt)}
            </SheetDescription>
            <dl className="mt-4">
              <Fact label={t`Provider`}>{providerLabel(row, detail?.upstream?.provider)}</Fact>
              <Fact label={t`Status`}>{statusLabel(callStatus(finish))}</Fact>
              <Fact label={t`Input tokens`}>{format.tokens(row.inputTokens)}</Fact>
              <Fact label={t`Output tokens`}>{format.tokens(row.outputTokens)}</Fact>
              <Fact label={t`Reasoning tokens`}>{format.tokens(row.reasoningTokens)}</Fact>
              <Fact label={t`Cache read`}>{format.tokens(row.cacheReadTokens)}</Fact>
              <Fact label={t`Cache write`}>{format.tokens(row.cacheWriteTokens)}</Fact>
              <Fact label={t`Total tokens`}>{format.tokens(row.totalTokens)}</Fact>
              <Fact label={t`Provider cost`}>{format.cost(row.costUsd)}</Fact>
              {row.creditsUsd !== null ? (
                <Fact label={t`Credits used`}>{format.cost(row.creditsUsd)}</Fact>
              ) : null}
              <Fact label={t`Latency`}>{formatLatency(latency) ?? "—"}</Fact>
              <Fact label={t`Finish reason`}>{finish ?? "—"}</Fact>
              <Fact label={t`Bot`}>
                {botLabel(bot, row.botId && !botsLoading ? t`Deleted bot` : "—")}
              </Fact>
              <Fact label={t`Generation ID`}>
                {detail ? (
                  (detail.providerRequestId ?? "—")
                ) : detailLoading ? (
                  <span className="text-muted-foreground">…</span>
                ) : detailFailed ? (
                  <span role="alert" className="text-destructive">
                    <Trans>Could not load</Trans>
                  </span>
                ) : (
                  "—"
                )}
              </Fact>
            </dl>
            {row.botId && bot ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-5 self-start"
                render={<Link to={`/app/${row.botId}`} />}
              >
                <Trans>Open the chat</Trans>
              </Button>
            ) : null}
            {row.botId && bot ? (
              <p className="mt-2 text-label text-muted-foreground">
                <Trans>
                  The prompt and reply are not copied here. They are in this bot's conversation,
                  around the time above.
                </Trans>
              </p>
            ) : null}
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

export function UsageLogsPanel() {
  const { t } = useLingui();
  const format = useFormats();
  const statusLabel = useStatusLabel();
  const queries = useSpaceQueries();
  const [range, setRange] = useState<Range>("all");
  const [modelKey, setModelKey] = useState("");
  const [selected, setSelected] = useState<UsageLog | null>(null);
  // Fixed per choice, so the query key does not change on every render.
  const from = useMemo(
    () =>
      RANGES[range] === null ? undefined : new Date(Date.now() - RANGES[range]!).toISOString(),
    [range],
  );
  const [provider, model] = modelKey
    ? (modelKey.split("|", 2) as [string, string])
    : [undefined, undefined];
  const summary = useQuery(queries.usage.summary.queryOptions());
  const botsQuery = useQuery(queries.bots.list.queryOptions());
  const bots = useMemo(
    () => new Map((botsQuery.data ?? []).map((bot) => [bot.id, bot])),
    [botsQuery.data],
  );
  const listing = useInfiniteQuery(
    queries.usage.logs.infiniteOptions({
      input: (cursor: string | undefined) => ({
        limit: PAGE_SIZE,
        ...(cursor ? { cursor } : {}),
        ...(provider ? { provider, model } : {}),
        ...(from ? { from } : {}),
      }),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (page) => page.nextCursor ?? undefined,
    }),
  );
  const detail = useQuery({
    ...queries.usage.logDetail.queryOptions({
      input: { id: selected?.id ?? "" },
    }),
    enabled: selected !== null,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const items = listing.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = Boolean(modelKey) || range !== "all";
  const models = summary.data?.models ?? [];

  return (
    <section
      aria-labelledby="usage-logs-title"
      data-testid="usage-logs"
      className="rounded-xl border border-border px-4 py-4"
    >
      <h3
        id="usage-logs-title"
        className="text-body-sm font-medium tracking-wide text-muted-foreground uppercase"
      >
        <Trans>Logs</Trans>
      </h3>
      <p className="mt-1 text-body-sm text-muted-foreground">
        <Trans>Every model call your bots made, newest first.</Trans>
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <NativeSelect
          size="sm"
          aria-label={t`Filter by model`}
          value={modelKey}
          onChange={(event) => setModelKey(event.target.value)}
          className="max-w-full"
        >
          <NativeSelectOption value="">{t`All models`}</NativeSelectOption>
          {models.map((row) => (
            <NativeSelectOption
              key={`${row.provider}|${row.model}`}
              value={`${row.provider}|${row.model}`}
            >
              {row.model}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          size="sm"
          aria-label={t`Filter by date`}
          value={range}
          onChange={(event) => setRange(event.target.value as Range)}
        >
          <NativeSelectOption value="all">{t`All time`}</NativeSelectOption>
          <NativeSelectOption value="day">{t`Last 24 hours`}</NativeSelectOption>
          <NativeSelectOption value="week">{t`Last 7 days`}</NativeSelectOption>
          <NativeSelectOption value="month">{t`Last 30 days`}</NativeSelectOption>
        </NativeSelect>
      </div>

      {listing.error && !listing.data ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 text-body-sm">
          <span className="text-destructive">
            {errorText(listing.error, t`Could not load the logs.`)}
          </span>
          <Button variant="outline" size="sm" onClick={() => void listing.refetch()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : !listing.data ? (
        <p className="mt-4 text-body-sm text-muted-foreground" aria-busy="true">
          <Trans>Loading…</Trans>
        </p>
      ) : items.length === 0 ? (
        <p className="mt-4 text-body-sm text-muted-foreground" data-testid="usage-logs-empty">
          {filtered ? (
            <Trans>No calls match these filters.</Trans>
          ) : (
            <Trans>No model calls yet.</Trans>
          )}
        </p>
      ) : (
        <>
          <Table className="mt-3">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>
                  <Trans>Time</Trans>
                </TableHead>
                <TableHead className="hidden md:table-cell">
                  <Trans>Bot</Trans>
                </TableHead>
                <TableHead>
                  <Trans>Model</Trans>
                </TableHead>
                <TableHead className="hidden text-end sm:table-cell">
                  <Trans>Tokens in / out</Trans>
                </TableHead>
                <TableHead className="text-end">
                  <Trans>Credits / cost</Trans>
                </TableHead>
                <TableHead className="hidden text-end md:table-cell">
                  <Trans>Latency</Trans>
                </TableHead>
                <TableHead className="hidden sm:table-cell">
                  <Trans>Status</Trans>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((log) => (
                <TableRow
                  key={log.id}
                  className="cursor-pointer align-top"
                  data-testid="usage-log-row"
                  onClick={(event) => {
                    // A click on the model link opens its page; it must not also open the drawer.
                    if (!(event.target as HTMLElement).closest("a")) setSelected(log);
                  }}
                >
                  <TableCell className="whitespace-normal">
                    <button
                      type="button"
                      onClick={() => setSelected(log)}
                      className="rounded text-start text-body-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      {format.time(log.createdAt)}
                    </button>
                  </TableCell>
                  <TableCell className="hidden text-body-sm md:table-cell">
                    {botLabel(
                      bots.get(log.botId ?? ""),
                      log.botId && !botsQuery.isPending ? t`Deleted bot` : "—",
                    )}
                  </TableCell>
                  <TableCell className="text-body-sm whitespace-normal">
                    <ModelName log={log} />
                    <div className="text-label text-muted-foreground">
                      {providerLabel(log, null)}
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-end text-body-sm tabular-nums sm:table-cell">
                    {format.tokens(log.inputTokens)} / {format.tokens(log.outputTokens)}
                  </TableCell>
                  <TableCell className="text-end text-body-sm tabular-nums">
                    {format.cost(log.creditsUsd ?? log.costUsd)}
                  </TableCell>
                  <TableCell className="hidden text-end text-body-sm tabular-nums md:table-cell">
                    {formatLatency(log.latencyMs) ?? "—"}
                  </TableCell>
                  <TableCell className="hidden text-body-sm sm:table-cell">
                    {statusLabel(callStatus(log.finishReason))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {listing.hasNextPage ? (
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              disabled={listing.isFetchingNextPage}
              onClick={() => void listing.fetchNextPage()}
            >
              <Trans>Load more</Trans>
            </Button>
          ) : null}
        </>
      )}

      <UsageLogDrawer
        log={selected}
        detail={detail.data}
        detailLoading={detail.isPending && !detail.isError && selected !== null}
        detailFailed={detail.isError}
        botsLoading={botsQuery.isPending}
        bot={selected?.botId ? bots.get(selected.botId) : undefined}
        onClose={() => setSelected(null)}
      />
    </section>
  );
}
