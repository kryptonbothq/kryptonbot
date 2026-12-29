import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobPublisher } from "@krypton/adapter-kit";
import type { DataTransferDeps } from "@krypton/adapters";
import {
  archiveKey,
  createDataTransferReconciler,
  createDataTransferRunner,
  DataTransferArchiveStore,
  instanceId,
  LocalObjectStorage,
} from "@krypton/adapters";
import type { PrismaClient } from "@krypton/db";
import {
  asSystem,
  createDb,
  createGroupRepos,
  createRepos,
  createSpaceForMember,
  runAsSystem,
  runAsTenant,
} from "@krypton/db";
import { MarkdownMemoryStore } from "@krypton/memory";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Export, then import into a new workspace, against a real database with row security on.
const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("data transfer round trip (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const userId = `dt-user-${suffix}`;
  const otherUserId = `dt-other-${suffix}`;
  const organizationId = `dt-org-${suffix}`;
  const otherOrganizationId = `dt-other-org-${suffix}`;
  const spaceId = `dt-space-${suffix}`;
  const otherSpaceId = `dt-other-space-${suffix}`;
  let prisma: PrismaClient;
  let system: PrismaClient;
  let close: () => Promise<void>;
  let deps: DataTransferDeps;
  let runner: ReturnType<typeof createDataTransferRunner>;
  let chiefId: string;
  let scoutId: string;
  let exportJobId: string;
  let firstImportId: string;
  let instance: string;
  const enqueued: string[] = [];

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    system = asSystem(prisma);
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    const dataDir = await mkdtemp(join(tmpdir(), "krypton-dt-test-"));
    deps = {
      prisma,
      store: new DataTransferArchiveStore(
        new LocalObjectStorage(dataDir),
        prisma,
        join(dataDir, ".tmp"),
      ),
      jobs: {
        async enqueue(job: { name: string }) {
          enqueued.push(job.name);
        },
      } as unknown as JobPublisher,
      memory: new MarkdownMemoryStore(prisma),
      memoryProviders: { resolve: async () => null },
      repos: createRepos(prisma),
      groupRepos: createGroupRepos(prisma),
      edition: "free",
      appVersion: "test",
    };
    runner = createDataTransferRunner(deps);
    instance = await runAsSystem("test reads the installation id", () => instanceId(prisma));

    const now = new Date();
    await system.user.createMany({
      data: [userId, otherUserId].map((id) => ({
        id,
        name: id,
        email: `${id}@krypton.test`,
        emailVerified: false,
      })),
    });
    await system.organization.createMany({
      data: [organizationId, otherOrganizationId].map((id) => ({
        id,
        name: id,
        slug: id,
        createdAt: now,
      })),
    });
    await system.space.createMany({
      data: [
        { id: spaceId, organizationId, name: "Home", isDefault: true },
        { id: otherSpaceId, organizationId: otherOrganizationId, name: "Theirs", isDefault: true },
      ],
    });
    await system.member.createMany({
      data: [
        { org: organizationId, user: userId },
        { org: otherOrganizationId, user: otherUserId },
      ].map(({ org, user }) => ({
        id: `${org}-${user}`,
        organizationId: org,
        userId: user,
        role: "owner",
        createdAt: now,
      })),
    });
    // A trigger adds the default-space membership for each organization member.
    chiefId = (
      await system.bot.create({
        data: { spaceId, userId, name: "Chief", color: "blue", instructions: "Be brief." },
      })
    ).id;
    scoutId = (
      await system.bot.create({ data: { spaceId, userId, name: "Scout", color: "green" } })
    ).id;
    const thread = await system.thread.create({
      data: { spaceId, userId, botId: chiefId, nextMessageSeq: 3 },
    });
    await system.message.createMany({
      data: [
        { role: "user", text: "Hello Chief" },
        { role: "assistant", text: "Hi. What do you need?" },
        { role: "user", text: "Nothing yet" },
      ].map((message, seq) => ({
        threadId: thread.id,
        seq,
        role: message.role,
        botId: message.role === "assistant" ? chiefId : null,
        blocks: [{ type: "text", text: message.text }],
      })),
    });
    await system.memoryDocument.create({
      data: { spaceId, userId, scope: "user", path: "notes.md", content: "from the source" },
    });
    await system.routine.create({
      data: {
        spaceId,
        userId,
        botId: chiefId,
        threadId: thread.id,
        name: "Morning",
        prompt: "Summarize my day.",
        crons: ["0 9 * * *"],
        active: true,
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    const spaces = await system.spaceMember.findMany({
      where: { userId: { in: [userId, otherUserId] } },
      select: { spaceId: true },
    });
    await system.dataTransferJob.deleteMany({ where: { userId: { in: [userId, otherUserId] } } });
    await system.space.deleteMany({ where: { id: { in: spaces.map((row) => row.spaceId) } } });
    await system.organization.deleteMany({
      where: { id: { in: [organizationId, otherOrganizationId] } },
    });
    await system.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
    await close();
  });

  const job = (id: string) => system.dataTransferJob.findUniqueOrThrow({ where: { id } });

  async function importJob(
    options: Record<string, unknown>,
    as: { userId: string; spaceId: string } = { userId, spaceId },
  ) {
    const exported = await job(exportJobId);
    const row = await system.dataTransferJob.create({
      data: {
        kind: "import",
        status: "queued",
        userId: as.userId,
        contextSpaceId: as.spaceId,
        idempotencyKey: randomUUID(),
        archiveKey: exported.archiveKey,
        fileName: exported.fileName,
      },
    });
    await runner.validate(row.id);
    const validated = await job(row.id);
    expect(validated.status).toBe("awaiting_confirm");
    await system.dataTransferJob.update({
      where: { id: row.id },
      data: { status: "running", options: options as never },
    });
    await runner.import(row.id);
    return row.id;
  }

  async function exportAccount() {
    const row = await system.dataTransferJob.create({
      data: {
        kind: "export",
        status: "queued",
        userId,
        contextSpaceId: spaceId,
        idempotencyKey: randomUUID(),
        scope: {
          kind: "account",
          label: "Everything",
          workspaces: [{ id: spaceId, name: "Home", isOwner: true }],
        },
        options: { include: { history: true, memory: true, semanticMemory: true } },
      },
    });
    exportJobId = row.id;
    await runner.export(row.id);
    return job(row.id);
  }

  it("exports the account into a sealed-or-plain zip with a manifest", async () => {
    const done = await exportAccount();
    const row = done;
    expect(done.status).toMatch(/^completed/);
    expect(done.archiveKey).toBe(archiveKey("exports", userId, row.id));
    expect(Number(done.archiveBytes)).toBeGreaterThan(100);
    expect(done.archiveSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(done.expiresAt!.getTime()).toBeGreaterThan(Date.now());
    const manifest = done.manifest as { entities: Record<string, { count: number }> };
    expect(manifest.entities.bots?.count).toBe(2);
    expect(manifest.entities.messages?.count).toBe(3);
  });

  it("imports into a new workspace and parks bots the plan does not fit", async () => {
    firstImportId = await importJob({
      destination: { kind: "newWorkspace", name: "Imported" },
      selectedBotSids: [`${instance}:${chiefId}`],
    });
    const done = await job(firstImportId);
    expect(done.status).toBe("completed_with_issues");
    const scout = await system.dataTransferItem.findFirstOrThrow({
      where: { jobId: firstImportId, entity: "bots", label: "Scout" },
    });
    expect(scout.outcome).toBe("over_plan_limit");
    const space = await system.space.findFirstOrThrow({
      where: { name: "Imported", memberships: { some: { userId } } },
    });
    const bots = await system.bot.findMany({ where: { spaceId: space.id } });
    expect(bots.map((bot) => bot.name)).toEqual(["Chief"]);
    expect(bots[0]!.instructions).toBe("Be brief.");
    const thread = await system.thread.findFirstOrThrow({ where: { botId: bots[0]!.id } });
    const messages = await prisma.$transaction(() =>
      runAsTenant({ spaceId: space.id, userId }, () =>
        prisma.message.findMany({ where: { threadId: thread.id }, orderBy: { seq: "asc" } }),
      ),
    );
    expect(messages.map((message) => (message.blocks as { text: string }[])[0]!.text)).toEqual([
      "Hello Chief",
      "Hi. What do you need?",
      "Nothing yet",
    ]);
  });

  it("re-importing the same file reuses the workspace and never duplicates rows", async () => {
    const secondId = await importJob({ destination: { kind: "newWorkspace", name: "Imported" } });
    const done = await job(secondId);
    expect(done.status).toBe("completed");
    const spaces = await system.space.findMany({
      where: { name: "Imported", memberships: { some: { userId } } },
    });
    expect(spaces).toHaveLength(1);
    const bots = await system.bot.findMany({
      where: { spaceId: spaces[0]!.id },
      orderBy: { name: "asc" },
    });
    expect(bots.map((bot) => bot.name)).toEqual(["Chief", "Scout"]);
    const chief = bots.find((bot) => bot.name === "Chief")!;
    const thread = await system.thread.findFirstOrThrow({ where: { botId: chief.id } });
    expect(await system.message.count({ where: { threadId: thread.id } })).toBe(3);
    // The original space is untouched.
    expect(await system.bot.count({ where: { spaceId } })).toBe(2);
    expect(await system.bot.count({ where: { id: { in: [chiefId, scoutId] } } })).toBe(2);
  });

  it("keeps jobs private to their owner under row security", async () => {
    const seen = await prisma.$transaction(() =>
      runAsTenant({ spaceId: otherSpaceId, userId: otherUserId }, () =>
        prisma.dataTransferJob.findMany({ where: { id: { in: [exportJobId, firstImportId] } } }),
      ),
    );
    expect(seen).toEqual([]);
    const items = await prisma.$transaction(() =>
      runAsTenant({ spaceId: otherSpaceId, userId: otherUserId }, () =>
        prisma.dataTransferItem.count({ where: { jobId: firstImportId } }),
      ),
    );
    expect(items).toBe(0);
    const mine = await runAsTenant({ spaceId, userId }, () =>
      prisma.dataTransferJob.count({ where: { id: exportJobId } }),
    );
    expect(mine).toBe(1);
  });

  it("refuses a file that is not an export and deletes the upload", async () => {
    const jobId = randomUUID();
    const key = archiveKey("imports", userId, jobId);
    async function* junk() {
      yield new TextEncoder().encode("this is not a zip at all");
    }
    await deps.store.write(key, spaceId, junk());
    const row = await system.dataTransferJob.create({
      data: {
        id: jobId,
        kind: "import",
        status: "queued",
        userId,
        contextSpaceId: spaceId,
        idempotencyKey: randomUUID(),
        archiveKey: key,
      },
    });
    await runner.validate(row.id);
    const done = await job(row.id);
    expect(done.status).toBe("failed");
    expect(done.attempts).toBe(1);
    expect((done.error as { code: string }).code).toBe("invalid_archive");
    const left: string[] = [];
    for await (const entry of deps.store.list("data-transfer/imports/")) left.push(entry.key);
    expect(left).not.toContain(key);
  });

  it("an incremental import never overwrites the person's own edited note", async () => {
    const target = await runAsSystem("test makes a workspace", () =>
      createSpaceForMember(prisma, { currentSpaceId: spaceId, userId, name: "Edited" }),
    );
    await system.memoryDocument.create({
      data: {
        spaceId: target.id,
        userId,
        scope: "user",
        path: "notes.md",
        content: "mine",
        revision: 2,
      },
    });
    const into = { destination: { kind: "existingWorkspace", spaceId: target.id } };
    await importJob(into);
    // The source note changes, a newer export goes in on top with "update".
    const source = await system.memoryDocument.findFirstOrThrow({
      where: { spaceId, userId, path: "notes.md" },
      select: { id: true },
    });
    await system.memoryDocument.update({
      where: { id: source.id },
      data: { content: "from the source v2" },
    });
    await exportAccount();
    await importJob({ ...into, policies: { memoryDocuments: "update" } });
    const docs = await system.memoryDocument.findMany({
      where: { spaceId: target.id, userId, scope: "user" },
      orderBy: { path: "asc" },
    });
    const byPath = Object.fromEntries(docs.map((doc) => [doc.path, doc.content]));
    expect(byPath["notes.md"]).toBe("mine");
    expect(byPath["imported/notes.md"]).toBe("from the source v2");
  });

  it("an admin importing a member's archive into the shared workspace never touches their rows", async () => {
    await system.member.create({
      data: {
        id: `${organizationId}-${otherUserId}`,
        organizationId,
        userId: otherUserId,
        role: "member",
        createdAt: new Date(),
      },
    });
    await system.spaceMember.upsert({
      where: { spaceId_userId: { spaceId, userId: otherUserId } },
      create: {
        id: randomUUID(),
        spaceId,
        organizationId,
        userId: otherUserId,
        role: "admin",
        createdAt: new Date(),
      },
      update: { role: "admin" },
    });
    // The archive's ids are the victim's own ("maps to itself" on this instance).
    const jobId = await importJob(
      {
        destination: { kind: "existingWorkspace", spaceId },
        policies: {
          threads: "update",
          memoryDocuments: "update",
          bots: "update",
          routines: "update",
          skills: "update",
        },
      },
      { userId: otherUserId, spaceId },
    );
    expect((await job(jobId)).status).toMatch(/^completed/);
    const victimThread = await system.thread.findFirstOrThrow({ where: { botId: chiefId } });
    expect(await system.message.count({ where: { threadId: victimThread.id } })).toBe(3);
    const note = await system.memoryDocument.findFirstOrThrow({
      where: { spaceId, userId, path: "notes.md" },
    });
    expect(note.revision).toBe(1);
    expect(await system.bot.count({ where: { spaceId, userId } })).toBe(2);
    // The victim's routine keeps running as they set it; an update would have turned it off.
    const routine = await system.routine.findFirstOrThrow({ where: { spaceId, userId } });
    expect(routine.active).toBe(true);
    expect(await system.routine.count({ where: { spaceId, userId: otherUserId } })).toBe(1);
    // The admin got their own copies instead.
    expect(await system.bot.count({ where: { spaceId, userId: otherUserId } })).toBe(2);
    const theirs = await system.memoryDocument.findFirst({
      where: { spaceId, userId: otherUserId, path: "imported/notes.md" },
    });
    expect(theirs?.content).toBe("from the source v2");
  });

  it("refuses to write into a workspace the importer no longer administers", async () => {
    await system.spaceMember.update({
      where: { spaceId_userId: { spaceId, userId: otherUserId } },
      data: { role: "member" },
    });
    const before = await system.bot.count({ where: { spaceId, userId: otherUserId } });
    const jobId = await importJob(
      { destination: { kind: "existingWorkspace", spaceId } },
      { userId: otherUserId, spaceId },
    );
    const refused = await system.dataTransferItem.findFirstOrThrow({
      where: { jobId, entity: "workspaces" },
    });
    expect(refused.reason).toBe("no_access");
    expect(await system.bot.count({ where: { spaceId, userId: otherUserId } })).toBe(before);
  });

  it("the expiry sweep keeps a file a running retry still reads", async () => {
    const key = archiveKey("imports", userId, randomUUID());
    async function* bytes() {
      yield new TextEncoder().encode("shared archive");
    }
    await deps.store.write(key, spaceId, bytes());
    const past = new Date(Date.now() - 60_000);
    const parent = await system.dataTransferJob.create({
      data: {
        kind: "import",
        status: "completed_with_issues",
        userId,
        contextSpaceId: spaceId,
        idempotencyKey: randomUUID(),
        archiveKey: key,
        expiresAt: past,
      },
    });
    const child = await system.dataTransferJob.create({
      data: {
        kind: "import",
        status: "running",
        userId,
        contextSpaceId: spaceId,
        idempotencyKey: randomUUID(),
        archiveKey: key,
        expiresAt: past,
        heartbeatAt: new Date(),
        parentJobId: parent.id,
      },
    });
    await createDataTransferReconciler(deps)();
    expect((await job(parent.id)).archiveKey).toBeNull();
    expect((await job(child.id)).archiveKey).toBe(key);
    const left: string[] = [];
    for await (const entry of deps.store.list("data-transfer/imports/")) left.push(entry.key);
    expect(left).toContain(key);
  });
});
