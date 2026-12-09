import type { DataTransferFixAction } from "@krypton/contracts";
import { Button, Disclosure } from "@krypton/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { rpc } from "../../../lib/query/rpc";
import { fixButtonLabel, fixHref, fixLabel, reasonText } from "./data-transfer-lib";

/** "What needs fixing": one group per fix with one action, items listed on demand. */
export function FixList({
  jobId,
  onNavigate,
}: {
  jobId: string;
  onNavigate: (href: string) => void;
}) {
  const { t } = useLingui();
  const summary = useQuery({
    queryKey: ["data-transfer", "fixes", jobId],
    queryFn: () => rpc.dataTransfer.items({ jobId, limit: 1 }),
  });
  if (summary.isError)
    return <p className="text-body-sm text-destructive">{t`Couldn't load the list. Try again.`}</p>;
  const fixes = Object.entries(summary.data?.fixes ?? {}).filter(
    ([, count]) => (count ?? 0) > 0,
  ) as [DataTransferFixAction, number][];
  if (!summary.data || fixes.length === 0) return null;
  return (
    <section
      aria-label={t`What needs fixing`}
      className="flex flex-col gap-2"
      data-testid="data-fix-list"
    >
      <h4 className="text-body font-medium text-foreground">{t`What needs fixing`}</h4>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {fixes.map(([fix, count]) => (
          <li key={fix} className="px-3 py-2">
            <FixGroup jobId={jobId} fix={fix} count={count} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function FixGroup({
  jobId,
  fix,
  count,
  onNavigate,
}: {
  jobId: string;
  fix: DataTransferFixAction;
  count: number;
  onNavigate: (href: string) => void;
}) {
  const { t } = useLingui();
  const href = fixHref(fix);
  const items = useInfiniteQuery({
    queryKey: ["data-transfer", "fix-items", jobId, fix],
    queryFn: ({ pageParam }) =>
      rpc.dataTransfer.items({
        jobId,
        fixAction: fix,
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "" as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: false,
  });
  const rows = items.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Disclosure
      summary={<span className="text-body text-foreground">{fixLabel(fix, count)}</span>}
      summaryClassName="min-h-9"
      onOpenChange={(open) => {
        if (open && !items.data) void items.fetchNextPage();
      }}
    >
      <div className="flex flex-col gap-2 pt-2">
        {href ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-11 self-start sm:min-h-8"
            onClick={() => onNavigate(href)}
          >
            {fixButtonLabel(fix)}
          </Button>
        ) : null}
        <ul className="flex flex-col gap-1 text-body-sm">
          {rows.map((item) => (
            <li
              key={`${item.entity}:${item.sid}`}
              className="flex flex-wrap justify-between gap-x-3"
            >
              <span className="min-w-0 truncate text-foreground">{item.label || item.entity}</span>
              {item.reason ? (
                <span className="text-muted-foreground">{reasonText(item.reason)}</span>
              ) : null}
            </li>
          ))}
        </ul>
        {items.isFetching ? (
          <span className="text-label text-muted-foreground">{t`Loading…`}</span>
        ) : null}
        {items.hasNextPage ? (
          <Button
            size="sm"
            variant="ghost"
            className="self-start"
            onClick={() => void items.fetchNextPage()}
          >
            {t`Show more`}
          </Button>
        ) : null}
      </div>
    </Disclosure>
  );
}
