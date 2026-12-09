import type {
  DataTransferArchiveStore,
  ImportPreviewData,
  JobRow,
  ResolvedExportScope,
} from "@krypton/adapters";
import {
  archiveKey,
  dataTransferEnabled,
  emptyProgress,
  isWorkspaceAdmin,
  jobDto,
  maxUploadBytes,
  retentionDays,
} from "@krypton/adapters";
import type {
  Actor,
  DataTransferExportInput,
  DataTransferFixAction,
  DataTransferOutcome,
  DataTransferPreview,
  DataTransferReason,
  DataTransferScope,
} from "@krypton/contracts";
import {
  DATA_TRANSFER_DOWNLOAD_PATH,
  DATA_TRANSFER_LIMITS,
  DATA_TRANSFER_REASONS,
  DATA_TRANSFER_RETRYABLE,
  DATA_TRANSFER_TERMINAL,
  DATA_TRANSFER_UPLOAD_PATH,
  DataTransferEntityKindSchema,
  DataTransferImportOptionsSchema,
  DataTransferOutcomeSchema,
  DataTransferReasonSchema,
  dataTransferFixAction,
} from "@krypton/contracts";
import { fitBotsToPlan } from "@krypton/core";
import type { Prisma } from "@krypton/db";
import { runAsSystem, runAsTenant } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import { ORPCError } from "@orpc/server";
import type { RouterContext } from "../routes/context.js";
import type { DataTransferCapacity } from "./capacity.js";
import { retryImportOptions, scopeKey } from "./policy.js";
import { issueTransferToken, TRANSFER_TOKEN_TTL_MS } from "./tokens.js";

export interface DataTransferRouterDeps {
  store: DataTransferArchiveStore;
  secret: string;
  capacity: DataTransferCapacity;
  edition: "free" | "cloud";
}

const DAY_MS = 86_400_000;
const ACTIVE = [
  "awaiting_upload",
  "queued",
  "validating",
  "awaiting_confirm",
  "running",
  "cancelling",
];
const downloadIssues = new Map<string, number[]>();

function refused(code: string, reason: string, message: string): ORPCError<string, unknown> {
  return new ORPCError(code, { message, data: { reason } });
}

function audit(event: string, fields: Record<string, unknown>) {
  // Ids, kinds and counts only: never names, content or values.
  getLogger().info(`audit ${event}`, { "audit.event": event, ...fields });
}

/** Simple sliding window per user for download links (30 per hour). */
// ponytail: per-process map; with several API replicas each allows 30, move to the DB if that matters.
function allowDownload(userId: string, now = Date.now()): boolean {
  if (downloadIssues.size > 10_000)
    for (const [key, times] of downloadIssues)
      if (!times.some((at) => at > now - 3_600_000)) downloadIssues.delete(key);
  const recent = (downloadIssues.get(userId) ?? []).filter((at) => at > now - 3_600_000);
  if (recent.length >= 30) return false;
  recent.push(now);
  downloadIssues.set(userId, recent);
  return true;
}

const isOwnerRole = isWorkspaceAdmin;

/** Pending imports (uploaded, not yet confirmed or finished) a person may hold at once. */
const PENDING_IMPORTS_PER_USER = 3;
const PENDING_STATUSES = ["awaiting_upload", "queued", "validating", "awaiting_confirm"];

export function dataTransferRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  const transfer = deps.dataTransfer;
  const prisma = deps.prisma;

  const enabled = authed.use(async ({ next }) => {
    if (!transfer || !dataTransferEnabled()) throw new ORPCError("NOT_FOUND");
    return next();
  });
  const t = () => transfer!;

  async function ownJob(actor: Actor, jobId: string): Promise<JobRow> {
    const row = await prisma.dataTransferJob.findFirst({
      where: { id: jobId, userId: actor.userId },
    });
    // Another person's job reads as missing, never as forbidden.
    if (!row) throw new ORPCError("NOT_FOUND", { message: "That export or import isn't here." });
    return row;
  }

  async function memberships(actor: Actor) {
    return prisma.spaceMember.findMany({
      where: { userId: actor.userId, space: { deletingAt: null } },
      select: { spaceId: true, role: true, space: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    });
  }

  async function createdRecently(actor: Actor, kind: "export" | "import", sinceMs: number) {
    return prisma.dataTransferJob.count({
      where: {
        userId: actor.userId,
        kind,
        // Retries and re-uploads count too, or a parent id would skip the limit.
        createdAt: { gt: new Date(Date.now() - sinceMs) },
      },
    });
  }

  async function assertRate(actor: Actor, kind: "export" | "import") {
    const [day, minute] = await Promise.all([
      createdRecently(actor, kind, DAY_MS),
      createdRecently(actor, kind, 60_000),
    ]);
    if (day >= DATA_TRANSFER_LIMITS.createsPerDay)
      throw refused(
        "TOO_MANY_REQUESTS",
        "daily_limit",
        `You can start ${DATA_TRANSFER_LIMITS.createsPerDay} a day. Try again tomorrow.`,
      );
    if (minute >= DATA_TRANSFER_LIMITS.createsPerMinute)
      throw refused("TOO_MANY_REQUESTS", "slow_down", "Wait a minute, then try again.");
  }

  /** Caps the uploads one person can park on the shared volume. */
  async function assertImportRoom(actor: Actor, bytes: number) {
    const pending = await prisma.dataTransferJob.findMany({
      where: {
        userId: actor.userId,
        kind: "import",
        status: { in: PENDING_STATUSES },
        archiveKey: { not: null },
      },
      select: { archiveBytes: true },
    });
    const held = pending.reduce((sum, row) => sum + Number(row.archiveBytes ?? 0), 0);
    if (
      pending.length >= PENDING_IMPORTS_PER_USER ||
      held + bytes > PENDING_IMPORTS_PER_USER * maxUploadBytes()
    )
      throw refused(
        "TOO_MANY_REQUESTS",
        "too_many_pending",
        "Finish or delete an import you already uploaded, then try again.",
      );
  }

  /** Billing and role are checked on every start, resume and retry, not just the first one. */
  async function assertCanImportInto(actor: Actor, spaceId: string | null) {
    if (await t().capacity.restricted(actor))
      throw refused("FORBIDDEN", "account_restricted", "Billing needs attention before importing.");
    if (!spaceId) return;
    const member = await prisma.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId, userId: actor.userId } },
      select: { role: true, space: { select: { deletingAt: true } } },
    });
    if (!member || member.space.deletingAt)
      throw new ORPCError("NOT_FOUND", { message: "That workspace isn't yours." });
    if (!isOwnerRole(member.role))
      throw refused(
        "FORBIDDEN",
        "not_admin",
        "Only a workspace owner or admin can import into it. Import as a new workspace instead.",
      );
  }

  /**
   * One import at a time per destination: the same workspace, or for new workspaces the same
   * source installation (two at once would each make a copy). Runs under the per-user lock.
   */
  async function importBusy(
    tx: Prisma.TransactionClient,
    actor: Actor,
    spaceId: string | null,
    sourceInstanceId: string | null,
    exceptId: string,
  ) {
    return tx.dataTransferJob.count({
      where: {
        userId: actor.userId,
        kind: "import",
        id: { not: exceptId },
        status: { in: ["running", "cancelling"] },
        ...(spaceId ? { spaceId } : { spaceId: null, sourceInstanceId }),
      },
    });
  }

  function lockUser(tx: Prisma.TransactionClient, actor: Actor, scope: string) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`data-transfer-${scope}:${actor.userId}`}, 0))`;
  }

  /** The workspaces and bots a scope covers, checked against what this person may read. */
  async function resolveScope(
    actor: Actor,
    scope: DataTransferScope,
  ): Promise<ResolvedExportScope> {
    const spaces = await memberships(actor);
    const byId = new Map(spaces.map((row) => [row.spaceId, row]));
    const workspace = (spaceId: string) => {
      const row = byId.get(spaceId);
      if (!row) throw new ORPCError("NOT_FOUND", { message: "That workspace isn't yours." });
      return { id: row.spaceId, name: row.space.name, isOwner: isOwnerRole(row.role) };
    };
    if (scope.kind === "account")
      return {
        kind: "account",
        label: "Everything",
        workspaces: spaces.map((row) => workspace(row.spaceId)),
      };
    if (scope.kind === "workspaces") {
      const list = [...new Set(scope.workspaceIds)].map(workspace);
      // A plain member exports only their own bots, never a whole workspace.
      if (list.some((item) => !item.isOwner))
        throw refused(
          "FORBIDDEN",
          "not_admin",
          "Only a workspace owner or admin can export the whole workspace. Export your bots instead.",
        );
      return {
        kind: "workspaces",
        label: list.length === 1 ? list[0]!.name : `${list.length} workspaces`,
        workspaces: list,
      };
    }
    const target = workspace(scope.workspaceId);
    const botIds = [...new Set(scope.botIds)];
    const owned = await runAsTenant({ spaceId: target.id, userId: actor.userId }, () =>
      prisma.bot.findMany({
        where: { id: { in: botIds }, spaceId: target.id, userId: actor.userId, archivedAt: null },
        select: { id: true, name: true },
      }),
    );
    if (owned.length !== botIds.length)
      throw new ORPCError("NOT_FOUND", { message: "One of those bots isn't yours." });
    return {
      kind: "bots",
      label: owned.length === 1 ? owned[0]!.name : `${owned.length} bots`,
      workspaces: [target],
      botIds,
    };
  }

  async function estimate(actor: Actor, input: Omit<DataTransferExportInput, "idempotencyKey">) {
    const scope = await resolveScope(actor, input.scope);
    const counts: Record<string, number> = {};
    const add = (key: string, value: number) => {
      counts[key] = (counts[key] ?? 0) + value;
    };
    for (const workspace of scope.workspaces) {
      await runAsTenant({ spaceId: workspace.id, userId: actor.userId }, async () => {
        const owner = { spaceId: workspace.id, userId: actor.userId };
        const bots = scope.botIds ? { id: { in: scope.botIds } } : {};
        const botRows = await prisma.bot.findMany({
          where: { ...owner, ...bots, archivedAt: null },
          select: { id: true },
        });
        const botIds = botRows.map((row) => row.id);
        add("workspaces", 1);
        add("bots", botIds.length);
        add("routines", await prisma.routine.count({ where: { ...owner, botId: { in: botIds } } }));
        add(
          "memoryDocuments",
          await prisma.memoryDocument.count({
            where: { ...owner, OR: [{ botId: null }, { botId: { in: botIds } }] },
          }),
        );
        if (!scope.botIds) {
          add("skills", await prisma.agentSkill.count({ where: { ...owner, source: "user" } }));
          add("mcpServers", await prisma.mcpServer.count({ where: { ...owner, installId: null } }));
          add("groups", await prisma.chatGroup.count({ where: { ...owner, archivedAt: null } }));
        }
        if (input.include.history)
          add(
            "messages",
            await prisma.message.count({ where: { thread: { ...owner, botId: { in: botIds } } } }),
          );
      });
    }
    const items = Object.values(counts).reduce((sum, value) => sum + value, 0);
    return { counts, items };
  }

  async function memoryConfigured(spaceId: string) {
    const configured = await deps.memoryProviders.resolve(spaceId).catch(() => null);
    return Boolean(configured?.provider.browse);
  }

  async function enqueue(
    name: "data_transfer.export" | "data_transfer.validate" | "data_transfer.import",
    jobId: string,
  ) {
    await deps.jobs.enqueue({
      name,
      payload: { jobId },
      replaceKey: `data_transfer:${jobId}`,
      maxAttempts: 3,
    });
  }

  function previewOf(row: JobRow): ImportPreviewData {
    if (row.status === "failed") {
      const error = row.error as { code?: string; message?: string } | null;
      throw refused(
        "PRECONDITION_FAILED",
        error?.code ?? "invalid_archive",
        error?.message ?? "This file couldn't be read.",
      );
    }
    if (!row.preview) throw refused("CONFLICT", "not_ready", "Still checking the file.");
    return row.preview as unknown as ImportPreviewData;
  }

  return {
    dataTransfer: {
      overview: authed.dataTransfer.overview.handler(async ({ context }) => {
        const actor = context.actor;
        const on = Boolean(transfer) && dataTransferEnabled();
        const spaces = on ? await memberships(actor) : [];
        const bots = on
          ? await runAsSystem("list the person's own bots across their workspaces", () =>
              prisma.bot.findMany({
                where: {
                  userId: actor.userId,
                  archivedAt: null,
                  spaceId: { in: spaces.map((row) => row.spaceId) },
                },
                select: { id: true, spaceId: true, name: true },
                orderBy: [{ position: "asc" }, { createdAt: "asc" }],
                take: 1_000,
              }),
            )
          : [];
        const jobs = on
          ? await prisma.dataTransferJob.findMany({
              where: { userId: actor.userId, OR: [{ status: { in: ACTIVE } }, { kind: "export" }] },
              orderBy: { createdAt: "desc" },
              take: 20,
            })
          : [];
        const lastExport = jobs.find(
          (row) =>
            row.kind === "export" &&
            (row.status === "completed" || row.status === "completed_with_issues"),
        );
        const [exportsToday, importsToday, restricted, memory] = on
          ? await Promise.all([
              createdRecently(actor, "export", DAY_MS),
              createdRecently(actor, "import", DAY_MS),
              t().capacity.restricted(actor),
              memoryConfigured(actor.spaceId),
            ])
          : [0, 0, false, false];
        return {
          enabled: on,
          edition: transfer?.edition ?? "free",
          workspaces: spaces.map((row) => ({
            id: row.spaceId,
            name: row.space.name,
            role: isOwnerRole(row.role) ? "owner" : "member",
            botCount: bots.filter((bot) => bot.spaceId === row.spaceId).length,
          })),
          bots: bots.map((bot) => ({ id: bot.id, workspaceId: bot.spaceId, name: bot.name })),
          lastExport: lastExport ? jobDto(lastExport) : null,
          running: jobs.filter((row) => ACTIVE.includes(row.status)).map((row) => jobDto(row)),
          limits: {
            maxUploadBytes: maxUploadBytes(),
            retentionDays: retentionDays(),
            exportsLeftToday: Math.max(0, DATA_TRANSFER_LIMITS.createsPerDay - exportsToday),
            importsLeftToday: Math.max(0, DATA_TRANSFER_LIMITS.createsPerDay - importsToday),
          },
          memory: { configured: memory },
          importBlocked: restricted ? { reason: "account_restricted" as const } : null,
        };
      }),

      estimate: enabled.dataTransfer.estimate.handler(async ({ context, input }) =>
        estimate(context.actor, input),
      ),

      createExport: enabled.dataTransfer.createExport.handler(async ({ context, input }) => {
        const actor = context.actor;
        const existing = await prisma.dataTransferJob.findUnique({
          where: {
            userId_idempotencyKey: { userId: actor.userId, idempotencyKey: input.idempotencyKey },
          },
        });
        if (existing) return jobDto(existing);
        const scope = await resolveScope(actor, input.scope);
        await assertRate(actor, "export");
        let incremental: { since: string; baseJobId: string | null } | null = null;
        if (input.incremental.mode === "sinceLast") {
          // Only an export of the same selection: a single-bot export's time would hide
          // everything else changed since.
          const key = scopeKey(scope);
          const earlier = await prisma.dataTransferJob.findMany({
            where: {
              userId: actor.userId,
              kind: "export",
              status: { in: ["completed", "completed_with_issues", "expired"] },
              startedAt: { not: null },
            },
            orderBy: { startedAt: "desc" },
            select: { id: true, startedAt: true, scope: true },
            take: 100,
          });
          const last = earlier.find(
            (job) => scopeKey(job.scope as unknown as ResolvedExportScope) === key,
          );
          if (!last?.startedAt)
            throw refused(
              "BAD_REQUEST",
              "no_previous_export",
              "Make a full export of this selection first.",
            );
          incremental = { since: last.startedAt.toISOString(), baseJobId: last.id };
        } else if (input.incremental.mode === "sinceDate") {
          incremental = { since: new Date(input.incremental.since).toISOString(), baseJobId: null };
        }
        let row: JobRow | null;
        try {
          // The lock makes "one running export" hold when two clicks with new keys race.
          row = await prisma.$transaction(async (tx) => {
            await lockUser(tx, actor, "export");
            const running = await tx.dataTransferJob.count({
              where: {
                userId: actor.userId,
                kind: "export",
                status: { in: ["queued", "running", "cancelling"] },
              },
            });
            if (running) return null;
            return tx.dataTransferJob.create({
              data: {
                kind: "export",
                status: "queued",
                userId: actor.userId,
                contextSpaceId: actor.spaceId,
                scope: scope as unknown as Prisma.InputJsonValue,
                options: { include: input.include } as Prisma.InputJsonValue,
                incremental: incremental ?? undefined,
                idempotencyKey: input.idempotencyKey,
                progress: emptyProgress() as unknown as Prisma.InputJsonValue,
              },
            });
          });
        } catch (error) {
          // A double click with the same key lost the race; return the winner.
          const winner = await prisma.dataTransferJob.findUnique({
            where: {
              userId_idempotencyKey: { userId: actor.userId, idempotencyKey: input.idempotencyKey },
            },
          });
          if (winner) return jobDto(winner);
          throw error;
        }
        if (!row)
          throw refused(
            "CONFLICT",
            "export_running",
            "An export is already running. Wait for it to finish.",
          );
        await enqueue("data_transfer.export", row.id);
        audit("data_transfer.export.created", {
          "user.id": actor.userId,
          "job.id": row.id,
          scope: scope.kind,
          incremental: Boolean(incremental),
        });
        return jobDto(row);
      }),

      createImport: enabled.dataTransfer.createImport.handler(async ({ context, input }) => {
        const actor = context.actor;
        if (input.bytes > maxUploadBytes())
          throw refused(
            "PAYLOAD_TOO_LARGE",
            "too_large",
            "This file is larger than the import limit.",
          );
        if (await t().capacity.restricted(actor))
          throw refused(
            "FORBIDDEN",
            "account_restricted",
            "Billing needs attention before importing.",
          );
        const existing = await prisma.dataTransferJob.findUnique({
          where: {
            userId_idempotencyKey: { userId: actor.userId, idempotencyKey: input.idempotencyKey },
          },
        });
        let row = existing;
        if (!row) {
          await assertRate(actor, "import");
          await assertImportRoom(actor, input.bytes);
          const parent = input.parentJobId ? await ownJob(actor, input.parentJobId) : null;
          const id = crypto.randomUUID();
          row = await prisma.dataTransferJob.create({
            data: {
              id,
              kind: "import",
              status: "awaiting_upload",
              userId: actor.userId,
              contextSpaceId: actor.spaceId,
              fileName: input.fileName,
              archiveKey: archiveKey("imports", actor.userId, id),
              archiveBytes: BigInt(input.bytes),
              idempotencyKey: input.idempotencyKey,
              parentJobId: parent?.id ?? null,
              scope: { label: input.fileName } as Prisma.InputJsonValue,
              progress: emptyProgress("uploading") as unknown as Prisma.InputJsonValue,
            },
          });
          audit("data_transfer.import.created", {
            "user.id": actor.userId,
            "job.id": row.id,
            bytes: input.bytes,
          });
        }
        const expiresAt = Date.now() + TRANSFER_TOKEN_TTL_MS;
        return {
          job: jobDto(row),
          uploadUrl: `${DATA_TRANSFER_UPLOAD_PATH}/${row.id}`,
          uploadToken: issueTransferToken(t().secret, {
            purpose: "upload",
            jobId: row.id,
            userId: actor.userId,
            bytes: Number(row.archiveBytes ?? input.bytes),
            expiresAt,
          }),
          expiresAt: new Date(expiresAt).toISOString(),
        };
      }),

      preview: enabled.dataTransfer.preview.handler(async ({ context, input }) => {
        const actor = context.actor;
        const row = await ownJob(actor, input.jobId);
        if (row.kind !== "import") throw new ORPCError("NOT_FOUND");
        const preview = previewOf(row);
        const room = await t().capacity.room(actor);
        const sourceBots = preview.bots.length;
        const result: DataTransferPreview = {
          job: jobDto(row),
          manifest: {
            sourceEdition: preview.manifest.sourceEdition,
            createdAt: preview.manifest.createdAt,
            scopeKind: preview.manifest.scope.kind,
            incremental: Boolean(preview.manifest.incremental),
            appVersion: preview.manifest.appVersion,
          },
          workspaces: preview.workspaces,
          bots: preview.bots.map(({ sid, name, updatedAt }) => ({ sid, name, updatedAt })),
          entities: preview.entities,
          planFit:
            room.bots === null && room.workspaces === null
              ? null
              : {
                  bots: { total: preview.entities.bots?.new ?? sourceBots, limit: room.bots },
                  workspaces: { total: preview.workspaces.length, limit: room.workspaces },
                },
          memory: {
            archiveHas: preview.semanticCount,
            destinationConfigured: await memoryConfigured(actor.spaceId),
          },
          warnings: [
            ...preview.warnings,
            ...(t().edition === "free" && preview.manifest.sourceEdition === "cloud"
              ? [
                  {
                    code: "cloud_only",
                    text: "Cloud-only items like billing, trusted sites and plan settings aren't part of Krypton Free.",
                  },
                ]
              : []),
          ],
          invalidRows: preview.invalidRows,
        };
        return result;
      }),

      confirmImport: enabled.dataTransfer.confirmImport.handler(async ({ context, input }) => {
        const actor = context.actor;
        const row = await ownJob(actor, input.jobId);
        if (row.kind !== "import") throw new ORPCError("NOT_FOUND");
        if (row.status !== "awaiting_confirm")
          throw refused(
            "CONFLICT",
            row.status === "running" || DATA_TRANSFER_TERMINAL.has(row.status as never)
              ? "already_confirmed"
              : "not_ready",
            "This import already started or isn't ready.",
          );
        const { jobId: _jobId, ...rest } = input;
        const options = DataTransferImportOptionsSchema.parse(rest);
        const preview = previewOf(row);
        const archiveBots = new Set(preview.bots.map((bot) => bot.sid));
        if (options.selectedBotSids?.some((sid) => !archiveBots.has(sid)))
          throw refused("BAD_REQUEST", "selection_mismatch", "Choose bots from this file.");
        await assertCanImportInto(
          actor,
          options.destination.kind === "existingWorkspace" ? options.destination.spaceId : null,
        );
        // The plan's room decides which bots go in; the rest wait as "over plan limit".
        const room = await t().capacity.room(actor);
        const newBots =
          preview.bots.length -
          (preview.entities.bots?.unchanged ?? 0) -
          (preview.entities.bots?.update ?? 0);
        const selected =
          options.selectedBotSids ??
          (room.bots !== null && newBots > room.bots
            ? [...fitBotsToPlan(preview.bots, room.bots)]
            : undefined);
        if (
          room.bots !== null &&
          selected &&
          selected.length >
            room.bots +
              (preview.entities.bots?.unchanged ?? 0) +
              (preview.entities.bots?.update ?? 0)
        )
          throw refused(
            "BAD_REQUEST",
            "over_plan_limit",
            `Your plan fits ${room.bots} more bots. Choose fewer.`,
          );
        const destinationSpace =
          options.destination.kind === "existingWorkspace" ? options.destination.spaceId : null;
        const started = await prisma.$transaction(async (tx) => {
          await lockUser(tx, actor, "import");
          if (await importBusy(tx, actor, destinationSpace, row.sourceInstanceId, row.id))
            return null;
          const updated = await tx.dataTransferJob.updateMany({
            where: { id: row.id, status: "awaiting_confirm" },
            data: {
              status: "running",
              spaceId: destinationSpace,
              options: {
                ...options,
                ...(selected ? { selectedBotSids: selected } : {}),
              } as unknown as Prisma.InputJsonValue,
              heartbeatAt: new Date(),
              // Validation used some; the import gets its own budget.
              attempts: 0,
              progress: emptyProgress("starting") as unknown as Prisma.InputJsonValue,
            },
          });
          return updated.count === 1;
        });
        if (started === null)
          throw refused(
            "CONFLICT",
            "import_running",
            "Another import into this workspace is running. Wait for it to finish.",
          );
        if (!started)
          throw refused("CONFLICT", "already_confirmed", "This import already started.");
        await enqueue("data_transfer.import", row.id);
        audit("data_transfer.import.confirmed", {
          "user.id": actor.userId,
          "job.id": row.id,
          destination: options.destination.kind,
        });
        return jobDto(await ownJob(actor, row.id));
      }),

      get: enabled.dataTransfer.get.handler(async ({ context, input }) =>
        jobDto(await ownJob(context.actor, input.jobId)),
      ),

      items: enabled.dataTransfer.items.handler(async ({ context, input }) => {
        const actor = context.actor;
        await ownJob(actor, input.jobId);
        const reasons = input.fixAction
          ? (Object.entries(DATA_TRANSFER_REASONS)
              .filter(([, fix]) => fix === input.fixAction)
              .map(([reason]) => reason) as DataTransferReason[])
          : undefined;
        const where: Prisma.DataTransferItemWhereInput = {
          jobId: input.jobId,
          userId: actor.userId,
          ...(input.outcome ? { outcome: { in: input.outcome } } : {}),
          ...(input.entity ? { entity: input.entity } : {}),
          ...(reasons ? { reason: { in: reasons } } : {}),
        };
        const rows = await prisma.dataTransferItem.findMany({
          where: { ...where, ...(input.cursor ? { id: { gt: input.cursor } } : {}) },
          orderBy: { id: "asc" },
          take: input.limit + 1,
        });
        const page = rows.slice(0, input.limit);
        const grouped = await prisma.dataTransferItem.groupBy({
          by: ["reason"],
          where: { jobId: input.jobId, userId: actor.userId, reason: { not: null } },
          _count: { _all: true },
        });
        const fixes: Partial<Record<DataTransferFixAction, number>> = {};
        for (const group of grouped) {
          const reason = DataTransferReasonSchema.safeParse(group.reason);
          const fix = reason.success ? dataTransferFixAction(reason.data) : null;
          if (fix) fixes[fix] = (fixes[fix] ?? 0) + group._count._all;
        }
        return {
          items: page.map((item) => {
            const reason = DataTransferReasonSchema.safeParse(item.reason);
            const outcome = DataTransferOutcomeSchema.safeParse(item.outcome);
            return {
              entity: DataTransferEntityKindSchema.catch("workspaces").parse(item.entity),
              sid: item.sid,
              label: item.label,
              outcome: outcome.success ? outcome.data : "failed",
              reason: reason.success ? reason.data : null,
              fixAction: reason.success ? dataTransferFixAction(reason.data) : null,
              targetId: item.targetId,
            };
          }),
          nextCursor: rows.length > input.limit ? (page.at(-1)?.id ?? null) : null,
          fixes,
        };
      }),

      list: enabled.dataTransfer.list.handler(async ({ context, input }) => {
        const rows = await prisma.dataTransferJob.findMany({
          where: { userId: context.actor.userId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: input.limit + 1,
          ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        });
        const page = rows.slice(0, input.limit);
        return {
          jobs: page.map((row) => jobDto(row)),
          nextCursor: rows.length > input.limit ? (page.at(-1)?.id ?? null) : null,
        };
      }),

      cancel: enabled.dataTransfer.cancel.handler(async ({ context, input }) => {
        const actor = context.actor;
        const row = await ownJob(actor, input.jobId);
        if (DATA_TRANSFER_TERMINAL.has(row.status as never) || row.status === "cancelling")
          throw refused("CONFLICT", "not_cancellable", "This one already finished.");
        // Nothing runs before confirmation, so those stop at once and drop the upload.
        const idle = ["awaiting_upload", "awaiting_confirm"].includes(row.status);
        if (idle && row.archiveKey)
          await t()
            .store.delete([row.archiveKey])
            .catch(() => undefined);
        const updated = await prisma.dataTransferJob.update({
          where: { id: row.id },
          data: idle
            ? { status: "cancelled", finishedAt: new Date(), archiveKey: null }
            : { status: "cancelling", cancelRequested: true },
        });
        audit(`data_transfer.${row.kind}.cancelled`, { "user.id": actor.userId, "job.id": row.id });
        return jobDto(updated);
      }),

      resume: enabled.dataTransfer.resume.handler(async ({ context, input }) => {
        const actor = context.actor;
        const row = await ownJob(actor, input.jobId);
        if (row.kind !== "import" || row.status !== "cancelled" || !row.preview)
          throw refused("CONFLICT", "not_resumable", "Only a stopped import can continue.");
        if (!row.archiveKey || (row.expiresAt && row.expiresAt < new Date()))
          throw refused(
            "GONE",
            "archive_expired",
            "The file was deleted. Upload it again to finish.",
          );
        const options = DataTransferImportOptionsSchema.parse(row.options);
        const destinationSpace =
          options.destination.kind === "existingWorkspace" ? options.destination.spaceId : null;
        await assertCanImportInto(actor, destinationSpace);
        const resumed = await prisma.$transaction(async (tx) => {
          await lockUser(tx, actor, "import");
          if (await importBusy(tx, actor, destinationSpace, row.sourceInstanceId, row.id))
            return null;
          const updated = await tx.dataTransferJob.updateMany({
            where: { id: row.id, status: "cancelled" },
            data: {
              status: "running",
              cancelRequested: false,
              finishedAt: null,
              heartbeatAt: new Date(),
              attempts: 0,
            },
          });
          return updated.count === 1;
        });
        if (resumed === null)
          throw refused(
            "CONFLICT",
            "import_running",
            "Another import into this workspace is running. Wait for it to finish.",
          );
        if (!resumed) throw refused("CONFLICT", "not_resumable", "This import already continued.");
        await enqueue("data_transfer.import", row.id);
        audit("data_transfer.import.resumed", { "user.id": actor.userId, "job.id": row.id });
        return jobDto(await ownJob(actor, row.id));
      }),

      retry: enabled.dataTransfer.retry.handler(async ({ context, input }) => {
        const actor = context.actor;
        const existing = await prisma.dataTransferJob.findUnique({
          where: {
            userId_idempotencyKey: { userId: actor.userId, idempotencyKey: input.idempotencyKey },
          },
        });
        if (existing) return jobDto(existing);
        const parent = await ownJob(actor, input.jobId);
        if (parent.kind !== "import" || !parent.preview)
          throw refused("BAD_REQUEST", "nothing_to_retry", "There's nothing to retry.");
        if (!parent.archiveKey || (parent.expiresAt && parent.expiresAt < new Date()))
          throw refused(
            "GONE",
            "archive_expired",
            "The file was deleted. Upload it again to finish.",
          );
        const only: DataTransferOutcome[] = input.only ?? [...DATA_TRANSFER_RETRYABLE];
        const waiting = await prisma.dataTransferItem.count({
          where: {
            jobId: parent.id,
            OR: [{ outcome: { in: only } }, { reason: "parent_skipped" }],
          },
        });
        if (!waiting) throw refused("BAD_REQUEST", "nothing_to_retry", "There's nothing to retry.");
        await assertRate(actor, "import");
        const parentOptions = DataTransferImportOptionsSchema.parse(parent.options);
        await assertCanImportInto(
          actor,
          parentOptions.destination.kind === "existingWorkspace"
            ? parentOptions.destination.spaceId
            : null,
        );
        const options = retryImportOptions(parentOptions, only);
        // A new-workspace import retries into the workspaces it already made.
        const child = await prisma.$transaction(async (tx) => {
          await lockUser(tx, actor, "import");
          if (await importBusy(tx, actor, parent.spaceId, parent.sourceInstanceId, parent.id))
            return null;
          return tx.dataTransferJob.create({
            data: {
              kind: "import",
              status: "running",
              userId: actor.userId,
              contextSpaceId: parent.contextSpaceId,
              spaceId: parent.spaceId,
              scope: parent.scope as Prisma.InputJsonValue,
              options: options as Prisma.InputJsonValue,
              parentJobId: parent.id,
              fileName: parent.fileName,
              archiveKey: parent.archiveKey,
              archiveBytes: parent.archiveBytes,
              manifest: parent.manifest as Prisma.InputJsonValue,
              preview: parent.preview as Prisma.InputJsonValue,
              sourceInstanceId: parent.sourceInstanceId,
              incremental: (parent.incremental as Prisma.InputJsonValue) ?? undefined,
              idempotencyKey: input.idempotencyKey,
              expiresAt: parent.expiresAt,
              heartbeatAt: new Date(),
              progress: emptyProgress("starting") as unknown as Prisma.InputJsonValue,
            },
          });
        });
        if (!child)
          throw refused(
            "CONFLICT",
            "import_running",
            "Another import into this workspace is running. Wait for it to finish.",
          );
        await enqueue("data_transfer.import", child.id);
        audit("data_transfer.import.retried", {
          "user.id": actor.userId,
          "job.id": child.id,
          parent: parent.id,
        });
        return jobDto(child);
      }),

      downloadUrl: enabled.dataTransfer.downloadUrl.handler(async ({ context, input }) => {
        const actor = context.actor;
        const row = await ownJob(actor, input.jobId);
        if (row.kind !== "export") throw new ORPCError("NOT_FOUND");
        if (row.status !== "completed" && row.status !== "completed_with_issues")
          throw refused("CONFLICT", "not_ready", "The export isn't ready yet.");
        if (!row.archiveKey || (row.expiresAt && row.expiresAt < new Date()))
          throw refused("GONE", "expired", "This file was deleted. Export again.");
        if (!allowDownload(actor.userId))
          throw refused("TOO_MANY_REQUESTS", "slow_down", "Too many downloads. Try again later.");
        const expiresAt = Date.now() + TRANSFER_TOKEN_TTL_MS;
        const token = issueTransferToken(t().secret, {
          purpose: "download",
          jobId: row.id,
          userId: actor.userId,
          expiresAt,
        });
        audit("data_transfer.export.downloaded", { "user.id": actor.userId, "job.id": row.id });
        return {
          url: `${DATA_TRANSFER_DOWNLOAD_PATH}/${row.id}?token=${encodeURIComponent(token)}`,
          expiresAt: new Date(expiresAt).toISOString(),
        };
      }),

      extend: enabled.dataTransfer.extend.handler(async ({ context, input }) => {
        const row = await ownJob(context.actor, input.jobId);
        if (row.extended)
          throw refused("CONFLICT", "already_extended", "This file was already kept longer.");
        if (!row.archiveKey || !row.expiresAt || row.expiresAt < new Date())
          throw refused("GONE", "expired", "This file was deleted.");
        const cap = row.createdAt.getTime() + DATA_TRANSFER_LIMITS.maxRetentionDays * DAY_MS;
        const updated = await prisma.dataTransferJob.update({
          where: { id: row.id },
          data: {
            extended: true,
            expiresAt: new Date(Math.min(row.expiresAt.getTime() + 7 * DAY_MS, cap)),
          },
        });
        return jobDto(updated);
      }),

      delete: enabled.dataTransfer.delete.handler(async ({ context, input }) => {
        const row = await ownJob(context.actor, input.jobId);
        if (["running", "validating", "queued", "cancelling"].includes(row.status))
          throw refused("CONFLICT", "running", "Stop it first.");
        if (row.archiveKey) {
          // A retry shares its parent's file; it goes when the last job stops using it.
          const sharing = await prisma.dataTransferJob.count({
            where: {
              archiveKey: row.archiveKey,
              id: { not: row.id },
              userId: context.actor.userId,
            },
          });
          if (!sharing) await t().store.delete([row.archiveKey]);
        }
        await prisma.dataTransferJob.update({
          where: { id: row.id },
          data: {
            archiveKey: null,
            // Not yet started: it stops here, or a later confirm would run with no file.
            ...(row.status === "awaiting_upload" || row.status === "awaiting_confirm"
              ? { status: "cancelled", finishedAt: new Date() }
              : DATA_TRANSFER_TERMINAL.has(row.status as never) &&
                  row.status !== "failed" &&
                  row.status !== "cancelled"
                ? { status: "expired" }
                : {}),
          },
        });
        audit("data_transfer.archive.deleted", {
          "user.id": context.actor.userId,
          "job.id": row.id,
        });
        return { ok: true as const };
      }),
    },
  };
}
