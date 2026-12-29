// Modified for the Krypton fork, December 2026: a busy bot reads its waiting updates in one turn.
import { randomBytes, randomUUID } from "node:crypto";
import type { MessageBlock } from "@krypton/contracts";
import { BOT_MESSAGE_MAX_HOPS } from "@krypton/core";
import type { PrismaClient } from "@krypton/db";
import {
  asSystem,
  createDb,
  createPendingSteeringRun,
  finalizeRun,
  LocalKeyProvider,
  provisionMessagingIdentity,
  runAsSystem,
} from "@krypton/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { currentBotMessageHop, loadJoinedPeerUpdates } from "../../messaging/bot-messages.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { CHAT_WAIT_MS, holdRunForChat, startNextRunWaitingOnChat } from "./chat-wait.js";
import { joinWaitingPeerUpdates, PEER_UPDATE_BATCH_MAX } from "./peer-update-batch.js";
import { claimRun } from "./run-lifecycle.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

type Received = Extract<MessageBlock, { kind: "bot_message_received" }>;

describePostgres("a busy bot's waiting updates (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let identity: { userId: string; spaceId: string; botId: string; threadId: string };
  let deps: ExecutorDeps;
  let sent = 0;
  const address = `peer-updates-${randomUUID()}@krypton.test`;

  beforeAll(async () => {
    // With content encryption on, as in production: a prompt write must name its task.
    db = createDb(url!, {
      keyProvider: new LocalKeyProvider([{ id: "peer-test", key: randomBytes(32) }]),
      encryptContent: true,
    });
    system = asSystem(db.prisma);
    const { userId, spaceId, botId, threadId } = await runAsSystem("peer update fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
    identity = { userId, spaceId, botId, threadId };
  });
  beforeEach(async () => {
    await system.run.deleteMany({ where: { threadId: identity.threadId } });
    await system.message.deleteMany({ where: { threadId: identity.threadId } });
    deps = {
      prisma: system,
      jobs: { enqueue: async () => undefined },
      events: { notify: async () => undefined },
    } as unknown as ExecutorDeps;
  });
  afterAll(async () => {
    if (identity) {
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: identity.spaceId } });
      await system.user.deleteMany({ where: { id: identity.userId } });
    }
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  /** A run queued `ageMs` ago, woken by a message from `from` when one is given. */
  async function queue(
    from: string | null,
    options: Partial<Received> & {
      ageMs?: number;
      prompt?: string;
      extra?: MessageBlock[];
      trigger?: string;
      running?: boolean;
    } = {},
  ) {
    const {
      ageMs = 1_000,
      prompt,
      extra = [],
      trigger = "bot_message",
      running,
      ...block
    } = options;
    sent += 1;
    const message = from
      ? await system.message.create({
          data: {
            threadId: identity.threadId,
            role: "user",
            seq: 10_000 + sent,
            blocks: [
              {
                kind: "bot_message_received",
                fromBotId: from,
                fromBotName: from,
                text: `news from ${from}`,
                intent: "fyi",
                hop: 1,
                ...block,
              },
              ...extra,
            ],
          },
        })
      : null;
    const at = new Date(Date.now() - ageMs);
    return system.run.create({
      data: {
        ...identity,
        prompt: prompt ?? `prompt of ${from}`,
        trigger,
        status: running ? "running" : "queued",
        startedAt: running ? at : null,
        createdAt: at,
        sourceMessageId: message?.id,
        leaseOwner: running ? "worker" : null,
        leaseFence: running ? 1 : 0,
      },
    });
  }

  async function takeTurn(run: Awaited<ReturnType<typeof queue>>) {
    const claimed = await claimRun(deps, run, "worker-2");
    if (!claimed) throw new Error("The update did not start");
    const joined = await joinWaitingPeerUpdates(deps, run, {
      workerId: "worker-2",
      fence: claimed.fence,
    });
    const { prompt } = await system.run.findUniqueOrThrow({
      where: { id: run.id },
      select: { prompt: true },
    });
    return { joined, prompt };
  }
  const statusOf = async (run: { id: string }) =>
    (
      await system.run.findUniqueOrThrow({
        where: { id: run.id },
        select: { status: true },
      })
    ).status;

  it("reads every waiting update in one turn, oldest first", async () => {
    const first = await queue("ada", { ageMs: 3_000 });
    const second = await queue("bo", { ageMs: 2_000, intent: "status" });
    const third = await queue("cy", { ageMs: 1_000, intent: "result" });

    const { joined, prompt } = await takeTurn(first);

    expect(joined).toBe(2);
    expect(prompt.startsWith("prompt of ada")).toBe(true);
    expect(prompt.indexOf("prompt of bo")).toBeGreaterThan(0);
    expect(prompt.indexOf("prompt of cy")).toBeGreaterThan(prompt.indexOf("prompt of bo"));
    expect([await statusOf(second), await statusOf(third)]).toEqual(["completed", "completed"]);
    expect(await claimRun(deps, second, "worker-3")).toBeUndefined();
    expect((await loadJoinedPeerUpdates(system, first)).map((update) => update.fromBotId)).toEqual([
      "bo",
      "cy",
    ]);
    // Nothing is left for the reconciler to return.
    expect(
      await system.run.count({
        where: { threadId: identity.threadId, status: "completed", botOutcomeReturnedAt: null },
      }),
    ).toBe(0);
  });

  it("fails the joined updates with the turn that failed to deal with them", async () => {
    const first = await queue("ada", { ageMs: 2_000 });
    const second = await queue("bo");
    const claimed = await claimRun(deps, first, "worker-2");
    const fence = claimed!.fence;
    expect(await joinWaitingPeerUpdates(deps, first, { workerId: "worker-2", fence })).toBe(1);
    await system.run.update({
      where: { id: first.id },
      data: { status: "running", startedAt: new Date() },
    });
    const attempt = await system.attempt.create({
      data: { runId: first.id, fence, status: "running" },
    });

    const finished = await finalizeRun(system, {
      spaceId: identity.spaceId,
      threadId: identity.threadId,
      botId: identity.botId,
      runId: first.id,
      taskId: first.taskId,
      attemptId: attempt.id,
      leaseOwner: "worker-2",
      leaseFence: fence,
      outcome: "failed",
      error: "The model is unavailable",
    });

    expect(finished).not.toBe(false);
    expect(await system.run.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({
      status: "failed",
      error: "The model is unavailable",
    });
  });

  it.each([
    ["a request", { intent: "request" as const }],
    ["a question", { intent: "question" as const }],
    ["a message without an intent", { intent: undefined }],
    ["an update at the end of its chain", { hop: BOT_MESSAGE_MAX_HOPS }],
    ["an update with shared files", { hasSharedFiles: true as const }],
    ["an update with an attachment", { extra: [{ kind: "text", text: "file" }] as MessageBlock[] }],
  ])(
    "leaves %s, and what its sender sent after it, for a turn of its own",
    async (_name, options) => {
      const first = await queue("ada", { ageMs: 4_000 });
      const joinedOne = await queue("bo", { ageMs: 3_000 });
      const separate = await queue("cy", { ageMs: 2_000, ...options });
      const after = await queue("cy", { ageMs: 1_000, prompt: "prompt of cy, later" });
      const other = await queue("di", { ageMs: 500, hop: 5 });

      const { joined, prompt } = await takeTurn(first);

      expect(joined).toBe(2);
      expect(prompt).not.toContain("prompt of cy");
      expect(prompt).toContain("prompt of di");
      expect([await statusOf(joinedOne), await statusOf(other)]).toEqual([
        "completed",
        "completed",
      ]);
      expect([await statusOf(separate), await statusOf(after)]).toEqual(["queued", "queued"]);
      // What the turn sends on continues the deepest chain in it.
      expect(await currentBotMessageHop(system, first)).toBe(5);
    },
  );

  it("keeps an answer the user must see apart from a quiet update", async () => {
    const request = await system.message.create({
      data: {
        threadId: identity.threadId,
        role: "bot",
        seq: 9_000,
        blocks: [
          {
            kind: "bot_message_sent",
            toBotId: "bo",
            toBotName: "bo",
            text: "do it",
            intent: "request",
          },
        ],
      },
    });
    const quiet = await queue("ada", { ageMs: 2_000 });
    const answer = await queue("bo", { ageMs: 1_000, intent: "result" });
    await system.message.update({
      where: { id: answer.sourceMessageId! },
      data: { replyToMessageId: request.id },
    });

    expect((await takeTurn(quiet)).joined).toBe(0);
    expect(await statusOf(answer)).toBe("queued");
  });

  it("gives a request a turn of its own, with nothing added", async () => {
    const request = await queue("ada", { ageMs: 2_000, intent: "request" });
    const update = await queue("bo");

    expect(await takeTurn(request)).toEqual({ joined: 0, prompt: "prompt of ada" });
    expect(await statusOf(update)).toBe("queued");
  });

  it("never reads a sender's update ahead of the request it sent before", async () => {
    await queue(null, { trigger: "user", running: true, ageMs: CHAT_WAIT_MS * 4 });
    const request = await queue("cy", { ageMs: CHAT_WAIT_MS + 3_000, intent: "request" });
    await system.run.update({
      where: { id: request.id },
      data: { wakeAt: new Date(Date.now() + CHAT_WAIT_MS) },
    });
    const first = await queue("ada", { ageMs: CHAT_WAIT_MS + 2_000 });
    const cancels = await queue("cy", { ageMs: 2_000 });
    const other = await queue("bo", { ageMs: 1_000 });

    expect((await takeTurn(first)).joined).toBe(1);
    expect([await statusOf(cancels), await statusOf(other)]).toEqual(["queued", "completed"]);
  });

  it("takes at most a full batch, past requests waiting in between", async () => {
    const first = await queue("ada", { ageMs: 60_000 });
    for (let index = 0; index < 25; index += 1) {
      const ageMs = 50_000 - index * 1_000;
      await queue(`bot-${index}`, { ageMs, intent: index % 5 === 0 ? "request" : "status" });
    }

    expect((await takeTurn(first)).joined).toBe(PEER_UPDATE_BATCH_MAX - 1);
  });

  it("leaves what does not fit for the next turn", async () => {
    const first = await queue("ada", { ageMs: 3_000 });
    await queue("bo", { ageMs: 2_000, prompt: "x".repeat(20_000) });
    const large = await queue("cy", { ageMs: 1_000, prompt: "y".repeat(20_000) });

    expect((await takeTurn(first)).joined).toBe(1);
    expect(await statusOf(large)).toBe("queued");
  });

  it("changes nothing when this worker lost the run", async () => {
    const first = await queue("ada", { ageMs: 2_000 });
    const second = await queue("bo");
    expect(await claimRun(deps, first, "worker-2")).toBeDefined();

    expect(await joinWaitingPeerUpdates(deps, first, { workerId: "worker-2", fence: 99 })).toBe(0);
    expect(await statusOf(second)).toBe("queued");
    expect(
      (await system.run.findUniqueOrThrow({ where: { id: first.id }, select: { prompt: true } }))
        .prompt,
    ).toBe("prompt of ada");
  });

  it.each(["fyi", "request"] as const)("starts a waiting %s beside ticket work", async (intent) => {
    await queue(null, { trigger: "tickets", running: true });

    expect(await claimRun(deps, await queue("ada", { intent }), "worker-2")).toBeDefined();
  });

  it("takes one ticket at a time, oldest first", async () => {
    const working = await queue(null, { trigger: "tickets", running: true });
    const second = await queue(null, { trigger: "tickets", ageMs: 2_000 });
    const third = await queue(null, { trigger: "tickets", ageMs: 1_000 });
    expect(await claimRun(deps, second, "worker-2")).toBeUndefined();
    const woken: (string | undefined)[] = [];
    const waking = {
      ...deps,
      jobs: {
        enqueue: async (job: { payload: { runId?: string } }) => void woken.push(job.payload.runId),
      },
    } as unknown as ExecutorDeps;
    await holdRunForChat(waking, { ...second, routine: null });
    expect(woken).toEqual([second.id]);

    await system.run.update({
      where: { id: second.id },
      data: { wakeAt: new Date(Date.now() + CHAT_WAIT_MS) },
    });
    await system.run.update({ where: { id: working.id }, data: { status: "completed" } });
    await startNextRunWaitingOnChat(waking, working);
    expect(woken).toEqual([second.id, second.id]);

    await system.run.update({ where: { id: second.id }, data: { wakeAt: null } });
    expect(await claimRun(deps, third, "worker-2")).toBeUndefined();
    expect(await claimRun(deps, second, "worker-2")).toBeDefined();
    expect(await claimRun(deps, third, "worker-2")).toBeUndefined();
  });

  it("wakes the chat's oldest message even while an older ticket still waits", async () => {
    await queue(null, { trigger: "tickets", running: true });
    const ticket = await queue(null, { trigger: "tickets", ageMs: 3_000 });
    const request = await queue("ada", { intent: "request", ageMs: 1_000 });
    const ended = await queue(null, { running: true });
    await system.run.updateMany({
      where: { id: { in: [ticket.id, request.id] } },
      data: { wakeAt: new Date(Date.now() + CHAT_WAIT_MS) },
    });
    await system.run.update({ where: { id: ended.id }, data: { status: "completed" } });
    const woken: (string | undefined)[] = [];
    const waking = {
      ...deps,
      jobs: {
        enqueue: async (job: { payload: { runId?: string } }) => void woken.push(job.payload.runId),
      },
    } as unknown as ExecutorDeps;

    await startNextRunWaitingOnChat(waking, ended);

    expect(woken).toContain(request.id);
  });

  it.each([
    ["paused on a question", { status: "waiting_input" as const }],
    ["paused on the computer", { status: "waiting_takeover" as const }],
    ["waiting to retry", { status: "queued" as const, wakeAt: new Date(Date.now() + 3_600_000) }],
  ])("starts the next ticket while one is %s", async (_name, data) => {
    const paused = await queue(null, { trigger: "tickets", running: true });
    await system.run.update({ where: { id: paused.id }, data });

    const next = await queue(null, { trigger: "tickets" });
    expect(await claimRun(deps, next, "worker-2")).toBeDefined();
  });

  it("starts a ticket beside chat work", async () => {
    await queue(null, { trigger: "user", running: true });

    expect(
      await claimRun(deps, await queue(null, { trigger: "tickets" }), "worker-2"),
    ).toBeDefined();
  });

  it("starts a person's pending message while ticket work goes on, but not mid-turn", async () => {
    await queue(null, { trigger: "tickets", running: true });
    const turn = await queue(null, { trigger: "user", running: true });
    const message = await system.message.create({
      data: {
        threadId: identity.threadId,
        role: "user",
        seq: 20_000,
        blocks: [{ kind: "text", text: "any news?" }],
      },
    });
    await system.steeringMessage.create({
      data: { messageId: message.id, botId: identity.botId, userId: identity.userId },
    });
    const start = () => system.$transaction((tx) => createPendingSteeringRun(tx, identity));

    expect(await start()).toBeNull();
    await system.run.update({ where: { id: turn.id }, data: { status: "completed" } });
    expect(await start()).toEqual(expect.any(String));
  });

  it("holds an update for a person's turn, but not past the wait limit", async () => {
    await queue(null, { trigger: "user", running: true, ageMs: CHAT_WAIT_MS * 4 });
    const recent = await queue("ada", { ageMs: 1_000 });
    expect(await claimRun(deps, recent, "worker-2")).toBeUndefined();

    const old = await queue("bo", { ageMs: CHAT_WAIT_MS + 1_000 });
    expect(await claimRun(deps, old, "worker-2")).toBeDefined();
  });

  it("does not wait for another bot working in the same group chat", async () => {
    const { id: other } = await system.bot.create({
      data: {
        spaceId: identity.spaceId,
        userId: identity.userId,
        color: "ink",
        name: "Other",
      },
    });
    const working = await queue(null, { trigger: "user", running: true });
    const routine = await queue(null, { trigger: "routine" });
    expect(await claimRun(deps, routine, "worker-2")).toBeUndefined();

    await system.run.update({ where: { id: working.id }, data: { botId: other } });
    expect(await claimRun(deps, routine, "worker-2")).toBeDefined();
  });

  it("never runs two turns from other bots at once", async () => {
    await queue("ada", { running: true, ageMs: CHAT_WAIT_MS * 4 });
    const old = await queue("bo", { ageMs: CHAT_WAIT_MS + 1_000 });

    expect(await claimRun(deps, old, "worker-2")).toBeUndefined();
  });
});
