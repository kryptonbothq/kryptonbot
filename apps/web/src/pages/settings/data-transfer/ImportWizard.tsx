import type {
  DataTransferConflictPolicy,
  DataTransferEntityKind,
  DataTransferImportOptions,
  DataTransferJob,
  DataTransferOverview,
  DataTransferPreview,
} from "@krypton/contracts";
import { DATA_TRANSFER_ENTITY_KINDS } from "@krypton/contracts";
import { formatFileSize } from "@krypton/core";
import type { StepperStep } from "@krypton/ui-web";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Checkbox,
  Disclosure,
  Input,
  NativeSelect,
  NativeSelectOption,
  RadioGroup,
  RadioGroupItem,
  Skeleton,
  Stepper,
} from "@krypton/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatBillingDate } from "@krypton/i18n/billing";
import { rpc } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import {
  checkArchiveFile,
  entityLabel,
  idempotencyKey,
  phaseText,
  refusalText,
  UploadError,
  uploadArchive,
  useDataTransferJob,
} from "./data-transfer-lib";
import { FixList } from "./FixList";
import type { TickState } from "./parts";
import { InfoTip, InlineAlert, Progress, Tick } from "./parts";

type Step = "upload" | "review" | "options" | "run" | "summary";

/** Which step a job is on; the server's status decides, the client only adds review vs options. */
export function stepFor(job: DataTransferJob | null | undefined, reviewed: boolean): Step {
  if (
    !job ||
    job.status === "awaiting_upload" ||
    job.status === "queued" ||
    job.status === "validating"
  )
    return "upload";
  if (job.status === "awaiting_confirm") return reviewed ? "options" : "review";
  if (job.status === "running" || job.status === "cancelling") return "run";
  if (job.status === "failed" && !job.progress.byEntity.workspaces) return "upload";
  return "summary";
}

export function ImportWizard({
  overview,
  initialJob,
  onClose,
  onNavigate,
}: {
  overview: DataTransferOverview;
  initialJob?: DataTransferJob | null;
  onClose: () => void;
  onNavigate: (href: string) => void;
}) {
  const { t } = useLingui();
  const [jobId, setJobId] = useState<string | null>(initialJob?.id ?? null);
  const [reviewed, setReviewed] = useState(false);
  const job = useDataTransferJob(jobId, initialJob);
  const current = job.data ?? null;
  const step = stepFor(current, reviewed);
  const heading = useRef<HTMLHeadingElement>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  // Focus follows the step so screen reader and keyboard users land on the new content.
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  const order: Step[] = ["upload", "review", "options", "run", "summary"];
  const titles: Record<Step, string> = {
    upload: t`Choose file`,
    review: t`Review`,
    options: t`Options`,
    run: t`Import`,
    summary: t`Summary`,
  };
  const steps: StepperStep[] = order.map((id) => ({
    id,
    title: titles[id],
    status:
      order.indexOf(id) < order.indexOf(step) ? "complete" : id === step ? "current" : "upcoming",
    selectable: id === "review" && step === "options",
  }));

  const leave = () => {
    if (current && step === "run") setConfirmLeave(true);
    else onClose();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape closes the whole wizard panel; the controls inside are interactive.
    <div
      className="flex flex-col gap-5"
      data-testid="data-import-wizard"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          leave();
        }
      }}
    >
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t`Back to Export & import`}
          onClick={leave}
        >
          <ArrowLeft />
        </Button>
        <h3
          ref={heading}
          tabIndex={-1}
          className="text-body-lg font-medium text-foreground outline-none"
        >
          {t`Import`} · {titles[step]}
        </h3>
      </div>
      <div className="grid gap-6 md:grid-cols-[180px_1fr]">
        <Stepper
          steps={steps}
          completeLabel={t`Done`}
          onSelect={(id) => id === "review" && setReviewed(false)}
          className="hidden md:flex"
        />
        <p className="text-label text-muted-foreground md:hidden">
          {t`Step ${order.indexOf(step) + 1} of ${order.length}`}
        </p>
        <div className="min-w-0">
          {step === "upload" ? (
            <UploadStep overview={overview} job={current} onJob={(next) => setJobId(next)} />
          ) : null}
          {step === "review" && current ? (
            <ReviewStep
              job={current}
              onNext={() => setReviewed(true)}
              onNavigate={onNavigate}
              onCancel={async () => {
                await rpc.dataTransfer.cancel({ jobId: current.id }).catch(() => undefined);
                onClose();
              }}
            />
          ) : null}
          {step === "options" && current ? (
            <OptionsStep
              overview={overview}
              job={current}
              onBack={() => setReviewed(false)}
              onStarted={() => void job.refetch()}
            />
          ) : null}
          {step === "run" && current ? (
            <RunStep job={current} onCancelled={() => void job.refetch()} />
          ) : null}
          {step === "summary" && current ? (
            <SummaryStep
              job={current}
              onNavigate={onNavigate}
              onRetried={(next) => setJobId(next)}
              onDone={onClose}
            />
          ) : null}
        </div>
      </div>
      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Leave the import running?`}</AlertDialogTitle>
            <AlertDialogDescription>{t`It keeps going. Come back here any time to see it.`}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t`Stay`}</AlertDialogCancel>
            <AlertDialogAction onClick={onClose}>{t`Leave`}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function UploadStep({
  overview,
  job,
  onJob,
}: {
  overview: DataTransferOverview;
  job: DataTransferJob | null;
  onJob: (jobId: string) => void;
}) {
  const { t } = useLingui();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const checking = job && (job.status === "queued" || job.status === "validating");
  const refused = job?.status === "failed" ? job.error : null;

  async function choose(file: File | undefined) {
    if (!file) return;
    setError(null);
    const check = await checkArchiveFile(file, overview.limits.maxUploadBytes);
    if (check === "not_zip")
      return setError(t`This isn't a Krypton export. Choose the .zip you downloaded.`);
    if (check === "too_large")
      return setError(
        t`This file is larger than ${formatFileSize(overview.limits.maxUploadBytes)}.`,
      );
    if (check === "empty") return setError(t`This file is empty.`);
    try {
      setUploading(0);
      const created = await rpc.dataTransfer.createImport({
        fileName: file.name,
        bytes: file.size,
        idempotencyKey: idempotencyKey(),
      });
      onJob(created.job.id);
      await uploadArchive(created.uploadUrl, created.uploadToken, file, setUploading);
      onJob(created.job.id);
    } catch (cause) {
      setError(cause instanceof UploadError ? cause.message : errorText(cause));
    } finally {
      setUploading(null);
    }
  }

  if (uploading !== null)
    return (
      <div className="flex flex-col gap-3" aria-live="polite">
        <p className="text-body text-foreground">{t`Uploading… ${Math.round(uploading * 100)}%`}</p>
        <Progress value={uploading * 100} label={t`Upload progress`} />
      </div>
    );
  if (checking)
    return (
      <div className="flex flex-col gap-3" aria-live="polite">
        <p className="text-body text-foreground">{t`Checking the file…`}</p>
        <Skeleton className="h-2 w-full" />
        <p className="text-label text-muted-foreground">{t`Large files take a minute.`}</p>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      {refused || error ? (
        <InlineAlert
          tone="error"
          action={
            <Button size="sm" variant="outline" onClick={() => input.current?.click()}>
              {t`Choose another file`}
            </Button>
          }
        >
          {error ?? refusalText(refused!.code, refused!.message)}
        </InlineAlert>
      ) : null}
      <button
        type="button"
        data-testid="data-import-drop"
        onClick={() => input.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void choose(event.dataTransfer.files[0]);
        }}
        className={`flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 ${dragging ? "border-primary bg-muted" : "border-border hover:bg-muted/50"}`}
      >
        <Upload className="size-5 text-muted-foreground" aria-hidden="true" />
        <span className="text-body font-medium text-foreground">{t`Drop the .zip here or choose a file`}</span>
        <span className="text-label text-muted-foreground">
          {t`Up to ${formatFileSize(overview.limits.maxUploadBytes)}. Works with Krypton Free and Cloud exports.`}
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          void choose(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
    </div>
  );
}

function usePreview(jobId: string) {
  return useQuery({
    queryKey: ["data-transfer", "preview", jobId],
    queryFn: () => rpc.dataTransfer.preview({ jobId }),
    staleTime: 60_000,
  });
}

function ReviewStep({
  job,
  onNext,
  onCancel,
  onNavigate,
}: {
  job: DataTransferJob;
  onNext: () => void;
  onCancel: () => void;
  onNavigate: (href: string) => void;
}) {
  const { t, i18n } = useLingui();
  const preview = usePreview(job.id);
  if (preview.isPending) return <Skeleton className="h-40 w-full" />;
  if (preview.isError) return <InlineAlert tone="error">{errorText(preview.error)}</InlineAlert>;
  const data = preview.data;
  const source = data.manifest.sourceEdition === "cloud" ? t`Krypton Cloud` : t`Krypton Free`;
  const date = formatBillingDate(data.manifest.createdAt, i18n.locale || "en");
  const count = (value: number) => value.toLocaleString(i18n.locale || "en");
  const rows = DATA_TRANSFER_ENTITY_KINDS.flatMap((kind) => {
    const stats = data.entities[kind];
    return stats ? [{ kind, ...stats }] : [];
  });
  return (
    <div className="flex flex-col gap-4">
      <p className="flex flex-wrap items-center gap-2 text-body text-foreground">
        {t`From ${source} · exported ${date}`}
        {data.manifest.incremental ? <Badge variant="secondary">{t`Catch-up file`}</Badge> : null}
      </p>
      {rows.length === 0 ? (
        <InlineAlert>{t`This file has nothing to import.`}</InlineAlert>
      ) : (
        <ul
          className="divide-y divide-border rounded-xl border border-border text-body-sm"
          data-testid="data-import-review"
        >
          {rows.map((row) => (
            <li
              key={row.kind}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            >
              <span className="text-foreground">{entityLabel(row.kind)}</span>
              <span className="flex flex-wrap gap-1.5">
                {row.new ? <Badge variant="outline">{t`${count(row.new)} new`}</Badge> : null}
                {row.update ? (
                  <Badge variant="outline">{t`${count(row.update)} to update`}</Badge>
                ) : null}
                {row.unchanged ? (
                  <Badge variant="ghost">{t`${count(row.unchanged)} already here`}</Badge>
                ) : null}
                {row.deleted ? (
                  <Badge variant="ghost">{t`${count(row.deleted)} removed on source`}</Badge>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {data.planFit &&
      data.planFit.bots.limit !== null &&
      data.planFit.bots.total > data.planFit.bots.limit ? (
        <InlineAlert tone="warning">
          {t`Your plan fits ${data.planFit.bots.limit} more bots; this file has ${data.planFit.bots.total}. You'll choose which in the next step.`}
        </InlineAlert>
      ) : null}
      {data.memory.archiveHas > 0 && !data.memory.destinationConfigured ? (
        <InlineAlert
          tone="warning"
          action={
            <Button size="sm" variant="outline" onClick={() => onNavigate("?settings=memory")}>
              {t`Set up now`}
            </Button>
          }
        >
          {t`${data.memory.archiveHas} memories will wait until you set up memory. You can continue.`}
        </InlineAlert>
      ) : null}
      {data.warnings.map((warning) => (
        <InlineAlert key={warning.code + warning.text}>{warning.text}</InlineAlert>
      ))}
      {data.invalidRows.length ? (
        <Disclosure
          summary={
            <span className="text-body-sm">{t`${data.invalidRows.length} damaged entries will be skipped`}</span>
          }
        >
          <ul className="mt-2 text-label text-muted-foreground">
            {data.invalidRows.map((row) => (
              <li key={`${row.file}:${row.line}`}>
                {row.file}:{row.line}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11 sm:min-h-9" onClick={onNext} disabled={rows.length === 0}>
          {t`Continue`}
        </Button>
        <Button variant="ghost" className="min-h-11 sm:min-h-9" onClick={onCancel}>
          {t`Cancel`}
        </Button>
      </div>
    </div>
  );
}

const POLICY_KINDS: DataTransferEntityKind[] = ["bots", "routines", "memoryDocuments", "skills"];

function OptionsStep({
  overview,
  job,
  onBack,
  onStarted,
}: {
  overview: DataTransferOverview;
  job: DataTransferJob;
  onBack: () => void;
  onStarted: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const preview = usePreview(job.id);
  const admin = overview.workspaces.filter((workspace) => workspace.role === "owner");
  const [kind, setKind] = useState<"newWorkspace" | "existingWorkspace">("newWorkspace");
  const [name, setName] = useState("");
  const [spaceId, setSpaceId] = useState(admin[0]?.id ?? "");
  const [routinesOn, setRoutinesOn] = useState(false);
  const [applyDeletions, setApplyDeletions] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [policies, setPolicies] = useState<
    Partial<Record<DataTransferEntityKind, DataTransferConflictPolicy>>
  >({});
  const [picked, setPicked] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const data: DataTransferPreview | undefined = preview.data;
  const limit = data?.planFit?.bots.limit ?? null;
  const overLimit = data && limit !== null && data.planFit!.bots.total > limit;
  useEffect(() => {
    if (overLimit && picked === null && data)
      setPicked(
        [...data.bots]
          .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
          .slice(0, limit!)
          .map((bot) => bot.sid),
      );
  }, [overLimit, picked, data, limit]);

  async function start() {
    setPending(true);
    setError(null);
    const options: DataTransferImportOptions = {
      destination:
        kind === "newWorkspace"
          ? { kind, ...(name.trim() ? { name: name.trim() } : {}) }
          : { kind, spaceId },
      policies,
      include: {},
      semanticFallbackToBuiltIn: fallback,
      routinesOn,
      applyDeletions,
      ...(overLimit && picked ? { selectedBotSids: picked } : {}),
    };
    try {
      await rpc.dataTransfer.confirmImport({ jobId: job.id, ...options });
      await queryClient.invalidateQueries({ queryKey: ["data-transfer"] });
      onStarted();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(false);
    }
  }

  if (!data) return <Skeleton className="h-40 w-full" />;
  return (
    <div className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-body-sm font-medium text-foreground">{t`Import into`}</legend>
        <RadioGroup value={kind} onValueChange={(value) => setKind(value as typeof kind)}>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element. */}
          <label className="flex min-h-9 items-center gap-2 text-body">
            <RadioGroupItem value="newWorkspace" /> {t`A new workspace`}
          </label>
          {admin.length ? (
            // biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element.
            <label className="flex min-h-9 items-center gap-2 text-body">
              <RadioGroupItem value="existingWorkspace" /> {t`An existing workspace`}
            </label>
          ) : null}
        </RadioGroup>
        {kind === "newWorkspace" && data.workspaces.length === 1 ? (
          <Input
            aria-label={t`New workspace name`}
            placeholder={data.workspaces[0]?.name}
            value={name}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
            className="sm:w-72"
          />
        ) : null}
        {kind === "existingWorkspace" ? (
          <NativeSelect
            aria-label={t`Workspace`}
            value={spaceId}
            onChange={(event) => setSpaceId(event.target.value)}
            className="w-full sm:w-72"
          >
            {admin.map((workspace) => (
              <NativeSelectOption key={workspace.id} value={workspace.id}>
                {workspace.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        ) : null}
      </fieldset>

      {overLimit && picked ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-body-sm font-medium text-foreground">
            {t`Choose up to ${limit} bots (${picked.length} chosen)`}
          </legend>
          <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border border-border p-2">
            {data.bots.map((bot) => {
              const checked = picked.includes(bot.sid);
              return (
                // biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element.
                <label key={bot.sid} className="flex min-h-9 items-center gap-2 text-body">
                  <Checkbox
                    checked={checked}
                    disabled={!checked && picked.length >= limit!}
                    onCheckedChange={(value) =>
                      setPicked((list) =>
                        value
                          ? [...(list ?? []), bot.sid]
                          : (list ?? []).filter((sid) => sid !== bot.sid),
                      )
                    }
                  />
                  <span className="truncate">{bot.name}</span>
                </label>
              );
            })}
          </div>
          <p className="text-label text-muted-foreground">{t`The rest wait under "Upgrade or remove bots"; retry after upgrading.`}</p>
        </fieldset>
      ) : null}

      <div className="flex flex-col gap-1">
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element. */}
        <label className="flex min-h-9 items-center gap-2 text-body">
          <Checkbox
            checked={routinesOn}
            onCheckedChange={(value) => setRoutinesOn(Boolean(value))}
          />
          <span>{t`Turn routines on after import`}</span>
          <InfoTip
            label={t`Routines`}
          >{t`Off by default, so nothing runs before you check it.`}</InfoTip>
        </label>
        {data.manifest.incremental ? (
          // biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element.
          <label className="flex min-h-9 items-center gap-2 text-body">
            <Checkbox
              checked={applyDeletions}
              onCheckedChange={(value) => setApplyDeletions(Boolean(value))}
            />
            <span>{t`Remove items deleted on the source`}</span>
          </label>
        ) : null}
        {data.memory.archiveHas > 0 && !data.memory.destinationConfigured ? (
          // biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element.
          <label className="flex min-h-9 items-center gap-2 text-body">
            <Checkbox checked={fallback} onCheckedChange={(value) => setFallback(Boolean(value))} />
            <span>{t`Save memories into built-in memory instead`}</span>
            <InfoTip label={t`Built-in memory`}>
              {t`Writes them as a list in an "Imported memories" note. Leave off to set up connected memory and retry.`}
            </InfoTip>
          </label>
        ) : null}
      </div>

      <Disclosure
        summary={
          <span className="text-body-sm text-foreground">{t`If something already exists`}</span>
        }
      >
        <div className="mt-2 flex flex-col gap-2">
          {POLICY_KINDS.map((entity) => (
            // biome-ignore lint/a11y/noLabelWithoutControl: the wrapped Base UI control is the labelled element.
            <label
              key={entity}
              className="flex flex-wrap items-center justify-between gap-2 text-body-sm"
            >
              <span>{entityLabel(entity)}</span>
              <NativeSelect
                size="sm"
                aria-label={t`${entityLabel(entity)}: if it already exists`}
                value={policies[entity] ?? ""}
                onChange={(event) =>
                  setPolicies((current) => {
                    const next = { ...current };
                    if (event.target.value)
                      next[entity] = event.target.value as DataTransferConflictPolicy;
                    else delete next[entity];
                    return next;
                  })
                }
              >
                <NativeSelectOption value="">{t`Recommended`}</NativeSelectOption>
                <NativeSelectOption value="skip">{t`Keep mine`}</NativeSelectOption>
                <NativeSelectOption value="update">{t`Update if newer`}</NativeSelectOption>
                <NativeSelectOption value="duplicate">{t`Keep both`}</NativeSelectOption>
              </NativeSelect>
            </label>
          ))}
        </div>
      </Disclosure>

      <p className="text-label text-muted-foreground">{t`Keys, passwords and app sign-ins aren't in the file. The summary shows what to add again.`}</p>
      {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          className="min-h-11 sm:min-h-9"
          onClick={start}
          disabled={
            pending ||
            (kind === "existingWorkspace" && !spaceId) ||
            (overLimit === true && (picked?.length ?? 0) === 0)
          }
        >
          {pending ? t`Starting…` : t`Start import`}
        </Button>
        <Button variant="ghost" className="min-h-11 sm:min-h-9" onClick={onBack}>
          {t`Back`}
        </Button>
      </div>
    </div>
  );
}

function RunStep({ job, onCancelled }: { job: DataTransferJob; onCancelled: () => void }) {
  const { t, i18n } = useLingui();
  const count = (value: number) => value.toLocaleString(i18n.locale || "en");
  const [confirm, setConfirm] = useState(false);
  const [announced, setAnnounced] = useState(0);
  const percent = job.progress.percent;
  // Announce every 10% rather than each poll, so a screen reader isn't flooded.
  useEffect(() => {
    const step = Math.floor(percent / 10) * 10;
    if (step !== announced) setAnnounced(step);
  }, [percent, announced]);
  const order = DATA_TRANSFER_ENTITY_KINDS.filter((kind) => job.progress.byEntity[kind]);
  const phaseIndex = order.indexOf(job.progress.phase as DataTransferEntityKind);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between text-body">
        <span className="text-foreground">{phaseText(job.progress.phase)}</span>
        <span className="tabular-nums text-muted-foreground">{Math.round(percent)}%</span>
      </div>
      <Progress value={percent} label={t`Import progress`} />
      <span className="sr-only" aria-live="polite">
        {t`${announced}% imported`}
      </span>
      <ul className="flex flex-col gap-1.5" data-testid="data-import-checklist">
        {order.map((kind, index) => {
          const entry = job.progress.byEntity[kind]!;
          const done = entry.total > 0 && entry.done >= entry.total;
          const state: TickState =
            entry.failed + entry.needsSetup > 0 && (done || index < phaseIndex)
              ? "issues"
              : done || index < phaseIndex
                ? "done"
                : kind === job.progress.phase
                  ? "running"
                  : "waiting";
          return (
            <li key={kind} className="flex items-center gap-3 text-body-sm">
              <Tick state={state} />
              <span className="min-w-0 flex-1 text-foreground">{entityLabel(kind)}</span>
              <span className="tabular-nums text-muted-foreground">{t`${count(Math.min(entry.done, entry.total))} of ${count(entry.total)}`}</span>
              <Progress
                className="hidden w-20 sm:block"
                value={entry.total ? (entry.done / entry.total) * 100 : 0}
                label={entityLabel(kind)}
              />
            </li>
          );
        })}
      </ul>
      <p className="text-label text-muted-foreground">{t`You can close this; it keeps going.`}</p>
      <Button
        variant="outline"
        size="sm"
        className="min-h-11 self-start sm:min-h-8"
        disabled={job.status === "cancelling"}
        onClick={() => setConfirm(true)}
      >
        {job.status === "cancelling" ? t`Stopping…` : t`Cancel`}
      </Button>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Stop the import?`}</AlertDialogTitle>
            <AlertDialogDescription>{t`What's already imported stays. You can continue later.`}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t`Keep going`}</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                await rpc.dataTransfer.cancel({ jobId: job.id }).catch(() => undefined);
                onCancelled();
              }}
            >
              {t`Stop`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SummaryStep({
  job,
  onNavigate,
  onRetried,
  onDone,
}: {
  job: DataTransferJob;
  onNavigate: (href: string) => void;
  onRetried: (jobId: string) => void;
  onDone: () => void;
}) {
  const { t, i18n } = useLingui();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const key = useRef(idempotencyKey());
  const imported =
    (job.totals.created ?? 0) + (job.totals.updated ?? 0) + (job.totals.duplicated ?? 0);
  const issues =
    (job.totals.failed ?? 0) + (job.totals.needs_setup ?? 0) + (job.totals.over_plan_limit ?? 0);
  const locale = i18n.locale || "en";

  async function act(action: () => Promise<DataTransferJob>) {
    setPending(true);
    setError(null);
    try {
      const next = await action();
      key.current = idempotencyKey();
      onRetried(next.id);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {job.status === "cancelled" ? (
        <InlineAlert tone="warning">{t`Import stopped. What was imported stays.`}</InlineAlert>
      ) : job.status === "failed" ? (
        <InlineAlert tone="error">
          {job.error?.message || t`The import failed. Try again.`}
        </InlineAlert>
      ) : issues ? (
        <InlineAlert tone="warning">{t`Imported ${imported.toLocaleString(locale)} items. ${issues.toLocaleString(locale)} need attention.`}</InlineAlert>
      ) : (
        <InlineAlert tone="success">{t`Imported ${imported.toLocaleString(locale)} items.`}</InlineAlert>
      )}
      <dl className="grid grid-cols-2 gap-2 text-body-sm sm:grid-cols-4">
        {(
          [
            ["created", t`New`],
            ["updated", t`Updated`],
            ["skipped", t`Already here`],
            ["failed", t`Failed`],
          ] as const
        ).map(([outcome, label]) => (
          <div key={outcome} className="rounded-lg border border-border px-3 py-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-body-lg tabular-nums text-foreground">
              {(job.totals[outcome] ?? 0).toLocaleString(locale)}
            </dd>
          </div>
        ))}
      </dl>
      <FixList jobId={job.id} onNavigate={onNavigate} />
      {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}
      <div className="flex flex-wrap gap-2">
        {job.canResume ? (
          <Button
            className="min-h-11 sm:min-h-9"
            disabled={pending}
            onClick={() => act(() => rpc.dataTransfer.resume({ jobId: job.id }))}
          >
            {t`Continue import`}
          </Button>
        ) : (
          <Button
            className="min-h-11 sm:min-h-9"
            disabled={pending || !job.canRetry}
            title={job.canRetry ? undefined : t`Nothing to retry`}
            onClick={() =>
              act(() => rpc.dataTransfer.retry({ jobId: job.id, idempotencyKey: key.current }))
            }
          >
            {t`Retry failed`}
          </Button>
        )}
        <Button variant="ghost" className="min-h-11 sm:min-h-9" onClick={onDone}>
          {t`Done`}
        </Button>
      </div>
    </div>
  );
}
