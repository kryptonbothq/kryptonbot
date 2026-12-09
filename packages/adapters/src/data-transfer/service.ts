import type {
  DataTransferEntityKind,
  DataTransferEntityProgress,
  DataTransferJob,
  DataTransferOutcome,
  DataTransferProgress,
  DataTransferReason,
  DataTransferStatus,
} from "@krypton/contracts";
import {
  DATA_TRANSFER_TERMINAL,
  DataTransferProgressSchema,
  DataTransferStatusSchema,
} from "@krypton/contracts";
import { progressPercent } from "@krypton/core";
import type { Prisma, PrismaClient } from "@krypton/db";

export type JobRow = Prisma.DataTransferJobGetPayload<object>;

/** A heartbeat older than this means the worker died; the sweep runs the job again. */
export const DATA_TRANSFER_STALE_MS = 10 * 60_000;
export const DATA_TRANSFER_MAX_ATTEMPTS = 3;
/** Imports wait this long for their upload, and this long on the preview, before expiring. */
export const DATA_TRANSFER_UPLOAD_WINDOW_MS = 60 * 60_000;
export const DATA_TRANSFER_CONFIRM_WINDOW_MS = 24 * 60 * 60_000;
export const DATA_TRANSFER_HISTORY_DAYS = 90;

export function dataTransferEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = env.DATA_TRANSFER_ENABLED;
  if (flag === "true") return true;
  if (flag === "false") return false;
  // Production keeps it off until the operator turns it on (spec §17).
  return env.NODE_ENV !== "production";
}

export function retentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const days = Number(env.DATA_TRANSFER_RETENTION_DAYS ?? 7);
  return Number.isInteger(days) && days >= 1 && days <= 30 ? days : 7;
}

export function maxUploadBytes(env: NodeJS.ProcessEnv = process.env): number {
  const bytes = Number(env.KRYPTON_IMPORT_MAX_BYTES ?? 2 * 1024 ** 3);
  return Number.isSafeInteger(bytes) && bytes > 0 ? Math.min(bytes, 2 * 1024 ** 3) : 2 * 1024 ** 3;
}

function status(row: JobRow): DataTransferStatus {
  const parsed = DataTransferStatusSchema.safeParse(row.status);
  return parsed.success ? parsed.data : "failed";
}

export function emptyProgress(phase = "queued"): DataTransferProgress {
  return { phase, percent: 0, byEntity: {} };
}

function readProgress(value: Prisma.JsonValue): DataTransferProgress {
  const parsed = DataTransferProgressSchema.safeParse(value);
  return parsed.success ? parsed.data : emptyProgress();
}

function scopeLabel(row: JobRow): string {
  const scope = (row.scope ?? {}) as { kind?: string; label?: string };
  if (typeof scope.label === "string") return scope.label;
  if (scope.kind === "account") return "Everything";
  if (scope.kind === "workspaces") return "Workspaces";
  if (scope.kind === "bots") return "Bots";
  return row.fileName ?? "";
}

/** The job as the client sees it; what it may do next is decided here, not in the UI. */
export function jobDto(row: JobRow, now = new Date()): DataTransferJob {
  const current = status(row);
  const terminal = DATA_TRANSFER_TERMINAL.has(current);
  const archiveLive = Boolean(row.archiveKey) && (!row.expiresAt || row.expiresAt > now);
  const totals = (row.totals ?? {}) as Partial<Record<DataTransferOutcome, number>>;
  const error = row.error as { code?: string; message?: string } | null;
  const retryable =
    (totals.failed ?? 0) + (totals.needs_setup ?? 0) + (totals.over_plan_limit ?? 0) > 0;
  return {
    id: row.id,
    kind: row.kind === "import" ? "import" : "export",
    status: current,
    scopeLabel: scopeLabel(row),
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    archiveBytes: row.archiveBytes === null ? null : Number(row.archiveBytes),
    fileName: row.fileName,
    incremental: Boolean(row.incremental),
    parentJobId: row.parentJobId,
    progress: readProgress(row.progress),
    totals,
    canDownload:
      row.kind === "export" &&
      (current === "completed" || current === "completed_with_issues") &&
      archiveLive,
    canRetry:
      row.kind === "import" &&
      (current === "completed_with_issues" || current === "failed") &&
      retryable,
    canCancel: !terminal && current !== "cancelling",
    canResume: row.kind === "import" && current === "cancelled" && archiveLive,
    canExtend: row.kind === "export" && archiveLive && !row.extended && terminal,
    error: error?.code ? { code: error.code, message: error.message ?? "" } : null,
  };
}

/** This installation's id, written into archives so their row ids stay unique across instances. */
export async function instanceId(prisma: PrismaClient): Promise<string> {
  const row = await prisma.dataTransferInstance.upsert({
    where: { id: "default" },
    create: { id: "default" },
    update: {},
  });
  return row.instanceId;
}

export class DataTransferCancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "DataTransferCancelled";
  }
}

type Counter = DataTransferEntityProgress;
const FLUSH_MS = 1_500;

/**
 * Per-entity counters, flushed with a heartbeat at most every 1.5 s, and the cancel check that
 * rides on each flush. Totals per outcome feed the summary.
 */
export class JobProgress {
  private byEntity: Partial<Record<DataTransferEntityKind, Counter>> = {};
  readonly totals: Partial<Record<DataTransferOutcome, number>> = {};
  private phase = "running";
  private lastFlush = 0;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly jobId: string,
    initial?: DataTransferProgress,
  ) {
    if (initial) this.byEntity = structuredClone(initial.byEntity);
  }

  setTotal(kind: DataTransferEntityKind, total: number) {
    const entry = this.entry(kind);
    entry.total = total;
  }

  setPhase(phase: string) {
    this.phase = phase;
  }

  private entry(kind: DataTransferEntityKind): Counter {
    let entry = this.byEntity[kind];
    if (!entry) {
      entry = { total: 0, done: 0, failed: 0, skipped: 0, needsSetup: 0 };
      this.byEntity[kind] = entry;
    }
    return entry;
  }

  record(kind: DataTransferEntityKind, outcome: DataTransferOutcome, count = 1) {
    const entry = this.entry(kind);
    entry.done += count;
    if (entry.done > entry.total) entry.total = entry.done;
    if (outcome === "failed") entry.failed += count;
    if (outcome === "skipped") entry.skipped += count;
    if (outcome === "needs_setup" || outcome === "over_plan_limit") entry.needsSetup += count;
    this.totals[outcome] = (this.totals[outcome] ?? 0) + count;
  }

  snapshot(): DataTransferProgress {
    return {
      phase: this.phase,
      percent: progressPercent(this.byEntity),
      byEntity: structuredClone(this.byEntity),
    };
  }

  /** Saves progress and throws DataTransferCancelled when the user asked to stop. */
  async tick(force = false): Promise<void> {
    const now = Date.now();
    if (!force && now - this.lastFlush < FLUSH_MS) return;
    this.lastFlush = now;
    const row = await this.prisma.dataTransferJob.update({
      where: { id: this.jobId },
      data: {
        progress: this.snapshot() as unknown as Prisma.InputJsonValue,
        totals: this.totals as Prisma.InputJsonValue,
        heartbeatAt: new Date(),
      },
      select: { cancelRequested: true },
    });
    if (row.cancelRequested) throw new DataTransferCancelled();
  }
}

/** Writes one item outcome; re-running a job upserts, so resume never duplicates rows. */
export async function recordItem(
  db: Pick<PrismaClient, "dataTransferItem">,
  input: {
    jobId: string;
    userId: string;
    entity: DataTransferEntityKind;
    sid: string;
    label: string;
    outcome: DataTransferOutcome;
    reason?: DataTransferReason | null;
    targetId?: string | null;
  },
): Promise<void> {
  const label = input.label.slice(0, 200);
  await db.dataTransferItem.upsert({
    where: { jobId_entity_sid: { jobId: input.jobId, entity: input.entity, sid: input.sid } },
    create: {
      jobId: input.jobId,
      userId: input.userId,
      entity: input.entity,
      sid: input.sid,
      label,
      outcome: input.outcome,
      reason: input.reason ?? null,
      targetId: input.targetId ?? null,
      attempts: 1,
    },
    update: {
      label,
      outcome: input.outcome,
      reason: input.reason ?? null,
      targetId: input.targetId ?? null,
      attempts: { increment: 1 },
    },
  });
}

export function finalStatus(
  totals: Partial<Record<DataTransferOutcome, number>>,
): DataTransferStatus {
  const issues = (totals.failed ?? 0) + (totals.needs_setup ?? 0) + (totals.over_plan_limit ?? 0);
  return issues > 0 ? "completed_with_issues" : "completed";
}

/** Workspace roles may be a comma list; owners and admins may import into or export a workspace. */
export function isWorkspaceAdmin(role: string): boolean {
  return role.split(",").some((value) => ["owner", "admin"].includes(value.trim()));
}
