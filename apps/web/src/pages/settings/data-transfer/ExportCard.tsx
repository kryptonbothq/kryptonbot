import type { DataTransferJob, DataTransferOverview, DataTransferScope } from "@krypton/contracts";
import { formatFileSize } from "@krypton/core";
import {
  Button,
  Checkbox,
  NativeSelect,
  NativeSelectOption,
  RadioGroup,
  RadioGroupItem,
  Skeleton,
} from "@krypton/ui-web";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatBillingDate } from "@krypton/i18n/billing";
import { rpc } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import { idempotencyKey, isTerminal, phaseText, useDataTransferJob } from "./data-transfer-lib";
import { Card, InfoTip, InlineAlert, Progress } from "./parts";

type What = "account" | "workspace" | "bots";

function useDebounced<T>(value: T, ms: number): T {
  const [current, setCurrent] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setCurrent(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return current;
}

export async function startDownload(jobId: string) {
  const { url } = await rpc.dataTransfer.downloadUrl({ jobId });
  // A plain navigation keeps the session cookie and lets the browser stream to disk.
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
}

export function ExportCard({ overview }: { overview: DataTransferOverview }) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const ownedWorkspaces = overview.workspaces.filter((workspace) => workspace.role === "owner");
  const [what, setWhat] = useState<What>("account");
  const [workspaceId, setWorkspaceId] = useState(overview.workspaces[0]?.id ?? "");
  const [botIds, setBotIds] = useState<string[]>([]);
  const [history, setHistory] = useState(true);
  const [semanticMemory, setSemanticMemory] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runningExport = overview.running.find((job) => job.kind === "export") ?? null;
  const [jobId, setJobId] = useState<string | null>(runningExport?.id ?? null);
  const key = useRef(idempotencyKey());
  const job = useDataTransferJob(jobId, runningExport);
  const groupId = useId();
  const botsInWorkspace = overview.bots.filter((bot) => bot.workspaceId === workspaceId);

  const scope: DataTransferScope | null = useMemo(() => {
    if (what === "account") return { kind: "account" };
    if (what === "workspace")
      return workspaceId ? { kind: "workspaces", workspaceIds: [workspaceId] } : null;
    return workspaceId && botIds.length ? { kind: "bots", workspaceId, botIds } : null;
  }, [what, workspaceId, botIds]);
  const request = useDebounced(scope ? { scope, include: { history, semanticMemory } } : null, 400);
  const estimate = useQuery({
    queryKey: ["data-transfer", "estimate", request],
    queryFn: () => rpc.dataTransfer.estimate({ ...request!, incremental: { mode: "full" } }),
    enabled: Boolean(request),
    staleTime: 30_000,
  });

  const current: DataTransferJob | undefined = job.data;
  const active = current && !isTerminal(current);
  const finished =
    current && (current.status === "completed" || current.status === "completed_with_issues");

  async function start(mode: "full" | "sinceLast") {
    if (!scope || pending) return;
    setPending(true);
    setError(null);
    try {
      const created = await rpc.dataTransfer.createExport({
        scope,
        include: { history, semanticMemory },
        incremental: { mode },
        idempotencyKey: key.current,
      });
      key.current = idempotencyKey();
      setJobId(created.id);
      await queryClient.invalidateQueries({ queryKey: ["data-transfer"] });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(false);
    }
  }

  async function cancel() {
    if (!current) return;
    try {
      await rpc.dataTransfer.cancel({ jobId: current.id });
      await job.refetch();
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function download() {
    if (!current) return;
    setError(null);
    try {
      await startDownload(current.id);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  const lastDate = overview.lastExport
    ? formatBillingDate(overview.lastExport.createdAt, i18n.locale || "en")
    : null;

  return (
    <Card
      testId="data-export-card"
      title={t`Export`}
      description={t`Download a copy of your data.`}
    >
      {active ? (
        <div className="flex flex-col gap-3" aria-live="polite">
          <div className="flex items-center justify-between gap-2 text-body-sm">
            <span className="text-foreground">{phaseText(current.progress.phase)}</span>
            <span className="tabular-nums text-muted-foreground">
              {Math.round(current.progress.percent)}%
            </span>
          </div>
          <Progress value={current.progress.percent} label={t`Export progress`} />
          <p className="text-label text-muted-foreground">{t`You can close Settings; the export keeps going.`}</p>
          <Button
            variant="outline"
            size="sm"
            className="min-h-11 self-start sm:min-h-8"
            onClick={cancel}
            disabled={current.status === "cancelling"}
          >
            {current.status === "cancelling" ? t`Stopping…` : t`Cancel`}
          </Button>
        </div>
      ) : finished ? (
        <div className="flex flex-col gap-3">
          <InlineAlert tone={current.status === "completed" ? "success" : "warning"}>
            {current.status === "completed"
              ? t`Your export is ready.`
              : t`Your export is ready, but some items couldn't be included.`}
          </InlineAlert>
          <div className="flex flex-wrap gap-2">
            <Button
              className="min-h-11 sm:min-h-9"
              onClick={download}
              disabled={!current.canDownload}
            >
              <Download aria-hidden="true" />
              {current.archiveBytes
                ? t`Download (${formatFileSize(current.archiveBytes)})`
                : t`Download`}
            </Button>
            <Button variant="ghost" className="min-h-11 sm:min-h-9" onClick={() => setJobId(null)}>
              {t`New export`}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-body-sm font-medium text-foreground">{t`What`}</legend>
            <RadioGroup
              value={what}
              onValueChange={(value) => setWhat(value as What)}
              aria-labelledby={groupId}
            >
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element. */}
              <label className="flex min-h-9 items-center gap-2 text-body">
                <RadioGroupItem value="account" /> {t`Everything`}
              </label>
              {ownedWorkspaces.length ? (
                // biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element.
                <label className="flex min-h-9 items-center gap-2 text-body">
                  <RadioGroupItem value="workspace" /> {t`One workspace`}
                </label>
              ) : null}
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element. */}
              <label className="flex min-h-9 items-center gap-2 text-body">
                <RadioGroupItem value="bots" /> {t`Some bots`}
              </label>
            </RadioGroup>
            {what !== "account" ? (
              <NativeSelect
                aria-label={t`Workspace`}
                className="w-full sm:w-72"
                value={workspaceId}
                onChange={(event) => {
                  setWorkspaceId(event.target.value);
                  setBotIds([]);
                }}
              >
                {(what === "workspace" ? ownedWorkspaces : overview.workspaces).map((workspace) => (
                  <NativeSelectOption key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            ) : null}
            {what === "bots" ? (
              botsInWorkspace.length ? (
                <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border border-border p-2">
                  {botsInWorkspace.map((bot) => (
                    // biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element.
                    <label key={bot.id} className="flex min-h-9 items-center gap-2 text-body">
                      <Checkbox
                        checked={botIds.includes(bot.id)}
                        onCheckedChange={(checked) =>
                          setBotIds((ids) =>
                            checked ? [...ids, bot.id] : ids.filter((id) => id !== bot.id),
                          )
                        }
                      />
                      <span className="truncate">{bot.name}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="text-body-sm text-muted-foreground">{t`No bots in this workspace yet.`}</p>
              )
            ) : null}
          </fieldset>

          <div className="flex flex-col gap-1">
            <Option
              checked={history}
              onChange={setHistory}
              label={t`Chat history`}
              info={t`All messages in your bots' chats. Can be large.`}
            />
            <Option
              checked={semanticMemory}
              onChange={setSemanticMemory}
              label={t`Connected memory`}
              info={t`Memories saved in Supermemory or your other memory service. Built-in memory is always included.`}
            />
            <div className="flex min-h-9 items-center gap-2 text-body text-muted-foreground">
              <Checkbox checked={false} disabled aria-label={t`Keys and passwords`} />
              <span>{t`Keys and passwords`}</span>
              <InfoTip label={t`Keys and passwords`}>
                {t`Never included, so a lost file can't leak them. After importing, the summary lists what to add again.`}
              </InfoTip>
            </div>
          </div>

          <div className="min-h-5 text-body-sm text-muted-foreground" aria-live="polite">
            {!scope ? (
              t`Choose at least one bot.`
            ) : estimate.isFetching && !estimate.data ? (
              <Skeleton className="inline-block h-4 w-40 align-middle" />
            ) : estimate.data ? (
              estimate.data.items === 0 ? (
                t`Nothing to export yet. You can still make a file.`
              ) : (
                t`About ${plural(estimate.data.items, { one: "# item", other: "# items" })}`
              )
            ) : null}
          </div>

          {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              className="min-h-11 sm:min-h-9"
              onClick={() => start("full")}
              disabled={!scope || pending || overview.limits.exportsLeftToday === 0}
            >
              {pending ? t`Starting…` : what === "account" ? t`Export everything` : t`Export`}
            </Button>
            {overview.lastExport && lastDate ? (
              <span className="flex items-center">
                <Button
                  variant="ghost"
                  className="min-h-11 sm:min-h-9"
                  onClick={() => start("sinceLast")}
                  disabled={!scope || pending}
                >
                  {t`Only changes since ${lastDate}`}
                </Button>
                <InfoTip label={t`Only changes`}>
                  {t`A small file with what changed since your last export. Import it after the full export to catch up.`}
                </InfoTip>
              </span>
            ) : null}
          </div>
          {overview.limits.exportsLeftToday === 0 ? (
            <p className="text-label text-muted-foreground">{t`You've made today's exports. Try again tomorrow.`}</p>
          ) : null}
        </div>
      )}
      {error && (active || finished) ? <InlineAlert tone="error">{error}</InlineAlert> : null}
    </Card>
  );
}

function Option({
  checked,
  onChange,
  label,
  info,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  info: string;
}) {
  return (
    <div className="flex min-h-9 items-center gap-2 text-body">
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element. */}
      <label className="flex items-center gap-2">
        <Checkbox checked={checked} onCheckedChange={(value) => onChange(Boolean(value))} />
        <span>{label}</span>
      </label>
      <InfoTip label={label}>{info}</InfoTip>
    </div>
  );
}
