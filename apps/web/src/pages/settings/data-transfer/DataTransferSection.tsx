import type { DataTransferJob, DataTransferOverview } from "@krypton/contracts";
import { formatFileSize } from "@krypton/core";
import {
  Button,
  Disclosure,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Skeleton,
} from "@krypton/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  MoreHorizontal,
} from "lucide-react";
import { useState } from "react";
import { formatBillingDate } from "@krypton/i18n/billing";
import { rpc } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import { daysLeft, statusText } from "./data-transfer-lib";
import { ExportCard, startDownload } from "./ExportCard";
import { ImportWizard } from "./ImportWizard";
import { Card, InfoTip, InlineAlert } from "./parts";

/**
 * Settings > Export & import: move bots between Krypton Free and Krypton Cloud, or keep a
 * backup. Generic in both editions; plan limits only show where the deployment has plans.
 */
export function DataTransferSection({
  openJobId,
  openImport,
  onNavigate,
}: {
  /** `?settings=data&job=<id>` opens that job. */
  openJobId?: string | null;
  /** `?settings=data&import=1` opens the import wizard. */
  openImport?: boolean;
  onNavigate: (href: string) => void;
}) {
  const { t } = useLingui();
  const overview = useQuery({
    queryKey: ["data-transfer", "overview"],
    queryFn: () => rpc.dataTransfer.overview(),
  });
  const [wizard, setWizard] = useState<{ job: DataTransferJob | null } | null>(
    openImport ? { job: null } : null,
  );
  const [openedJob, setOpenedJob] = useState(openJobId ?? null);
  const linkedJob = useQuery({
    queryKey: ["data-transfer", "job", openedJob],
    queryFn: () => rpc.dataTransfer.get({ jobId: openedJob! }),
    enabled: Boolean(openedJob),
  });
  if (linkedJob.data && linkedJob.data.kind === "import" && !wizard) {
    setWizard({ job: linkedJob.data });
    setOpenedJob(null);
  }

  if (overview.isPending)
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-6 w-48" />
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </div>
    );
  if (overview.isError)
    return (
      <InlineAlert
        tone="error"
        action={
          <Button size="sm" variant="outline" onClick={() => void overview.refetch()}>
            {t`Retry`}
          </Button>
        }
      >
        {errorText(overview.error, t`Couldn't load Export & import.`)}
      </InlineAlert>
    );
  const data = overview.data;
  if (!data.enabled)
    return <InlineAlert>{t`Export & import isn't turned on for this server yet.`}</InlineAlert>;

  if (wizard)
    return (
      <ImportWizard
        overview={data}
        initialJob={wizard.job}
        onNavigate={onNavigate}
        onClose={() => {
          setWizard(null);
          void overview.refetch();
        }}
      />
    );

  return (
    <div className="flex flex-col gap-6" data-testid="settings-data">
      <div className="flex items-start gap-1">
        <p className="text-body-sm text-muted-foreground">
          {t`Move your bots between Krypton Free and Krypton Cloud, or keep a backup.`}
        </p>
      </div>
      <div className="grid items-start gap-4 md:grid-cols-2">
        <ExportCard overview={data} />
        <ImportCard overview={data} onOpen={(job) => setWizard({ job })} onNavigate={onNavigate} />
      </div>
      <HowItWorks />
      <JobHistory overview={data} onOpenImport={(job) => setWizard({ job })} />
    </div>
  );
}

function ImportCard({
  overview,
  onOpen,
  onNavigate,
}: {
  overview: DataTransferOverview;
  onOpen: (job: DataTransferJob | null) => void;
  onNavigate: (href: string) => void;
}) {
  const { t } = useLingui();
  const running = overview.running.find((job) => job.kind === "import") ?? null;
  return (
    <Card
      testId="data-import-card"
      title={t`Import`}
      description={t`Bring data from another Krypton.`}
      info={
        <InfoTip label={t`Import`}>
          {t`Works with exports from Krypton Free and Krypton Cloud. Nothing changes until you review and start it.`}
        </InfoTip>
      }
    >
      {overview.importBlocked ? (
        <InlineAlert
          tone="warning"
          action={
            <Button size="sm" variant="outline" onClick={() => onNavigate("?settings=billing")}>
              {t`Open billing`}
            </Button>
          }
        >
          {t`Billing needs attention before importing. Export still works.`}
        </InlineAlert>
      ) : running ? (
        <div className="flex flex-col gap-2">
          <p className="text-body text-foreground">{statusText(running)}</p>
          <Button className="min-h-11 self-start sm:min-h-9" onClick={() => onOpen(running)}>
            {t`Open import`}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Button
            className="min-h-11 self-start sm:min-h-9"
            onClick={() => onOpen(null)}
            disabled={overview.limits.importsLeftToday === 0}
          >
            <ArrowUpFromLine aria-hidden="true" />
            {t`Choose a .zip`}
          </Button>
          <p className="text-label text-muted-foreground">
            {t`Importing from OpenClaw or Hermes? Use Import agent when adding a bot.`}
          </p>
        </div>
      )}
    </Card>
  );
}

function HowItWorks() {
  const { t } = useLingui();
  return (
    <Disclosure
      summary={<span className="text-body font-medium text-foreground">{t`How it works`}</span>}
    >
      <div className="mt-3 grid gap-4 text-body-sm text-muted-foreground sm:grid-cols-2">
        <div>
          <p className="mb-1 font-medium text-foreground">{t`Free to Cloud`}</p>
          <ol className="list-decimal space-y-1 ps-5">
            <li>{t`In Krypton Free, export everything.`}</li>
            <li>{t`Sign in to Krypton Cloud.`}</li>
            <li>{t`Import the file here.`}</li>
          </ol>
        </div>
        <div>
          <p className="mb-1 font-medium text-foreground">{t`Cloud to Free`}</p>
          <ol className="list-decimal space-y-1 ps-5">
            <li>{t`Export everything here.`}</li>
            <li>{t`Open your Krypton Free.`}</li>
            <li>{t`Import the file. Billing and plan items aren't included.`}</li>
          </ol>
        </div>
        <p className="sm:col-span-2">
          {t`Keys and passwords are never in the file. Connected memory comes along when the new place has memory set up; if not, it waits until you set it up and retry.`}
        </p>
      </div>
    </Disclosure>
  );
}

function JobHistory({
  overview,
  onOpenImport,
}: {
  overview: DataTransferOverview;
  onOpenImport: (job: DataTransferJob) => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const list = useInfiniteQuery({
    queryKey: ["data-transfer", "list"],
    queryFn: ({ pageParam }) =>
      rpc.dataTransfer.list({ limit: 20, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: "" as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: overview.running.length ? 5_000 : false,
  });
  const jobs = list.data?.pages.flatMap((page) => page.jobs) ?? [];
  const locale = i18n.locale || "en";

  async function act(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["data-transfer"] });
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  return (
    <section aria-label={t`History`} className="flex flex-col gap-2" data-testid="data-history">
      <h3 className="px-1 text-body font-medium text-foreground">{t`History`}</h3>
      {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}
      {list.isPending ? (
        <Skeleton className="h-14 w-full rounded-xl" />
      ) : jobs.length === 0 ? (
        <p className="px-1 text-body-sm text-muted-foreground">{t`No exports or imports yet. Your first export takes about a minute.`}</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {jobs.map((job) => {
            const left = daysLeft(job.expiresAt);
            const ok = job.status === "completed";
            const issue = job.status === "completed_with_issues" || job.status === "failed";
            return (
              <li key={job.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                <span className="inline-grid size-5 place-items-center" aria-hidden="true">
                  {ok ? (
                    <Check className="size-4 text-success" />
                  ) : issue ? (
                    <AlertTriangle className="size-4 text-warning" />
                  ) : job.kind === "export" ? (
                    <ArrowDownToLine className="size-4 text-muted-foreground" />
                  ) : (
                    <ArrowUpFromLine className="size-4 text-muted-foreground" />
                  )}
                </span>
                <div className="min-w-0 flex-1 text-body-sm">
                  <p className="truncate text-foreground">
                    {job.kind === "export" ? t`Export` : t`Import`} · {job.scopeLabel}
                    {job.incremental ? ` · ${t`changes only`}` : ""}
                  </p>
                  <p className="text-muted-foreground">
                    {formatBillingDate(job.createdAt, locale)} · {statusText(job)}
                    {job.archiveBytes && job.kind === "export"
                      ? ` · ${formatFileSize(job.archiveBytes)}`
                      : ""}
                    {job.canDownload && left !== null
                      ? ` · ${left <= 1 ? t`deletes tomorrow` : t`deletes in ${left} days`}`
                      : ""}
                    {job.status === "expired"
                      ? ` · ${t`file deleted after ${overview.limits.retentionDays} days`}`
                      : ""}
                  </p>
                </div>
                {job.canDownload ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11 sm:min-h-8"
                    onClick={() => act(() => startDownload(job.id))}
                  >
                    {t`Download`}
                  </Button>
                ) : job.kind === "import" &&
                  (job.canRetry ||
                    job.canResume ||
                    !["completed", "expired"].includes(job.status)) ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11 sm:min-h-8"
                    onClick={() => onOpenImport(job)}
                  >
                    {job.canRetry ? t`Fix & retry` : t`Open`}
                  </Button>
                ) : null}
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t`More for this ${job.kind === "export" ? t`export` : t`import`}`}
                      />
                    }
                  >
                    <MoreHorizontal />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {job.canExtend ? (
                      <DropdownMenuItem
                        onClick={() => act(() => rpc.dataTransfer.extend({ jobId: job.id }))}
                      >{t`Keep 7 more days`}</DropdownMenuItem>
                    ) : null}
                    {job.canCancel ? (
                      <DropdownMenuItem
                        onClick={() => act(() => rpc.dataTransfer.cancel({ jobId: job.id }))}
                      >{t`Cancel`}</DropdownMenuItem>
                    ) : null}
                    {job.kind === "import" ? (
                      <DropdownMenuItem
                        onClick={() => onOpenImport(job)}
                      >{t`Details`}</DropdownMenuItem>
                    ) : null}
                    {!job.canCancel ? (
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => act(() => rpc.dataTransfer.delete({ jobId: job.id }))}
                      >
                        {t`Delete file now`}
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      )}
      {list.hasNextPage ? (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          onClick={() => void list.fetchNextPage()}
        >
          {t`Show more`}
        </Button>
      ) : null}
    </section>
  );
}
