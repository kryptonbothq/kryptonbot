import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import type { WriteStream } from "node:fs";
import { createReadStream, createWriteStream } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import type { SemanticMemoryBrowser, SemanticMemoryTarget } from "@krypton/adapter-kit";
import type {
  DataTransferEntityKind,
  DataTransferInclude,
  DataTransferLine,
  DataTransferManifest,
} from "@krypton/contracts";
import {
  DATA_TRANSFER_FORMAT,
  DATA_TRANSFER_LIMITS,
  DATA_TRANSFER_MINOR_VERSION,
  DATA_TRANSFER_SCHEMA_VERSION,
  RoutineSubscriptionsSchema,
} from "@krypton/contracts";
import {
  dataTransferReadme,
  makeSid,
  ndjsonLine,
  redactArgs,
  redactUrl,
  writeZip,
} from "@krypton/core";
import type { Prisma } from "@krypton/db";
import { runAsTenant } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import { archiveKey } from "./archive-store.js";
import type { DataTransferDeps } from "./deps.js";
import {
  DataTransferCancelled,
  finalStatus,
  instanceId,
  JobProgress,
  recordItem,
  retentionDays,
} from "./service.js";

/** What createExport resolved and checked; the worker re-checks membership before reading. */
export interface ResolvedExportScope {
  kind: "account" | "workspaces" | "bots";
  label: string;
  workspaces: { id: string; name: string; isOwner: boolean }[];
  /** For `bots` scope: only these bots of the single workspace. */
  botIds?: string[];
}

const PAGE = 500;
const MEMORY_PAGE = 100;
const MEMORY_REQUEST_GAP_MS = 250;
const MEMORY_TIMEOUT_MS = 30_000;

type FileStat = { path: string; count: number; bytes: number; sha256: string };

/** NDJSON files in a scratch directory, hashed as they are written. */
class NdjsonFiles {
  private open = new Map<
    string,
    { stream: WriteStream; hash: ReturnType<typeof createHash>; stat: FileStat }
  >();
  readonly done: FileStat[] = [];
  constructor(private readonly dir: string) {}

  async write(path: string, value: unknown): Promise<void> {
    let file = this.open.get(path);
    if (!file) {
      const stream = createWriteStream(join(this.dir, encodeURIComponent(path)), { mode: 0o600 });
      file = { stream, hash: createHash("sha256"), stat: { path, count: 0, bytes: 0, sha256: "" } };
      this.open.set(path, file);
    }
    const bytes = ndjsonLine(value);
    file.hash.update(bytes);
    file.stat.count += 1;
    file.stat.bytes += bytes.length;
    if (!file.stream.write(bytes)) await once(file.stream, "drain");
  }

  async close(path: string): Promise<void> {
    const file = this.open.get(path);
    if (!file) return;
    this.open.delete(path);
    file.stream.end();
    await once(file.stream, "close");
    file.stat.sha256 = file.hash.digest("hex");
    this.done.push(file.stat);
  }

  async closeAll(): Promise<void> {
    for (const path of [...this.open.keys()]) await this.close(path);
  }

  localPath(path: string) {
    return join(this.dir, encodeURIComponent(path));
  }
}

type Counts = Partial<
  Record<DataTransferEntityKind, { count: number; deleted: number; files: Set<string> }>
>;

class Collector {
  readonly counts: Counts = {};
  constructor(
    readonly files: NdjsonFiles,
    readonly progress: JobProgress,
  ) {}

  async emit<K extends DataTransferEntityKind>(
    kind: K,
    path: string,
    line: DataTransferLine<K>,
  ): Promise<void> {
    await this.files.write(path, line);
    const entry = this.counts[kind] ?? { count: 0, deleted: 0, files: new Set<string>() };
    this.counts[kind] = entry;
    entry.count += 1;
    if ("deleted" in line && line.deleted) entry.deleted += 1;
    entry.files.add(path);
    this.progress.record(kind, "created");
    await this.progress.tick();
  }
}

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : undefined);

interface WorkspaceContext {
  deps: DataTransferDeps;
  collector: Collector;
  instance: string;
  userId: string;
  workspace: ResolvedExportScope["workspaces"][number];
  botIds?: string[];
  include: DataTransferInclude;
  since: Date | null;
  jobId: string;
}

/** Rows changed after `since` (all rows on a full export). */
function changed(since: Date | null) {
  return since ? { updatedAt: { gt: since } } : {};
}

async function collectWorkspace(ctx: WorkspaceContext): Promise<string[]> {
  const { deps, collector, instance, userId, workspace, since, include } = ctx;
  const sid = (id: string) => makeSid(instance, id);
  const owner = { spaceId: workspace.id, userId };
  const workspaceSid = sid(workspace.id);
  await collector.emit("workspaces", "workspaces.ndjson", {
    sid: workspaceSid,
    name: workspace.name,
  });
  const botScope = ctx.botIds ? { id: { in: ctx.botIds } } : {};
  const db = deps.prisma;

  if (!ctx.botIds) {
    for (const row of await db.botSection.findMany({ where: { ...owner, ...changed(since) } })) {
      await collector.emit("botSections", "bot-sections.ndjson", {
        sid: sid(row.id),
        workspaceSid,
        name: row.name,
        position: row.position,
        updatedAt: iso(row.updatedAt),
      });
    }
  }

  // Live bots always (children reference them); archived ones only as tombstones on catch-up.
  const botIds: string[] = [];
  for (let cursor: string | undefined; ; ) {
    const rows = await db.bot.findMany({
      where: {
        ...owner,
        ...botScope,
        ...(since
          ? { OR: [{ archivedAt: null }, { archivedAt: { gt: since } }] }
          : { archivedAt: null }),
        ...(cursor ? { id: { gt: cursor, ...(ctx.botIds ? { in: ctx.botIds } : {}) } } : {}),
      },
      orderBy: { id: "asc" },
      take: PAGE,
    });
    for (const bot of rows) {
      if (!bot.archivedAt) botIds.push(bot.id);
      if (since && bot.updatedAt <= since && !bot.archivedAt) continue;
      await collector.emit("bots", "bots.ndjson", {
        sid: sid(bot.id),
        workspaceSid,
        name: bot.name,
        description: bot.description,
        instructions: bot.instructions,
        color: /^#[0-9a-fA-F]{6}$/.test(bot.color) ? bot.color : undefined,
        avatarSet: bot.avatarSet,
        sectionSid: bot.sectionId && !ctx.botIds ? sid(bot.sectionId) : null,
        pinned: bot.pinned,
        notifyOnFinish: bot.notifyOnFinish,
        modelProvider: bot.modelProvider,
        modelId: bot.modelId,
        thinkingLevel: bot.thinkingLevel,
        disabledBuiltinTools: bot.disabledBuiltinTools,
        teamChatRules: bot.teamChatRules,
        archived: false,
        updatedAt: iso(bot.updatedAt),
        ...(bot.archivedAt ? { deleted: true } : {}),
      });
    }
    if (rows.length < PAGE) break;
    cursor = rows.at(-1)!.id;
  }

  const groupIds: string[] = [];
  if (!ctx.botIds) {
    const groups = await db.chatGroup.findMany({
      where: {
        ...owner,
        ...(since
          ? { OR: [{ archivedAt: null }, { archivedAt: { gt: since } }] }
          : { archivedAt: null }),
      },
      include: { members: { select: { botId: true } } },
    });
    for (const group of groups) {
      if (!group.archivedAt) groupIds.push(group.id);
      if (since && group.updatedAt <= since && !group.archivedAt) continue;
      await collector.emit("groups", "groups.ndjson", {
        sid: sid(group.id),
        workspaceSid,
        name: group.name,
        pinned: group.pinned,
        sectionSid: group.sectionId ? sid(group.sectionId) : null,
        memberBotSids: group.members.map((member) => sid(member.botId)),
        updatedAt: iso(group.updatedAt),
        ...(group.archivedAt ? { deleted: true } : {}),
      });
    }
  }

  for (const routine of await db.routine.findMany({
    where: { ...owner, botId: { in: botIds }, ...changed(since) },
  })) {
    // The archive says which kinds of event started it; an import brings both back switched off.
    const subscriptions = RoutineSubscriptionsSchema.safeParse(routine.subscriptions).data ?? [];
    await collector.emit("routines", "routines.ndjson", {
      sid: sid(routine.id),
      workspaceSid,
      botSid: sid(routine.botId),
      name: routine.name,
      prompt: routine.prompt,
      crons: routine.crons,
      timezone: routine.timezone,
      active: routine.active,
      notify: routine.notify,
      webhookEnabled: subscriptions.some(({ kind }) => kind === "webhook"),
      githubEnabled: subscriptions.some(({ kind }) => kind === "git"),
      modelProvider: routine.modelProvider,
      modelId: routine.modelId,
      thinkingLevel: routine.thinkingLevel,
      watch: (routine.watch as Record<string, unknown> | null) ?? null,
      updatedAt: iso(routine.updatedAt),
    });
  }

  if (!ctx.botIds) {
    for (const skill of await db.agentSkill.findMany({
      where: { ...owner, source: "user", ...changed(since) },
    })) {
      await collector.emit("skills", "skills.ndjson", {
        sid: sid(skill.id),
        workspaceSid,
        name: skill.name,
        description: skill.description,
        content: skill.content,
        files: (skill.files as Record<string, string> | null) ?? null,
        updatedAt: iso(skill.updatedAt),
      });
    }
    // Plugin-installed servers come back with their plugin; secrets and OAuth never leave.
    for (const server of await db.mcpServer.findMany({
      where: { ...owner, installId: null, ...changed(since) },
      include: { assignments: { select: { botId: true } } },
    })) {
      await collector.emit("mcpServers", "mcp-servers.ndjson", {
        sid: sid(server.id),
        workspaceSid,
        slug: server.slug,
        name: server.name,
        description: server.description,
        transport: server.transport,
        endpoint: redactUrl(server.endpoint),
        command: server.command,
        args: redactArgs(await mcpArgsOf(deps, server)),
        envNames: Object.keys((server.env as Record<string, unknown>) ?? {}),
        headerNames: Object.keys((server.headers as Record<string, unknown>) ?? {}),
        botSids: server.assignments.map((assignment) => sid(assignment.botId)),
        updatedAt: iso(server.updatedAt),
      });
    }
    for (const connection of await db.connection.findMany({ where: owner })) {
      await collector.emit("connections", "connections.ndjson", {
        sid: sid(connection.id),
        workspaceSid,
        connector: connection.connectorId,
        provider: connection.provider,
        label: connection.displayName,
      });
    }
  }

  for (const document of await db.memoryDocument.findMany({
    where: {
      ...owner,
      ...changed(since),
      ...(ctx.botIds
        ? { botId: { in: botIds } }
        : { OR: [{ botId: null }, { botId: { in: botIds } }] }),
    },
  })) {
    await collector.emit("memoryDocuments", "memory/documents.ndjson", {
      sid: sid(document.id),
      workspaceSid,
      scope: document.scope,
      botSid: document.botId ? sid(document.botId) : null,
      path: document.path,
      content: document.content,
      updatedAt: iso(document.updatedAt),
    });
  }

  if (include.history) await collectHistory(ctx, botIds, groupIds);
  return botIds;
}

async function collectHistory(ctx: WorkspaceContext, botIds: string[], groupIds: string[]) {
  const { deps, collector, instance, userId, workspace, since } = ctx;
  const sid = (id: string) => makeSid(instance, id);
  const workspaceSid = sid(workspace.id);
  const threads = await deps.prisma.thread.findMany({
    where: {
      spaceId: workspace.id,
      userId,
      OR: [{ botId: { in: botIds } }, ...(groupIds.length ? [{ groupId: { in: groupIds } }] : [])],
    },
    select: { id: true, botId: true, groupId: true, createdAt: true },
  });
  for (const thread of threads) {
    const threadSid = sid(thread.id);
    await collector.emit("threads", "threads.ndjson", {
      sid: threadSid,
      workspaceSid,
      botSid: thread.botId ? sid(thread.botId) : null,
      groupSid: thread.groupId ? sid(thread.groupId) : null,
      createdAt: thread.createdAt.toISOString(),
    });
    let part = 0;
    let inPart = 0;
    const fileFor = () =>
      part === 0 ? `messages/${thread.id}.ndjson` : `messages/${thread.id}.${part}.ndjson`;
    try {
      for (let cursor = -1; ; ) {
        const rows = await deps.prisma.message.findMany({
          where: {
            threadId: thread.id,
            seq: { gt: cursor },
            ...(since ? { createdAt: { gt: since } } : {}),
          },
          orderBy: { seq: "asc" },
          take: PAGE,
          select: { id: true, seq: true, role: true, botId: true, blocks: true, createdAt: true },
        });
        for (const message of rows) {
          if (inPart >= DATA_TRANSFER_LIMITS.messagesPerFile) {
            await collector.files.close(fileFor());
            part += 1;
            inPart = 0;
          }
          inPart += 1;
          await collector.emit("messages", fileFor(), {
            sid: sid(message.id),
            threadSid,
            seq: message.seq,
            role: message.role === "user" || message.role === "system" ? message.role : "bot",
            botSid: message.botId ? sid(message.botId) : null,
            blocks: Array.isArray(message.blocks)
              ? (message.blocks as unknown[]).filter(
                  (block): block is Record<string, unknown> =>
                    Boolean(block) && typeof block === "object" && !Array.isArray(block),
                )
              : [],
            createdAt: message.createdAt.toISOString(),
          });
        }
        if (rows.length < PAGE) break;
        cursor = rows.at(-1)!.seq;
      }
    } catch (error) {
      if (error instanceof DataTransferCancelled) throw error;
      // One unreadable thread fails its own item; the rest of the export carries on.
      getLogger().warn("data transfer: thread could not be exported", {
        "thread.id": thread.id,
        error: error instanceof Error ? error.name : "unknown",
      });
      collector.progress.record("messages", "failed");
      await recordItem(deps.prisma, {
        jobId: ctx.jobId,
        userId,
        entity: "messages",
        sid: threadSid,
        label: "Chat history",
        outcome: "failed",
        reason: "unreadable_content",
      });
    }
    await collector.files.close(fileFor());
  }
}

/** Pages a provider politely: 4 requests a second, 30 s per page, three tries. */
async function listMemories(
  browser: SemanticMemoryBrowser,
  target: SemanticMemoryTarget,
  context: { spaceId: string; userId: string },
  onEntry: (entry: { id: string; memory: string; createdAt?: string }) => Promise<boolean>,
): Promise<"done" | "capped" | "failed"> {
  for (let page = 1; ; page += 1) {
    let result: Awaited<ReturnType<SemanticMemoryBrowser["list"]>> | null = null;
    for (let attempt = 0; attempt < 3 && !result?.ok; attempt += 1) {
      if (attempt) await sleep(1_000 * attempt);
      result = await browser
        .list(
          { target, page, limit: MEMORY_PAGE },
          {
            operationId: "data-transfer.export",
            traceId: "data-transfer.export",
            ...context,
            signal: AbortSignal.timeout(MEMORY_TIMEOUT_MS),
          },
        )
        .catch((error: unknown) => ({ ok: false as const, error: String(error) }));
    }
    if (!result?.ok) return "failed";
    for (const entry of result.value.entries) {
      const createdAt = (entry as { createdAt?: string }).createdAt;
      if (!(await onEntry({ id: entry.id, memory: entry.memory, createdAt }))) return "capped";
    }
    if (page >= result.value.totalPages || result.value.entries.length === 0) return "done";
    await sleep(MEMORY_REQUEST_GAP_MS);
  }
}

async function collectSemanticMemory(
  ctx: WorkspaceContext,
  botIds: string[],
  state: {
    exported: number;
    status: DataTransferManifest["semanticMemory"]["status"];
    provider: string | null;
  },
) {
  const { deps, collector, instance, userId, workspace } = ctx;
  const configured = await deps.memoryProviders.resolve(workspace.id).catch(() => null);
  if (!configured) return;
  state.provider = configured.provider.describe().id;
  const browser = configured.provider.browse;
  if (!browser) {
    if (state.status === "not_configured") state.status = "unavailable";
    return;
  }
  if (state.status === "not_configured") state.status = "exported";
  const workspaceSid = makeSid(instance, workspace.id);
  const targets: {
    target: SemanticMemoryTarget;
    line: DataTransferLine<"semanticMemory">["target"];
  }[] = [
    ...(workspace.isOwner && !ctx.botIds
      ? [{ target: { kind: "shared" } as const, line: { kind: "shared" } as const }]
      : []),
    ...botIds.map((botId) => ({
      target: { kind: "bot", botId } as const,
      line: { kind: "bot", botSid: makeSid(instance, botId) } as const,
    })),
  ];
  for (const { target, line } of targets) {
    const outcome = await listMemories(
      browser,
      target,
      { spaceId: workspace.id, userId },
      async (entry) => {
        if (state.exported >= DATA_TRANSFER_LIMITS.semanticMemoryCap) return false;
        const content = entry.memory.slice(0, 16_000);
        if (!content.trim()) return true;
        const contentHash = createHash("sha256").update(content).digest("hex");
        state.exported += 1;
        await collector.emit("semanticMemory", "memory/semantic.ndjson", {
          sid: /^[\w.:-]{1,150}$/.test(entry.id) ? `mem:${entry.id}` : `hash:${contentHash}`,
          workspaceSid,
          target: line,
          content,
          contentHash,
          ...(entry.createdAt && !Number.isNaN(Date.parse(entry.createdAt))
            ? { createdAt: new Date(entry.createdAt).toISOString() }
            : {}),
        });
        return true;
      },
    );
    if (outcome === "capped") state.status = "partial";
    if (outcome === "failed" && state.status !== "partial")
      state.status = state.exported ? "partial" : "unavailable";
  }
}

async function* fileChunks(path: string): AsyncGenerator<Uint8Array> {
  for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 }))
    yield chunk as Uint8Array;
}

/** Runs one export job end to end. Idempotent: a finished job is left alone. */
/** Krypton fork hook: stdio arguments live in the server's encrypted secret; older rows hold them in the column. */
export async function mcpArgsOf(
  deps: DataTransferDeps,
  server: { id: string; secretId: string | null; args: unknown },
): Promise<string[]> {
  const legacy = Array.isArray(server.args) ? (server.args as unknown[]).map(String) : [];
  if (!server.secretId || !deps.secrets) return legacy;
  try {
    const secret = await deps.prisma.secret.findUnique({ where: { id: server.secretId } });
    if (!secret) return legacy;
    const material = JSON.parse(
      await deps.secrets.load(secret.ciphertext, { recordId: secret.id }),
    ) as { args?: unknown };
    return Array.isArray(material.args) ? material.args.map(String) : legacy;
  } catch {
    // The error text may quote decrypted content, so only the server id is logged.
    getLogger().warn("data transfer: mcp arguments unreadable", { mcpServerId: server.id });
    return legacy;
  }
}

export async function runExport(deps: DataTransferDeps, jobId: string): Promise<void> {
  const job = await deps.prisma.dataTransferJob.findUnique({ where: { id: jobId } });
  if (job?.kind !== "export") return;
  if (!["queued", "running"].includes(job.status)) return;
  const tenant = { spaceId: job.contextSpaceId, userId: job.userId };
  await runAsTenant(tenant, async () => {
    if (job.cancelRequested) {
      await deps.prisma.dataTransferJob.update({
        where: { id: jobId },
        data: { status: "cancelled", finishedAt: new Date() },
      });
      return;
    }
    await deps.prisma.dataTransferJob.update({
      where: { id: jobId },
      data: {
        status: "running",
        startedAt: job.startedAt ?? new Date(),
        heartbeatAt: new Date(),
        attempts: { increment: 1 },
      },
    });
    const scratch = await deps.store.scratch();
    const progress = new JobProgress(deps.prisma, jobId);
    try {
      await buildAndStore(deps, job, scratch.dir, progress);
    } catch (error) {
      if (error instanceof DataTransferCancelled) {
        await deps.prisma.dataTransferJob.update({
          where: { id: jobId },
          data: {
            status: "cancelled",
            finishedAt: new Date(),
            progress: progress.snapshot() as unknown as Prisma.InputJsonValue,
          },
        });
        return;
      }
      throw error;
    } finally {
      await scratch.close().catch(() => undefined);
    }
  });
}

async function buildAndStore(
  deps: DataTransferDeps,
  job: {
    id: string;
    userId: string;
    contextSpaceId: string;
    scope: Prisma.JsonValue;
    options: Prisma.JsonValue;
    incremental: Prisma.JsonValue;
    parentJobId: string | null;
  },
  dir: string,
  progress: JobProgress,
) {
  const scope = job.scope as unknown as ResolvedExportScope;
  const include = ((job.options as { include?: DataTransferInclude })?.include ?? {
    history: true,
    semanticMemory: true,
  }) as DataTransferInclude;
  const incremental = job.incremental as { since: string; baseJobId: string | null } | null;
  const since = incremental ? new Date(incremental.since) : null;
  const instance = await instanceId(deps.prisma);
  const files = new NdjsonFiles(dir);
  const collector = new Collector(files, progress);
  const semantic = {
    exported: 0,
    status: "not_configured" as DataTransferManifest["semanticMemory"]["status"],
    provider: null as string | null,
  };
  progress.setPhase("collecting");
  await progress.tick(true);
  for (const workspace of scope.workspaces) {
    // Membership can end between the request and the run; such a workspace is left out.
    const member = await deps.prisma.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId: workspace.id, userId: job.userId } },
      select: { id: true },
    });
    if (!member) continue;
    await runAsTenant({ spaceId: workspace.id, userId: job.userId }, async () => {
      const ctx: WorkspaceContext = {
        deps,
        collector,
        instance,
        userId: job.userId,
        workspace,
        botIds: scope.kind === "bots" ? scope.botIds : undefined,
        include,
        since,
        jobId: job.id,
      };
      const botIds = await collectWorkspace(ctx);
      if (include.semanticMemory) {
        progress.setPhase("memory");
        await collectSemanticMemory(ctx, botIds, semantic);
      }
    });
  }
  await files.closeAll();
  progress.setPhase("packing");
  await progress.tick(true);

  const createdAt = new Date().toISOString();
  const entityCounts = Object.fromEntries(
    Object.entries(collector.counts).map(([kind, entry]) => [kind, entry!.count]),
  ) as Partial<Record<DataTransferEntityKind, number>>;
  const manifest: DataTransferManifest = {
    format: DATA_TRANSFER_FORMAT,
    schemaVersion: DATA_TRANSFER_SCHEMA_VERSION,
    minorVersion: DATA_TRANSFER_MINOR_VERSION,
    exportId: job.id,
    sourceInstanceId: instance,
    sourceEdition: deps.edition,
    appVersion: deps.appVersion.slice(0, 64),
    createdAt,
    scope: { kind: scope.kind },
    incremental: incremental
      ? { baseExportId: incremental.baseJobId, since: incremental.since }
      : null,
    include,
    entities: Object.fromEntries(
      Object.entries(collector.counts).map(([kind, entry]) => [
        kind,
        { count: entry!.count, deleted: entry!.deleted, files: [...entry!.files].slice(0, 10_000) },
      ]),
    ),
    semanticMemory: {
      provider: semantic.provider,
      status: include.semanticMemory ? semantic.status : "not_configured",
      ...(semantic.status === "partial"
        ? { note: `Exported the first ${semantic.exported.toLocaleString("en-US")} memories.` }
        : semantic.status === "unavailable"
          ? {
              note: "This memory service doesn't allow export; your memories stay in that account.",
            }
          : {}),
    },
    totals: { items: Object.values(entityCounts).reduce((sum, value) => sum + (value ?? 0), 0) },
  };
  const encoder = new TextEncoder();
  const readme = dataTransferReadme({
    createdAt,
    edition: deps.edition,
    incremental: Boolean(incremental),
    counts: entityCounts,
  });
  const checksums = files.done.map((file) => `${file.sha256}  ${file.path}`).join("\n");
  const manifestBytes = encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`);
  const readmeBytes = encoder.encode(readme);
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const checksumBytes = encoder.encode(
    `${[`${sha(readmeBytes)}  README.txt`, checksums].filter(Boolean).join("\n")}\n`,
  );

  const key = archiveKey("exports", job.userId, job.id);
  const out = new PassThrough({ highWaterMark: 1024 * 1024 });
  const archiveHash = createHash("sha256");
  let archiveBytes = 0;
  const entries = (async function* () {
    yield { name: "manifest.json", data: [manifestBytes] };
    yield { name: "checksums.sha256", data: [checksumBytes] };
    yield { name: "README.txt", data: [readmeBytes] };
    for (const file of files.done) {
      yield { name: file.path, data: fileChunks(files.localPath(file.path)) };
      await progress.tick();
    }
  })();
  const writing = writeZip(entries, async (chunk) => {
    archiveHash.update(chunk);
    archiveBytes += chunk.length;
    if (!out.write(chunk)) await once(out, "drain");
  }).then(
    () => out.end(),
    (error: unknown) => {
      out.destroy(error instanceof Error ? error : new Error(String(error)));
      throw error;
    },
  );
  try {
    await Promise.all([
      deps.store.write(key, job.contextSpaceId, out).catch((error: unknown) => {
        out.destroy(error instanceof Error ? error : new Error(String(error)));
        throw error;
      }),
      writing,
    ]);
  } catch (error) {
    await deps.store.delete([key]).catch(() => undefined);
    throw error;
  }

  const failures = await deps.prisma.dataTransferItem.count({
    where: { jobId: job.id, outcome: "failed" },
  });
  const totals = { created: manifest.totals.items, ...(failures ? { failed: failures } : {}) };
  const semanticIssue =
    include.semanticMemory && (semantic.status === "partial" || semantic.status === "unavailable");
  progress.setPhase("done");
  const snapshot = progress.snapshot();
  await deps.prisma.dataTransferJob.update({
    where: { id: job.id },
    data: {
      status: failures || semanticIssue ? "completed_with_issues" : finalStatus(totals),
      archiveKey: key,
      archiveBytes: BigInt(archiveBytes),
      archiveSha256: archiveHash.digest("hex"),
      manifest: manifest as unknown as Prisma.InputJsonValue,
      progress: { ...snapshot, percent: 100 } as unknown as Prisma.InputJsonValue,
      totals: totals as Prisma.InputJsonValue,
      fileName: exportFileName(scope.kind, createdAt, Boolean(incremental)),
      finishedAt: new Date(),
      heartbeatAt: new Date(),
      expiresAt: new Date(Date.now() + retentionDays(deps.env) * 86_400_000),
    },
  });
}

export function exportFileName(scope: string, createdAt: string, incremental: boolean): string {
  const stamp = createdAt.slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  return `krypton-export-${scope}-${stamp}${incremental ? "-incr" : ""}.zip`;
}

/** A fresh id for a job, exposed for tests. */
export const newJobId = () => randomUUID();
