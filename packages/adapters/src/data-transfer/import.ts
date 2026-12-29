import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { SemanticMemoryBrowser, SemanticMemoryTarget } from "@krypton/adapter-kit";
import type {
  Actor,
  DataTransferConflictPolicy,
  DataTransferEntityKind,
  DataTransferImportOptions,
  DataTransferLine,
  DataTransferManifest,
  DataTransferOutcome,
  DataTransferReason,
} from "@krypton/contracts";
import {
  BotAvatarSetSchema,
  DATA_TRANSFER_ENTITY_KINDS,
  DATA_TRANSFER_LINE_SCHEMAS,
  DataTransferImportOptionsSchema,
  MessageBlock,
  RoutineSubscriptionsSchema,
  RoutineWatchSchema,
} from "@krypton/contracts";
import type { ZipReader } from "@krypton/core";
import {
  DEFAULT_CONFLICT_POLICY,
  decideConflict,
  hasMixedOneShotSchedule,
  importedName,
  isOneShotRoutineCrons,
  nextCronDateAcrossStrict,
  readNdjson,
} from "@krypton/core";
import type { Prisma } from "@krypton/db";
import { createSpaceForMember, findModelCredential, runAsSystem, runAsTenant } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import { assertNoMcpEndpointCredential, assertSafeRemoteUrl } from "../mcp/remote-mcp.js";
import { persistPreparedSecret } from "../secrets/secret-persistence.js";
import { entityFiles, entityPathMatches, openArchive } from "./archive-read.js";
import type { DataTransferDeps } from "./deps.js";
import type { JobRow } from "./service.js";
import {
  DataTransferCancelled,
  finalStatus,
  isWorkspaceAdmin,
  JobProgress,
  recordItem,
  retentionDays,
} from "./service.js";
import type { ImportPreviewData } from "./validate.js";

type Line<K extends DataTransferEntityKind> = DataTransferLine<K>;
type Result = {
  outcome: DataTransferOutcome;
  reason?: DataTransferReason;
  targetId?: string | null;
  label: string;
  sourceUpdatedAt?: string;
  contentHash?: string;
  /** Mapping key when it differs from the line's sid (semantic memory dedupes per target). */
  mapSid?: string;
};

const PORTABLE_BLOCKS = new Set(["text", "card", "chart", "subagent"]);
const MEMORY_GAP_MS = 250;
const MESSAGE_BATCH = 100;

/** Children of these kinds are retried when their parent was over a limit, too. */
const ITEM_KINDS = DATA_TRANSFER_ENTITY_KINDS.filter((kind) => kind !== "messages");

interface ImportContext {
  deps: DataTransferDeps;
  job: JobRow;
  userId: string;
  options: DataTransferImportOptions;
  manifest: DataTransferManifest;
  localInstance: string;
  progress: JobProgress;
  /** workspace sid -> destination Space id (null = skipped). */
  destinations: Map<string, string | null>;
  /** entity:sid of rows to process on a retry; null processes everything. */
  retryOnly: Set<string> | null;
  selectedBots: Set<string> | null;
  memoryTargets: Map<string, { browser: SemanticMemoryBrowser | null }>;
  takenNames: Map<string, Set<string>>;
}

const actorFor = (ctx: ImportContext, spaceId: string): Actor => ({
  userId: ctx.userId,
  spaceId,
  email: "import@localhost.invalid",
  isDeploymentOwner: false,
});

function policyFor(ctx: ImportContext, kind: DataTransferEntityKind): DataTransferConflictPolicy {
  return ctx.options.policies[kind] ?? DEFAULT_CONFLICT_POLICY[kind];
}

function isPlanLimit(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "SpaceLimitError" || error.name.endsWith("PlanLimitError"))
  );
}

/** Mapping of a source row in a destination Space; an archive this instance made maps to itself. */
async function lookup(
  ctx: ImportContext,
  spaceId: string,
  entity: DataTransferEntityKind,
  sid: string,
  exists: (id: string) => Promise<boolean>,
): Promise<{ targetId: string; sourceUpdatedAt: Date | null; targetExists: boolean } | null> {
  const row = await ctx.deps.prisma.dataTransferMapping.findUnique({
    where: { spaceId_entity_sid: { spaceId, entity, sid } },
  });
  if (row) {
    return {
      targetId: row.targetId,
      sourceUpdatedAt: row.sourceUpdatedAt,
      targetExists: await exists(row.targetId),
    };
  }
  const [instance, id] = splitSid(sid);
  if (instance === ctx.localInstance && id && (await exists(id))) {
    return { targetId: id, sourceUpdatedAt: null, targetExists: true };
  }
  return null;
}

function splitSid(sid: string): [string, string] {
  const at = sid.lastIndexOf(":");
  return at < 0 ? ["", sid] : [sid.slice(0, at), sid.slice(at + 1)];
}

async function mapped(
  ctx: ImportContext,
  spaceId: string,
  entity: DataTransferEntityKind,
  sid: string,
  exists: (id: string) => Promise<boolean>,
): Promise<string | null> {
  const found = await lookup(ctx, spaceId, entity, sid, exists);
  return found?.targetExists ? found.targetId : null;
}

async function saveMapping(
  ctx: ImportContext,
  spaceId: string,
  entity: DataTransferEntityKind,
  sid: string,
  result: Result,
) {
  if (!result.targetId) return;
  const data = {
    targetId: result.targetId,
    sourceUpdatedAt: result.sourceUpdatedAt ? new Date(result.sourceUpdatedAt) : null,
    contentHash: result.contentHash ?? null,
  };
  await ctx.deps.prisma.dataTransferMapping.upsert({
    where: { spaceId_entity_sid: { spaceId, entity, sid } },
    create: { spaceId, entity, sid, ...data },
    update: data,
  });
}

// Row security on these tables is Space-wide, so every check also pins the importer's own rows:
// an archive's "maps to itself" id must never reach another member's routine, chat or note.
const exists = {
  bot: (ctx: ImportContext, spaceId: string) => async (id: string) =>
    Boolean(
      await ctx.deps.prisma.bot.findFirst({
        where: { id, spaceId, userId: ctx.userId, archivedAt: null },
        select: { id: true },
      }),
    ),
  group: (ctx: ImportContext, spaceId: string) => async (id: string) =>
    Boolean(
      await ctx.deps.prisma.chatGroup.findFirst({
        where: { id, spaceId, userId: ctx.userId, archivedAt: null },
        select: { id: true },
      }),
    ),
  space: (ctx: ImportContext) => async (id: string) => adminOf(ctx, id),
  section: (ctx: ImportContext, spaceId: string) => async (id: string) =>
    Boolean(
      await ctx.deps.prisma.botSection.findFirst({
        where: { id, spaceId, userId: ctx.userId },
        select: { id: true },
      }),
    ),
  routine: (ctx: ImportContext, spaceId: string) => async (id: string) =>
    Boolean(
      await ctx.deps.prisma.routine.findFirst({
        where: { id, spaceId, userId: ctx.userId },
        select: { id: true },
      }),
    ),
  skill: (ctx: ImportContext, spaceId: string) => async (id: string) =>
    Boolean(
      await ctx.deps.prisma.agentSkill.findFirst({
        where: { id, spaceId, userId: ctx.userId },
        select: { id: true },
      }),
    ),
  mcp: (ctx: ImportContext, spaceId: string) => async (id: string) =>
    Boolean(
      await ctx.deps.prisma.mcpServer.findFirst({
        where: { id, spaceId, userId: ctx.userId },
        select: { id: true },
      }),
    ),
  thread: (ctx: ImportContext, spaceId: string) => async (id: string) =>
    Boolean(
      await ctx.deps.prisma.thread.findFirst({
        where: { id, spaceId, userId: ctx.userId },
        select: { id: true },
      }),
    ),
  memory: (ctx: ImportContext, spaceId: string) => async (id: string) =>
    Boolean(
      await ctx.deps.prisma.memoryDocument.findFirst({
        where: { id, spaceId, userId: ctx.userId },
        select: { id: true },
      }),
    ),
  any: () => async () => true,
};

/** True when this person still owns or administers a live workspace. */
export async function adminOf(ctx: Pick<ImportContext, "deps" | "userId">, spaceId: string) {
  const member = await ctx.deps.prisma.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId, userId: ctx.userId } },
    select: { role: true, space: { select: { deletingAt: true } } },
  });
  return Boolean(member && !member.space.deletingAt && isWorkspaceAdmin(member.role));
}

// ---- Importers, one per entity ---------------------------------------------------------------

/** A workspace an earlier import of this source workspace created, in a space this person is in. */
async function earlierWorkspace(ctx: ImportContext, sid: string): Promise<string | null> {
  const spaces = (
    await ctx.deps.prisma.spaceMember.findMany({
      where: { userId: ctx.userId },
      select: { spaceId: true },
    })
  ).map((row) => row.spaceId);
  if (!spaces.length) return null;
  const row = await runAsSystem("data transfer import reads the person's own mappings", () =>
    ctx.deps.prisma.dataTransferMapping.findFirst({
      where: { spaceId: { in: spaces }, entity: "workspaces", sid },
      orderBy: { updatedAt: "desc" },
      select: { targetId: true },
    }),
  );
  return row?.targetId ?? null;
}

async function importWorkspace(ctx: ImportContext, line: Line<"workspaces">): Promise<Result> {
  const destination = ctx.options.destination;
  if (destination.kind === "existingWorkspace") {
    // Checked again here: someone demoted or removed after confirming writes nothing.
    if (!(await adminOf(ctx, destination.spaceId))) {
      ctx.destinations.set(line.sid, null);
      return { outcome: "failed", reason: "no_access", label: line.name };
    }
    ctx.destinations.set(line.sid, destination.spaceId);
    return {
      outcome: "updated",
      reason: "unchanged",
      targetId: destination.spaceId,
      label: line.name,
    };
  }
  // A resumed or retried job reuses the workspace it already made.
  const previous = await ctx.deps.prisma.dataTransferItem.findFirst({
    where: {
      jobId: { in: [ctx.job.id, ...(ctx.job.parentJobId ? [ctx.job.parentJobId] : [])] },
      entity: "workspaces",
      sid: line.sid,
      targetId: { not: null },
    },
    select: { targetId: true },
  });
  // Importing the same file again lands in the workspace an earlier import filled, never a copy.
  const reuse = previous?.targetId ?? (await earlierWorkspace(ctx, line.sid));
  if (reuse && (await exists.space(ctx)(reuse))) {
    ctx.destinations.set(line.sid, reuse);
    return {
      outcome: "skipped",
      reason: "unchanged",
      targetId: reuse,
      label: line.name,
    };
  }
  const single = ctx.manifest.entities.workspaces?.count === 1;
  const name = (single && destination.name) || line.name;
  try {
    const space = await runAsSystem("create a Space for an import", () =>
      createSpaceForMember(ctx.deps.prisma, {
        currentSpaceId: ctx.job.contextSpaceId,
        userId: ctx.userId,
        name: name.slice(0, 60),
      }),
    );
    ctx.destinations.set(line.sid, space.id);
    return { outcome: "created", targetId: space.id, label: space.name };
  } catch (error) {
    ctx.destinations.set(line.sid, null);
    if (isPlanLimit(error))
      return { outcome: "over_plan_limit", reason: "over_plan_limit", label: line.name };
    throw error;
  }
}

async function importSkill(
  ctx: ImportContext,
  spaceId: string,
  line: Line<"skills">,
): Promise<Result> {
  const db = ctx.deps.prisma;
  const found = await lookup(ctx, spaceId, "skills", line.sid, exists.skill(ctx, spaceId));
  const taken = await names(ctx, spaceId, "skills", async () =>
    (
      await db.agentSkill.findMany({
        where: { spaceId, userId: ctx.userId },
        select: { name: true },
      })
    ).map((row) => row.name),
  );
  const decision = decideConflict({
    mapping: found,
    policy: policyFor(ctx, "skills"),
    sourceUpdatedAt: line.updatedAt ? new Date(line.updatedAt) : null,
    nameTaken: !found?.targetExists && taken.has(line.name.toLowerCase()),
  });
  if (decision.action === "skip")
    return {
      outcome: "skipped",
      reason: decision.reason,
      targetId: found?.targetId,
      label: line.name,
    };
  const files = line.files ?? undefined;
  if (decision.action === "update" && found) {
    await db.agentSkill.update({
      where: { id: found.targetId },
      data: { description: line.description, content: line.content, ...(files ? { files } : {}) },
    });
    return {
      outcome: "updated",
      targetId: found.targetId,
      label: line.name,
      sourceUpdatedAt: line.updatedAt,
    };
  }
  const name = importedName(line.name, taken, 120);
  const row = await db.agentSkill.create({
    data: {
      spaceId,
      userId: ctx.userId,
      name,
      description: line.description,
      content: line.content,
      source: "user",
      ...(files ? { files } : {}),
    },
  });
  taken.add(name.toLowerCase());
  return {
    outcome: name === line.name ? "created" : "duplicated",
    reason: name === line.name ? undefined : "name_conflict",
    targetId: row.id,
    label: name,
    sourceUpdatedAt: line.updatedAt,
  };
}

/** Krypton fork hook: KRYPTON_ADMIN_EMAILS (else KRYPTON_OWNER_EMAIL) with a verified email, as in the API. */
async function isDeploymentAdmin(ctx: ImportContext): Promise<boolean> {
  const env = ctx.deps.env ?? process.env;
  const admins = (env.KRYPTON_ADMIN_EMAILS?.trim() || env.KRYPTON_OWNER_EMAIL?.trim() || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  if (admins.length === 0) return false;
  const user = await ctx.deps.prisma.user.findUnique({
    where: { id: ctx.userId },
    select: { email: true, emailVerified: true },
  });
  return Boolean(user?.emailVerified && admins.includes(user.email.toLowerCase()));
}

/** A local (stdio) server runs with the worker's own access, so only an admin may import one. */
export function mcpImportNeedsAdmin(line: { transport: string; command: string | null }): boolean {
  return line.transport.trim().toLowerCase() === "stdio" || Boolean(line.command?.trim());
}

/** Krypton fork hook: the same remote endpoint rules as adding a server by hand. */
async function mcpImportEndpointSafe(
  ctx: ImportContext,
  line: { endpoint: string | null },
): Promise<boolean> {
  if (!line.endpoint) return true;
  const env = ctx.deps.env ?? process.env;
  try {
    await assertSafeRemoteUrl(line.endpoint, undefined, {
      allowPrivateEndpoint: env.MCP_ALLOW_PRIVATE_ENDPOINT === "true",
    });
    assertNoMcpEndpointCredential(line.endpoint);
    return true;
  } catch {
    return false;
  }
}

export async function importMcpServer(
  ctx: ImportContext,
  spaceId: string,
  line: Line<"mcpServers">,
): Promise<Result> {
  const db = ctx.deps.prisma;
  const found = await lookup(ctx, spaceId, "mcpServers", line.sid, exists.mcp(ctx, spaceId));
  if (found?.targetExists)
    return { outcome: "skipped", reason: "unchanged", targetId: found.targetId, label: line.name };
  if (mcpImportNeedsAdmin(line) && !(await isDeploymentAdmin(ctx)))
    return { outcome: "skipped", reason: "mcp_stdio_admin_only", label: line.name };
  if (!(await mcpImportEndpointSafe(ctx, line)))
    return { outcome: "skipped", reason: "invalid_row", label: line.name };
  const slugs = new Set(
    (
      await db.mcpServer.findMany({
        where: { spaceId, userId: ctx.userId },
        select: { slug: true },
      })
    ).map((row) => row.slug),
  );
  let slug = line.slug;
  for (let n = 2; slugs.has(slug) && n < 1000; n += 1) slug = `${line.slug.slice(0, 58)}-${n}`;
  // Imported off and without keys: nothing connects to an endpoint until the user turns it on.
  // Krypton fork hook: stdio arguments go into the encrypted secret, never the plaintext column.
  // Without a secret store (tests) they stay in the legacy column, which readers still honor.
  const toSecret = line.args.length > 0 && ctx.deps.secrets;
  const stored = toSecret
    ? await ctx.deps.secrets?.put(JSON.stringify({ args: line.args }), {
        signal: new AbortController().signal,
        operationId: "data-transfer-import",
        traceId: "data-transfer-import",
        spaceId,
        userId: ctx.userId,
      })
    : undefined;
  const create = (tx: Prisma.TransactionClient) =>
    tx.mcpServer.create({
      data: {
        spaceId,
        userId: ctx.userId,
        slug,
        name: line.name,
        description: line.description,
        transport: line.transport,
        endpoint: line.endpoint,
        command: line.command,
        args: stored ? [] : line.args,
        hasArgs: line.args.length > 0,
        secretId: stored?.id,
        env: {},
        headers: {},
        enabled: false,
      },
    });
  const row =
    stored && ctx.deps.secrets
      ? await persistPreparedSecret(db, ctx.deps.secrets, stored, () =>
          db.$transaction(async (tx) => {
            await tx.secret.create({
              data: {
                id: stored.id,
                userId: ctx.userId,
                spaceId,
                kind: "mcp",
                ciphertext: stored.ciphertext,
              },
            });
            return create(tx);
          }),
        )
      : await create(db);
  return {
    outcome: "created",
    reason: "mcp_needs_setup",
    targetId: row.id,
    label: line.name,
    sourceUpdatedAt: line.updatedAt,
  };
}

async function bindMcpServers(ctx: ImportContext, spaceId: string, line: Line<"mcpServers">) {
  const serverId = await mapped(ctx, spaceId, "mcpServers", line.sid, exists.mcp(ctx, spaceId));
  if (!serverId) return;
  for (const botSid of line.botSids) {
    const botId = await mapped(ctx, spaceId, "bots", botSid, exists.bot(ctx, spaceId));
    if (!botId) continue;
    await ctx.deps.prisma.botMcpServer.upsert({
      where: { botId_serverId_userId: { botId, serverId, userId: ctx.userId } },
      create: { spaceId, botId, serverId, userId: ctx.userId },
      update: {},
    });
  }
}

async function importSection(
  ctx: ImportContext,
  spaceId: string,
  line: Line<"botSections">,
): Promise<Result> {
  const row = await ctx.deps.prisma.botSection.upsert({
    where: { spaceId_userId_name: { spaceId, userId: ctx.userId, name: line.name } },
    create: { spaceId, userId: ctx.userId, name: line.name, position: line.position },
    update: {},
  });
  return {
    outcome: "created",
    targetId: row.id,
    label: line.name,
    sourceUpdatedAt: line.updatedAt,
  };
}

async function importBot(ctx: ImportContext, spaceId: string, line: Line<"bots">): Promise<Result> {
  const db = ctx.deps.prisma;
  const found = await lookup(ctx, spaceId, "bots", line.sid, exists.bot(ctx, spaceId));
  if (line.deleted) {
    if (found?.targetExists && ctx.options.applyDeletions) {
      await db.bot.update({ where: { id: found.targetId }, data: { archivedAt: new Date() } });
      return { outcome: "updated", targetId: found.targetId, label: line.name };
    }
    return { outcome: "skipped", reason: "unchanged", targetId: found?.targetId, label: line.name };
  }
  if (ctx.selectedBots && !ctx.selectedBots.has(line.sid) && !found?.targetExists)
    return { outcome: "over_plan_limit", reason: "over_plan_limit", label: line.name };
  const taken = await names(ctx, spaceId, "bots", async () =>
    (
      await db.bot.findMany({
        where: { spaceId, userId: ctx.userId, archivedAt: null },
        select: { name: true },
      })
    ).map((row) => row.name),
  );
  const decision = decideConflict({
    mapping: found,
    policy: policyFor(ctx, "bots"),
    sourceUpdatedAt: line.updatedAt ? new Date(line.updatedAt) : null,
    nameTaken: !found?.targetExists && taken.has(line.name.toLowerCase()),
  });
  if (decision.action === "skip")
    return {
      outcome: "skipped",
      reason: decision.reason,
      targetId: found?.targetId,
      label: line.name,
    };
  const actor = actorFor(ctx, spaceId);
  const keyed = line.modelProvider
    ? Boolean(await findModelCredential(db, actor, line.modelProvider))
    : true;
  const model = keyed
    ? {
        modelProvider: line.modelProvider,
        modelId: line.modelId,
        thinkingLevel: line.thinkingLevel,
      }
    : { modelProvider: null, modelId: null, thinkingLevel: null };
  const sectionId = line.sectionSid
    ? await mapped(ctx, spaceId, "botSections", line.sectionSid, exists.section(ctx, spaceId))
    : null;
  const extra = { pinned: line.pinned, teamChatRules: line.teamChatRules, sectionId };
  if (decision.action === "update" && found) {
    await db.bot.update({
      where: { id: found.targetId },
      data: {
        name: line.name,
        description: line.description,
        instructions: line.instructions,
        notifyOnFinish: line.notifyOnFinish,
        disabledBuiltinTools: line.disabledBuiltinTools,
        ...model,
        ...extra,
      },
    });
    return {
      outcome: "updated",
      reason: keyed ? undefined : "needs_key",
      targetId: found.targetId,
      label: line.name,
      sourceUpdatedAt: line.updatedAt,
    };
  }
  const name = decision.action === "duplicate" ? importedName(line.name, taken) : line.name;
  const avatarSet = BotAvatarSetSchema.safeParse(line.avatarSet);
  try {
    const bot = await ctx.deps.repos.createBot(actor, {
      name,
      description: line.description,
      instructions: line.instructions,
      notifyOnFinish: line.notifyOnFinish,
      color: line.color,
      ...(avatarSet.success ? { avatarSet: avatarSet.data } : {}),
      disabledBuiltinTools: line.disabledBuiltinTools,
      ...model,
    });
    await db.bot.update({ where: { id: bot.id }, data: extra });
    taken.add(name.toLowerCase());
    return {
      outcome: name === line.name ? "created" : "duplicated",
      reason: !keyed ? "needs_key" : name === line.name ? undefined : "name_conflict",
      targetId: bot.id,
      label: name,
      sourceUpdatedAt: line.updatedAt,
    };
  } catch (error) {
    if (isPlanLimit(error))
      return { outcome: "over_plan_limit", reason: "over_plan_limit", label: line.name };
    throw error;
  }
}

async function importGroup(
  ctx: ImportContext,
  spaceId: string,
  line: Line<"groups">,
): Promise<Result> {
  const found = await lookup(ctx, spaceId, "groups", line.sid, exists.group(ctx, spaceId));
  if (line.deleted) {
    if (found?.targetExists && ctx.options.applyDeletions) {
      await ctx.deps.prisma.chatGroup.update({
        where: { id: found.targetId },
        data: { archivedAt: new Date() },
      });
      return { outcome: "updated", targetId: found.targetId, label: line.name };
    }
    return { outcome: "skipped", reason: "unchanged", targetId: found?.targetId, label: line.name };
  }
  if (found?.targetExists) {
    const decision = decideConflict({
      mapping: found,
      policy: policyFor(ctx, "groups"),
      sourceUpdatedAt: line.updatedAt ? new Date(line.updatedAt) : null,
    });
    if (decision.action !== "update")
      return {
        outcome: "skipped",
        reason: decision.action === "skip" ? decision.reason : "unchanged",
        targetId: found.targetId,
        label: line.name,
      };
    await ctx.deps.prisma.chatGroup.update({
      where: { id: found.targetId },
      data: { name: line.name, pinned: line.pinned },
    });
    return {
      outcome: "updated",
      targetId: found.targetId,
      label: line.name,
      sourceUpdatedAt: line.updatedAt,
    };
  }
  const botIds: string[] = [];
  for (const botSid of line.memberBotSids) {
    const botId = await mapped(ctx, spaceId, "bots", botSid, exists.bot(ctx, spaceId));
    if (botId) botIds.push(botId);
  }
  if (botIds.length === 0)
    return { outcome: "skipped", reason: "parent_skipped", label: line.name };
  const group = await ctx.deps.groupRepos.createGroup(actorFor(ctx, spaceId), {
    name: line.name,
    botIds,
  });
  const sectionId = line.sectionSid
    ? await mapped(ctx, spaceId, "botSections", line.sectionSid, exists.section(ctx, spaceId))
    : null;
  await ctx.deps.prisma.chatGroup.update({
    where: { id: group.id },
    data: { pinned: line.pinned, sectionId },
  });
  return {
    outcome: "created",
    targetId: group.id,
    label: line.name,
    sourceUpdatedAt: line.updatedAt,
  };
}

function scheduleValid(crons: string[], timezone: string): boolean {
  if (hasMixedOneShotSchedule(crons)) return false;
  if (crons.length === 0 || isOneShotRoutineCrons(crons)) return true;
  try {
    return Boolean(nextCronDateAcrossStrict(crons, new Date(), timezone));
  } catch {
    return false;
  }
}

async function importRoutine(
  ctx: ImportContext,
  spaceId: string,
  line: Line<"routines">,
): Promise<Result> {
  const db = ctx.deps.prisma;
  const botId = await mapped(ctx, spaceId, "bots", line.botSid, exists.bot(ctx, spaceId));
  if (!botId) return { outcome: "skipped", reason: "parent_skipped", label: line.name };
  const found = await lookup(ctx, spaceId, "routines", line.sid, exists.routine(ctx, spaceId));
  const decision = decideConflict({
    mapping: found,
    policy: policyFor(ctx, "routines"),
    sourceUpdatedAt: line.updatedAt ? new Date(line.updatedAt) : null,
  });
  if (decision.action === "skip")
    return {
      outcome: "skipped",
      reason: decision.reason,
      targetId: found?.targetId,
      label: line.name,
    };
  const valid = scheduleValid(line.crons, line.timezone);
  const recurring = line.crons.length > 0 && !isOneShotRoutineCrons(line.crons);
  // Nothing fires unexpectedly: routines stay off unless the user asked, and only valid ones start.
  const active = ctx.options.routinesOn && line.active && valid && recurring;
  const nextRunAt = active ? nextCronDateAcrossStrict(line.crons, new Date(), line.timezone) : null;
  const thread = await db.thread.findFirst({ where: { botId, spaceId }, select: { id: true } });
  // The archive's watch passes the same checks as one typed here, minimum interval included.
  const parsedWatch = line.watch ? RoutineWatchSchema.safeParse(line.watch) : null;
  const watch = parsedWatch?.success ? parsedWatch.data : null;
  // Typed on purpose: a column the schema no longer has must fail the type check, not the import.
  const data: Omit<
    Prisma.RoutineUncheckedCreateInput,
    "spaceId" | "botId" | "userId" | "subscriptions"
  > = {
    name: line.name,
    prompt: line.prompt,
    crons: valid ? line.crons : [],
    timezone: line.timezone,
    active,
    notify: line.notify,
    modelProvider: line.modelProvider,
    modelId: line.modelId,
    thinkingLevel: line.thinkingLevel,
    ...(watch ? { watch: watch as Prisma.InputJsonValue } : {}),
    nextRunAt,
  };
  const reason: DataTransferReason | undefined = !valid ? "invalid_schedule" : undefined;
  if (decision.action === "update" && found) {
    const current = await db.routine.findUniqueOrThrow({
      where: { id: found.targetId },
      select: { subscriptions: true },
    });
    // Webhook and GitHub triggers need a new secret on this side.
    const subscriptions = RoutineSubscriptionsSchema.parse(current.subscriptions).filter(
      ({ kind }) => kind !== "webhook" && kind !== "git",
    );
    await db.routine.update({
      where: { id: found.targetId },
      data: { ...data, subscriptions: subscriptions as Prisma.InputJsonValue },
    });
    return {
      outcome: "updated",
      reason,
      targetId: found.targetId,
      label: line.name,
      sourceUpdatedAt: line.updatedAt,
    };
  }
  const row = await db.routine.create({
    data: { ...data, spaceId, botId, userId: ctx.userId, threadId: thread?.id ?? null },
  });
  return {
    outcome: "created",
    reason,
    targetId: row.id,
    label: line.name,
    sourceUpdatedAt: line.updatedAt,
  };
}

async function importThread(
  ctx: ImportContext,
  spaceId: string,
  line: Line<"threads">,
): Promise<Result> {
  const db = ctx.deps.prisma;
  const ownerId = line.botSid
    ? await mapped(ctx, spaceId, "bots", line.botSid, exists.bot(ctx, spaceId))
    : line.groupSid
      ? await mapped(ctx, spaceId, "groups", line.groupSid, exists.group(ctx, spaceId))
      : null;
  if (!ownerId) return { outcome: "skipped", reason: "parent_skipped", label: "Chat" };
  const thread = await db.thread.findFirst({
    where: { spaceId, ...(line.botSid ? { botId: ownerId } : { groupId: ownerId }) },
    select: { id: true },
  });
  if (!thread) return { outcome: "skipped", reason: "parent_missing", label: "Chat" };
  const known = await lookup(ctx, spaceId, "threads", line.sid, exists.thread(ctx, spaceId));
  return {
    outcome: known?.targetExists ? "skipped" : "created",
    reason: known?.targetExists ? "unchanged" : undefined,
    targetId: thread.id,
    label: "Chat",
  };
}

function portableBlocks(blocks: Record<string, unknown>[]): unknown[] {
  const out: unknown[] = [];
  for (const block of blocks) {
    const parsed = MessageBlock.safeParse(block);
    if (parsed.success && PORTABLE_BLOCKS.has(parsed.data.kind)) out.push(parsed.data);
    else if (typeof block.text === "string" && block.text.trim())
      out.push({ kind: "text", text: block.text.slice(0, 100_000) });
  }
  return out;
}

const nonceFor = (sid: string) =>
  `dt:${createHash("sha256").update(sid).digest("hex").slice(0, 40)}`;

/** Appends one thread's messages in batches; client nonces make every replay a no-op. */
async function importMessages(ctx: ImportContext, spaceId: string, lines: Line<"messages">[]) {
  const db = ctx.deps.prisma;
  const byThread = new Map<string, Line<"messages">[]>();
  for (const line of lines)
    byThread.set(line.threadSid, [...(byThread.get(line.threadSid) ?? []), line]);
  for (const [threadSid, batch] of byThread) {
    const threadId = await mapped(ctx, spaceId, "threads", threadSid, exists.thread(ctx, spaceId));
    if (!threadId) {
      ctx.progress.record("messages", "skipped", batch.length);
      continue;
    }
    const nonces = batch.map((line) => nonceFor(line.sid));
    const present = new Set(
      (
        await db.message.findMany({
          where: { threadId, clientNonce: { in: nonces } },
          select: { clientNonce: true },
        })
      ).map((row) => row.clientNonce),
    );
    const fresh = batch
      .map((line) => ({ line, nonce: nonceFor(line.sid), blocks: portableBlocks(line.blocks) }))
      .filter((entry) => !present.has(entry.nonce));
    const writable = fresh
      .filter((entry) => entry.blocks.length > 0)
      .sort((a, b) => a.line.seq - b.line.seq);
    ctx.progress.record("messages", "skipped", batch.length - writable.length);
    if (!writable.length) continue;
    const botIds = new Map<string, string | null>();
    for (const entry of writable) {
      const sid = entry.line.botSid;
      if (sid && !botIds.has(sid))
        botIds.set(sid, await mapped(ctx, spaceId, "bots", sid, exists.bot(ctx, spaceId)));
    }
    await db.$transaction(async (tx) => {
      const thread = await tx.thread.update({
        where: { id: threadId },
        data: { nextMessageSeq: { increment: writable.length } },
        select: { nextMessageSeq: true },
      });
      const base = thread.nextMessageSeq - writable.length;
      for (const [index, entry] of writable.entries()) {
        await tx.message.create({
          data: {
            threadId,
            seq: base + index,
            role: entry.line.role,
            blocks: entry.blocks as Prisma.InputJsonValue,
            botId: entry.line.botSid ? (botIds.get(entry.line.botSid) ?? null) : null,
            clientNonce: entry.nonce,
            createdAt: new Date(entry.line.createdAt),
          },
        });
      }
    });
    ctx.progress.record("messages", "created", writable.length);
  }
}

async function importMemoryDocument(
  ctx: ImportContext,
  spaceId: string,
  line: Line<"memoryDocuments">,
): Promise<Result> {
  const db = ctx.deps.prisma;
  const botId = line.botSid
    ? await mapped(ctx, spaceId, "bots", line.botSid, exists.bot(ctx, spaceId))
    : null;
  if (line.botSid && !botId)
    return { outcome: "skipped", reason: "parent_skipped", label: line.path };
  const scope = line.scope === "bot" && botId ? "bot" : "user";
  const found = await lookup(
    ctx,
    spaceId,
    "memoryDocuments",
    line.sid,
    exists.memory(ctx, spaceId),
  );
  const decision = decideConflict({
    mapping: found,
    policy: policyFor(ctx, "memoryDocuments"),
    sourceUpdatedAt: line.updatedAt ? new Date(line.updatedAt) : null,
  });
  if (decision.action === "skip")
    return {
      outcome: "skipped",
      reason: decision.reason,
      targetId: found?.targetId,
      label: line.path,
    };
  const context = {
    operationId: "data-transfer.import",
    traceId: ctx.job.id,
    spaceId,
    userId: ctx.userId,
    signal: AbortSignal.timeout(60_000),
  };
  let path = line.path;
  if (found?.targetExists) {
    // An earlier import may have landed this note at "imported/...": keep writing there.
    const target = await db.memoryDocument.findFirst({
      where: { id: found.targetId, spaceId, userId: ctx.userId },
      select: { path: true },
    });
    if (target) path = target.path;
  } else {
    // A seeded, never-edited document (MEMORY.md) takes the import; an edited one is kept, and so
    // is any other member's: a Space's notes are shared, so a save there would replace theirs.
    const isTaken = async (candidate: string) => {
      const existing = await db.memoryDocument.findFirst({
        where: { spaceId, scope, botId: scope === "bot" ? botId : null, path: candidate },
        select: { revision: true, userId: true },
      });
      return Boolean(existing && (existing.revision > 1 || existing.userId !== ctx.userId));
    };
    if (await isTaken(path)) path = `imported/${line.path}`.slice(0, 512);
    if (path !== line.path && (await isTaken(path)))
      path = `imported/${ctx.job.id}/${line.path}`.slice(0, 512);
  }
  try {
    const revision = await ctx.deps.memory.commit(
      {
        scope,
        botId: scope === "bot" ? (botId ?? undefined) : undefined,
        path,
        content: line.content,
      },
      context,
    );
    return {
      outcome: found?.targetExists ? "updated" : path === line.path ? "created" : "duplicated",
      reason: path === line.path ? undefined : "name_conflict",
      targetId: revision.id,
      label: path,
      sourceUpdatedAt: line.updatedAt,
    };
  } catch (error) {
    if (isPlanLimit(error))
      return { outcome: "over_plan_limit", reason: "over_plan_limit", label: line.path };
    throw error;
  }
}

async function memoryBrowser(ctx: ImportContext, spaceId: string) {
  let entry = ctx.memoryTargets.get(spaceId);
  if (!entry) {
    const configured = await ctx.deps.memoryProviders.resolve(spaceId).catch(() => null);
    entry = { browser: configured?.provider.browse ?? null };
    ctx.memoryTargets.set(spaceId, entry);
  }
  return entry.browser;
}

async function importSemantic(
  ctx: ImportContext,
  spaceId: string,
  line: Line<"semanticMemory">,
): Promise<Result> {
  const label = line.content.slice(0, 60);
  let target: SemanticMemoryTarget = { kind: "shared" };
  if (line.target.kind === "bot") {
    const botId = await mapped(ctx, spaceId, "bots", line.target.botSid, exists.bot(ctx, spaceId));
    if (!botId) return { outcome: "skipped", reason: "parent_skipped", label };
    target = { kind: "bot", botId };
  }
  const mapSid = `${line.contentHash}:${target.kind === "bot" ? target.botId : "shared"}`;
  const done = await ctx.deps.prisma.dataTransferMapping.findUnique({
    where: { spaceId_entity_sid: { spaceId, entity: "semanticMemory", sid: mapSid } },
  });
  if (done)
    return { outcome: "skipped", reason: "unchanged", label, mapSid, targetId: done.targetId };
  const browser = await memoryBrowser(ctx, spaceId);
  if (!browser) {
    if (!ctx.options.semanticFallbackToBuiltIn)
      return { outcome: "needs_setup", reason: "memory_not_configured", label };
    const path = "Imported memories.md";
    const scope = target.kind === "bot" ? "bot" : "user";
    const botId = target.kind === "bot" ? target.botId : undefined;
    const existing = await ctx.deps.prisma.memoryDocument.findFirst({
      where: { spaceId, userId: ctx.userId, scope, botId: botId ?? null, path },
      select: { content: true },
    });
    const content = `${existing?.content ?? "# Imported memories\n"}\n- ${line.content.replace(/\s+/g, " ").trim()}`;
    if (content.length > 1_000_000) return { outcome: "failed", reason: "internal", label };
    const revision = await ctx.deps.memory.commit(
      { scope, botId, path, content },
      {
        operationId: "data-transfer.import",
        traceId: ctx.job.id,
        spaceId,
        userId: ctx.userId,
        signal: AbortSignal.timeout(60_000),
      },
    );
    return {
      outcome: "created",
      targetId: revision.id,
      label,
      mapSid,
      contentHash: line.contentHash,
    };
  }
  await sleep(MEMORY_GAP_MS);
  const result = await browser
    .add(
      { target, content: line.content },
      {
        operationId: "data-transfer.import",
        traceId: ctx.job.id,
        spaceId,
        userId: ctx.userId,
        signal: AbortSignal.timeout(30_000),
      },
    )
    .catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  if (!result.ok) return { outcome: "failed", reason: "provider_unavailable", label };
  return { outcome: "created", targetId: mapSid, label, mapSid, contentHash: line.contentHash };
}

async function importConnection(
  _ctx: ImportContext,
  _spaceId: string,
  line: Line<"connections">,
): Promise<Result> {
  return {
    outcome: "skipped",
    reason: "reconnect_required",
    label: `${line.provider}: ${line.label}`.slice(0, 200),
  };
}

async function names(
  ctx: ImportContext,
  spaceId: string,
  kind: string,
  load: () => Promise<string[]>,
) {
  const key = `${spaceId}:${kind}`;
  let set = ctx.takenNames.get(key);
  if (!set) {
    set = new Set((await load()).map((name) => name.toLowerCase()));
    ctx.takenNames.set(key, set);
  }
  return set;
}

// ---- Runner ----------------------------------------------------------------------------------

type Importer<K extends DataTransferEntityKind> = (
  ctx: ImportContext,
  spaceId: string,
  line: Line<K>,
) => Promise<Result>;
const IMPORTERS: {
  [K in Exclude<DataTransferEntityKind, "workspaces" | "messages">]: Importer<K>;
} = {
  skills: importSkill,
  mcpServers: importMcpServer,
  botSections: importSection,
  bots: importBot,
  groups: importGroup,
  routines: importRoutine,
  threads: importThread,
  memoryDocuments: importMemoryDocument,
  semanticMemory: importSemantic,
  connections: importConnection,
};

function labelOf(line: Record<string, unknown>): string {
  for (const key of ["name", "path", "label"])
    if (typeof line[key] === "string") return line[key] as string;
  return "";
}

async function* lines<K extends DataTransferEntityKind>(
  zip: ZipReader,
  kind: K,
  skipFiles: ReadonlySet<string>,
): AsyncGenerator<Line<K>> {
  const schema = DATA_TRANSFER_LINE_SCHEMAS[kind];
  for (const entry of entityFiles(zip, kind)) {
    if (skipFiles.has(entry.path)) continue;
    for await (const raw of readNdjson(zip.open(entry))) {
      if ("error" in raw) continue;
      const parsed = schema.safeParse(raw.value);
      if (parsed.success) yield parsed.data as Line<K>;
    }
  }
}

async function processKind<K extends Exclude<DataTransferEntityKind, "messages">>(
  ctx: ImportContext,
  zip: ZipReader,
  kind: K,
  skipFiles: ReadonlySet<string>,
) {
  ctx.progress.setPhase(kind);
  for await (const line of lines(zip, kind, skipFiles)) {
    const sid = line.sid;
    const notRetried = ctx.retryOnly && !ctx.retryOnly.has(`${kind}:${sid}`);
    // Workspaces always run (they set destinations); semantic memory dedupes by content.
    if (notRetried && kind !== "workspaces" && kind !== "semanticMemory") continue;
    const workspaceSid =
      kind === "workspaces" ? sid : (line as { workspaceSid: string }).workspaceSid;
    let result: Result;
    let spaceId: string | null | undefined;
    try {
      if (kind === "workspaces") {
        result = await importWorkspace(ctx, line as Line<"workspaces">);
        spaceId = ctx.destinations.get(sid) ?? null;
      } else {
        spaceId = ctx.destinations.get(workspaceSid);
        if (!spaceId) {
          result = {
            outcome: "skipped",
            reason: "parent_skipped",
            label: labelOf(line as Record<string, unknown>),
          };
        } else {
          const importer = IMPORTERS[kind as keyof typeof IMPORTERS] as Importer<K>;
          result = await runAsTenant({ spaceId, userId: ctx.userId }, () =>
            importer(ctx, spaceId!, line),
          );
        }
      }
    } catch (error) {
      if (error instanceof DataTransferCancelled) throw error;
      getLogger().warn("data transfer: import row failed", {
        "job.id": ctx.job.id,
        entity: kind,
        error: error instanceof Error ? error.name : "unknown",
      });
      result = {
        outcome: "failed",
        reason: "internal",
        label: labelOf(line as Record<string, unknown>),
      };
    }
    if (spaceId && result.targetId) {
      const target = spaceId;
      await runAsTenant({ spaceId: target, userId: ctx.userId }, () =>
        saveMapping(ctx, target, kind, result.mapSid ?? sid, result),
      );
    }
    // Semantic memories that went in are counted, not listed; the rest are listed to retry.
    if (kind !== "semanticMemory" || !["created", "skipped"].includes(result.outcome)) {
      await recordItem(ctx.deps.prisma, {
        jobId: ctx.job.id,
        userId: ctx.userId,
        entity: kind,
        sid,
        label: result.label,
        outcome: result.outcome,
        reason: result.reason ?? null,
        targetId: result.targetId ?? null,
      });
    }
    ctx.progress.record(kind, result.outcome);
    await ctx.progress.tick();
  }
}

async function processMessages(ctx: ImportContext, zip: ZipReader, skipFiles: ReadonlySet<string>) {
  ctx.progress.setPhase("messages");
  let batch: Line<"messages">[] = [];
  let batchSpace: string | null = null;
  const flush = async () => {
    if (!batch.length) return;
    const pending = batch;
    batch = [];
    if (!batchSpace) {
      ctx.progress.record("messages", "skipped", pending.length);
      return;
    }
    const spaceId = batchSpace;
    try {
      await runAsTenant({ spaceId, userId: ctx.userId }, () =>
        importMessages(ctx, spaceId, pending),
      );
    } catch (error) {
      if (error instanceof DataTransferCancelled) throw error;
      getLogger().warn("data transfer: message batch failed", {
        "job.id": ctx.job.id,
        error: error instanceof Error ? error.name : "unknown",
      });
      await recordItem(ctx.deps.prisma, {
        jobId: ctx.job.id,
        userId: ctx.userId,
        entity: "messages",
        sid: pending[0]!.threadSid,
        label: "Chat history",
        outcome: "failed",
        reason: "internal",
      });
      ctx.progress.record("messages", "failed", pending.length);
    }
    await ctx.progress.tick();
  };
  const threadSpace = new Map<string, string | null>();
  for await (const thread of lines(zip, "threads", skipFiles)) {
    threadSpace.set(thread.sid, ctx.destinations.get(thread.workspaceSid) ?? null);
  }
  for await (const line of lines(zip, "messages", skipFiles)) {
    const spaceId = threadSpace.get(line.threadSid) ?? null;
    if (
      batch.length >= MESSAGE_BATCH ||
      (batch.length && (spaceId !== batchSpace || batch[0]!.threadSid !== line.threadSid))
    )
      await flush();
    batchSpace = spaceId;
    batch.push(line);
  }
  await flush();
}

/** Runs a confirmed import. Re-running continues: done rows map to themselves and skip. */
export async function runImport(
  deps: DataTransferDeps,
  jobId: string,
  localInstance: string,
): Promise<void> {
  const job = await deps.prisma.dataTransferJob.findUnique({ where: { id: jobId } });
  if (job?.kind !== "import" || job.status !== "running" || !job.archiveKey) return;
  const tenant = { spaceId: job.contextSpaceId, userId: job.userId };
  const archiveSpace = job.contextSpaceId;
  await runAsTenant(tenant, async () => {
    await deps.prisma.dataTransferJob.update({
      where: { id: jobId },
      data: {
        startedAt: job.startedAt ?? new Date(),
        heartbeatAt: new Date(),
        attempts: { increment: 1 },
      },
    });
    const preview = job.preview as unknown as ImportPreviewData;
    const options = DataTransferImportOptionsSchema.parse(job.options);
    const archive = await openArchive(deps, job.archiveKey!, archiveSpace);
    const progress = new JobProgress(deps.prisma, jobId);
    for (const [kind, stats] of Object.entries(preview.entities))
      progress.setTotal(kind as DataTransferEntityKind, stats.total);
    const retryOnly = await retrySet(deps, job);
    const ctx: ImportContext = {
      deps,
      job,
      userId: job.userId,
      options,
      manifest: preview.manifest,
      localInstance,
      progress,
      destinations: new Map(),
      retryOnly,
      selectedBots: options.selectedBotSids ? new Set(options.selectedBotSids) : null,
      memoryTargets: new Map(),
      takenNames: new Map(),
    };
    const skipFiles = new Set(preview.corruptFiles);
    try {
      for (const path of preview.corruptFiles) {
        await recordItem(deps.prisma, {
          jobId,
          userId: job.userId,
          entity: entityForPath(path) ?? "workspaces",
          sid: `file:${createHash("sha256").update(path).digest("hex").slice(0, 32)}`,
          label: path,
          outcome: "failed",
          reason: "checksum_mismatch",
        });
        progress.record(entityForPath(path) ?? "workspaces", "failed");
      }
      const include = { history: true, semanticMemory: true, ...options.include };
      for (const kind of DATA_TRANSFER_ENTITY_KINDS) {
        if (kind === "messages") {
          if (include.history) await processMessages(ctx, archive.zip, skipFiles);
          continue;
        }
        if (kind === "threads" && !include.history) continue;
        if (kind === "semanticMemory" && !include.semanticMemory) continue;
        await processKind(ctx, archive.zip, kind, skipFiles);
        if (kind === "bots") {
          for await (const server of lines(archive.zip, "mcpServers", skipFiles)) {
            const spaceId = ctx.destinations.get(server.workspaceSid);
            if (spaceId)
              await runAsTenant({ spaceId, userId: job.userId }, () =>
                bindMcpServers(ctx, spaceId, server),
              );
          }
        }
      }
      progress.setPhase("done");
      const totals = progress.totals;
      const snapshot = progress.snapshot();
      await deps.prisma.dataTransferJob.update({
        where: { id: jobId },
        data: {
          status: finalStatus(totals),
          progress: { ...snapshot, percent: 100 } as unknown as Prisma.InputJsonValue,
          totals: totals as Prisma.InputJsonValue,
          finishedAt: new Date(),
          heartbeatAt: new Date(),
          // The archive stays for Retry until retention ends.
          expiresAt: new Date(Date.now() + retentionDays(deps.env) * 86_400_000),
          spaceId:
            options.destination.kind === "existingWorkspace"
              ? options.destination.spaceId
              : ([...ctx.destinations.values()].find(Boolean) ?? null),
        },
      });
    } catch (error) {
      if (error instanceof DataTransferCancelled) {
        await deps.prisma.dataTransferJob.update({
          where: { id: jobId },
          data: {
            status: "cancelled",
            finishedAt: new Date(),
            progress: progress.snapshot() as unknown as Prisma.InputJsonValue,
            totals: progress.totals as Prisma.InputJsonValue,
          },
        });
        return;
      }
      throw error;
    } finally {
      await archive.close();
    }
  });
}

function entityForPath(path: string): DataTransferEntityKind | null {
  for (const kind of DATA_TRANSFER_ENTITY_KINDS) {
    if (entityPathMatches(kind, path)) return kind;
  }
  return null;
}

/** A retry child processes what its parent left: failures, waits and the children of skipped rows. */
async function retrySet(deps: DataTransferDeps, job: JobRow): Promise<Set<string> | null> {
  if (!job.parentJobId) return null;
  const only = ((job.options as { retryOnly?: string[] }).retryOnly ?? [
    "failed",
    "needs_setup",
    "over_plan_limit",
  ]) as string[];
  const rows = await deps.prisma.dataTransferItem.findMany({
    where: {
      jobId: job.parentJobId,
      OR: [{ outcome: { in: only } }, { reason: "parent_skipped" }],
      entity: { in: [...ITEM_KINDS] },
    },
    select: { entity: true, sid: true },
  });
  return new Set(rows.map((row) => `${row.entity}:${row.sid}`));
}
