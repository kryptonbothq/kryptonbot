// Modified for the Krypton fork, December 2026: a busy bot reads its waiting updates in one turn.
import type { MessageBlock } from "@krypton/contracts";
import { appendEventInTransaction, THREAD_LOCK_TRANSACTION_OPTIONS } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import { loadBotMessageContext } from "../../messaging/bot-messages.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { batchedPeerUpdatesPrompt } from "./peer-update-batch.prompt.js";

/** Bounds one turn: what is left over waits for the next one. */
export const PEER_UPDATE_BATCH_MAX = 20;
export const PEER_UPDATE_BATCH_MAX_CHARS = 24_000;

type PeerContext = NonNullable<Awaited<ReturnType<typeof loadBotMessageContext>>>;

/** Only updates join a turn: a request or question owes its own sender an answer. */
function isUpdate(context: PeerContext): boolean {
  return context.intent === "result" || context.intent === "status" || context.intent === "fyi";
}

/**
 * The turn's visibility, silence and hop limit all come from its first message, so another one
 * joins only when it would have been treated the same way.
 */
function joins(first: PeerContext, next: PeerContext): boolean {
  return (
    isUpdate(next) &&
    next.repliesToRequest === first.repliesToRequest &&
    next.confirmedRequestReply === first.confirmedRequestReply &&
    (next.hop ?? 0) <= (first.hop ?? 0) &&
    !next.hasSharedFiles
  );
}

/**
 * Moves the updates queued right behind this one into its turn, oldest first, up to the first
 * message that needs a turn of its own. Their runs end here, linked to this run by
 * `delegatedFromRunId`. All of it commits together, so a message is never dropped or read twice.
 */
export async function joinWaitingPeerUpdates(
  deps: Pick<ExecutorDeps, "prisma" | "events">,
  run: {
    id: string;
    spaceId: string;
    botId: string;
    threadId: string;
    taskId: string;
    userId: string;
    trigger: string;
    sourceMessageId: string | null;
    startedAt: Date | null;
    createdAt: Date;
  },
  lease: { workerId: string; fence: number },
): Promise<number> {
  if (run.trigger !== "bot_message" || run.startedAt) return 0;
  const waiting = await deps.prisma.run.findMany({
    where: {
      id: { not: run.id },
      threadId: run.threadId,
      botId: run.botId,
      trigger: "bot_message",
      status: "queued",
      createdAt: { gte: run.createdAt },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: PEER_UPDATE_BATCH_MAX - 1,
    select: {
      id: true,
      userId: true,
      taskId: true,
      sourceMessageId: true,
      startedAt: true,
      checkpoint: true,
      retryOfRunId: true,
      task: { select: { prompt: true } },
      sourceMessage: { select: { blocks: true } },
    },
  });
  if (waiting.length === 0) return 0;
  const first = await loadBotMessageContext(deps.prisma, run.sourceMessageId);
  if (!first || !isUpdate(first)) return 0;
  const { prompt } = await deps.prisma.task.findUniqueOrThrow({
    where: { id: run.taskId },
    select: { prompt: true },
  });

  const joined: typeof waiting = [];
  let chars = prompt.length;
  for (const next of waiting) {
    if (
      next.userId !== run.userId ||
      next.startedAt ||
      next.checkpoint ||
      next.retryOfRunId ||
      // Attachments reach a turn through its own source message.
      (next.sourceMessage?.blocks as MessageBlock[] | undefined)?.length !== 1
    )
      break;
    chars += next.task.prompt.length;
    if (chars > PEER_UPDATE_BATCH_MAX_CHARS) break;
    const context = await loadBotMessageContext(deps.prisma, next.sourceMessageId);
    if (!context || !joins(first, context)) break;
    joined.push(next);
  }
  if (joined.length === 0) return 0;

  const seq = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${run.threadId} FOR UPDATE`;
    const held = await tx.run.count({
      where: {
        id: run.id,
        status: "running",
        leaseOwner: lease.workerId,
        leaseFence: lease.fence,
      },
    });
    if (held !== 1) return null;
    const now = new Date();
    const ended = await tx.run.updateMany({
      where: {
        id: { in: joined.map(({ id }) => id) },
        status: "queued",
        startedAt: null,
        leaseOwner: null,
      },
      data: {
        status: "completed",
        startedAt: now,
        completedAt: now,
        wakeAt: null,
        // An update owes nobody an outcome, so the reconciler has nothing to return.
        botOutcomeReturnedAt: now,
        delegatedFromRunId: run.id,
      },
    });
    // One was stopped or started meanwhile: undo, and let each take its own turn.
    if (ended.count !== joined.length) throw new PeerUpdatesMovedError();
    await tx.task.updateMany({
      where: { id: { in: joined.map(({ taskId }) => taskId) } },
      data: { status: "completed" },
    });
    await tx.task.update({
      where: { id: run.taskId },
      data: {
        prompt: batchedPeerUpdatesPrompt(
          prompt,
          joined.map(({ task }) => task.prompt),
        ),
      },
    });
    let last: number | null = null;
    for (const { id } of joined) {
      const event = await appendEventInTransaction(tx, {
        spaceId: run.spaceId,
        threadId: run.threadId,
        botId: run.botId,
        type: "run.completed",
        runId: id,
        payload: {},
      });
      last = event.seq;
    }
    return last;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (seq === null) return 0;
  await deps.events.notify(run.threadId, seq);
  getLogger().info("bot_message.updates_joined", { "run.id": run.id, joined: joined.length });
  return joined.length;
}

class PeerUpdatesMovedError extends Error {
  constructor() {
    super("A waiting update was stopped or started before it could join this turn");
  }
}
