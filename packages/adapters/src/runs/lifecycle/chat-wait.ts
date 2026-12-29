// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import {
  APP_CONNECTION_FOLLOW_UP_NONCE_PREFIX,
  BACKGROUND_RUN_TRIGGERS,
  botMessageContext,
  CHAT_WAITING_RUN_TRIGGERS,
  GROUP_HANDOFF_NONCE_PREFIX,
  groupHandoffStage,
  isBackgroundRunTrigger,
  isQuietPeerUpdate,
  PERSON_RUN_TRIGGERS,
  QUEUE_HOLDING_RUN_STATUSES,
} from "@krypton/core";
import type { Prisma, PrismaClient } from "@krypton/db";
import { HOLDS_CHAT, handQueuedRunToWorkingRun, storedMessageBlocks } from "@krypton/db";
import { bestEffort, getLogger } from "@krypton/logging";
import { dueRoutineHandoverPrompt } from "../../routines/routine-conversation.prompt.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { wakeRun } from "../wakeups/wake-run.js";
import { routineHandoverInstructions } from "./routine-skills.js";

/** How long a run waits for its busy chat before it looks again, or a scheduled task hands over. */
export const CHAT_WAIT_MS = 5 * 60_000;

/** Krypton fork: ticket work waits too, but only for other ticket work; see busyRunWhere. */
const CHAT_WAITING_TRIGGERS: readonly string[] = [
  ...CHAT_WAITING_RUN_TRIGGERS,
  ...BACKGROUND_RUN_TRIGGERS,
];

interface ChatWaitingRun {
  id: string;
  botId: string;
  threadId: string;
  taskId: string;
  trigger: string;
  clientNonce: string | null;
  sourceMessageId: string | null;
  status: string;
  startedAt: Date | null;
  wakeAt: Date | null;
  createdAt: Date;
  routine: { name: string; inChat: boolean } | null;
}

const waitingFollowUps = [APP_CONNECTION_FOLLOW_UP_NONCE_PREFIX, GROUP_HANDOFF_NONCE_PREFIX];
const waitingNonces = waitingFollowUps.map((startsWith) => ({ clientNonce: { startsWith } }));

function waitsForChat(run: Pick<ChatWaitingRun, "trigger" | "clientNonce">) {
  return (
    CHAT_WAITING_TRIGGERS.includes(run.trigger) ||
    (run.trigger === "follow_up" &&
      waitingFollowUps.some((prefix) => run.clientNonce?.startsWith(prefix)))
  );
}

/**
 * Krypton fork: a status, FYI or result from another bot. It asks for no work, so unlike a request
 * it may run beside other work in its chat; see busyRunWhere.
 */
export async function isPeerUpdateRun(
  prisma: Pick<PrismaClient, "message">,
  run: { trigger: string; sourceMessageId: string | null },
): Promise<boolean> {
  if (run.trigger !== "bot_message" || !run.sourceMessageId) return false;
  const source = await prisma.message.findUnique({
    where: { id: run.sourceMessageId },
    select: { id: true, blocks: true },
  });
  return source ? isQuietPeerUpdate(botMessageContext(storedMessageBlocks(source))?.intent) : false;
}

export function isWaitingForFirstChatTurn(
  run: Pick<ChatWaitingRun, "trigger" | "clientNonce" | "startedAt">,
) {
  return !run.startedAt && waitsForChat(run);
}

/**
 * A scheduled task, a bot message, a group handoff or an app follow-up waits for its chat, so
 * their messages never mix and it reads what that run did instead of doing the same work at the
 * same time: its claim waits for that run to end. Holds until then; after a while a scheduled task
 * hands itself to that run instead, so a run that goes on for hours does not hold it back. A
 * routine that runs alongside its chat starts on time. A check-in belongs to no routine and runs
 * in the chat.
 */
export function claimWaitsForChat(
  run: Pick<ChatWaitingRun, "id" | "botId" | "trigger" | "createdAt" | "clientNonce">,
  now: Date,
  peerUpdate = false,
): Prisma.RunWhereInput {
  const chatFree: Prisma.RunWhereInput = {
    thread: { runs: { none: busyRunWhere(run, now, peerUpdate) } },
  };
  if (run.trigger !== "routine") return chatFree;
  return { OR: [{ routine: { is: { inChat: false } } }, chatFree] };
}

/** A person's turn that never waits for its chat, so a chat-waiting run must not start first. */
const PERSON_TURN: Prisma.RunWhereInput = {
  trigger: { in: [...PERSON_RUN_TRIGGERS] },
  OR: [{ trigger: { not: "follow_up" } }, { clientNonce: null }, { NOT: waitingNonces }],
};

/**
 * Another run in the chat is under way, or due and ahead of this one: queued earlier, or a
 * person's turn, since someone waiting for an answer goes before work queued for the bot.
 *
 * Krypton fork: other work holds a teammate's update for CHAT_WAIT_MS at most, as with a scheduled
 * task. Updates still take their turns one at a time.
 */
function busyRunWhere(
  run: Pick<ChatWaitingRun, "id" | "botId" | "trigger" | "createdAt" | "clientNonce">,
  now: Date,
  peerUpdate: boolean,
): Prisma.RunWhereInput {
  if (isBackgroundRunTrigger(run.trigger)) return busyTicketRunWhere(run, now);
  const busy: Prisma.RunWhereInput = {
    ...(peerUpdate && now.getTime() >= run.createdAt.getTime() + CHAT_WAIT_MS
      ? { trigger: "bot_message" }
      : {}),
    status: { in: [...QUEUE_HOLDING_RUN_STATUSES] },
    ...HOLDS_CHAT,
    OR: [
      { startedAt: { not: null } },
      { status: { not: "queued" } },
      {
        OR: [
          { createdAt: { lt: run.createdAt } },
          { createdAt: run.createdAt, id: { lt: run.id } },
          PERSON_TURN,
        ],
        AND: [{ OR: [{ wakeAt: null }, { wakeAt: { lte: now } }] }],
      },
    ],
  };
  // An unanswered question holds only the next stage of that same request.
  const requestId = groupHandoffStage(run.clientNonce)?.requestId;
  const target = { id: { not: run.id }, botId: run.botId };
  if (!requestId) return { ...target, ...busy };
  return {
    ...target,
    OR: [
      busy,
      {
        status: "waiting_input",
        OR: [
          { sourceMessageId: requestId },
          // A previous stage points to the handoff message, not the original request.
          { clientNonce: { startsWith: `${GROUP_HANDOFF_NONCE_PREFIX}${requestId}:` } },
          { steeringMessages: { some: { messageId: requestId } } },
        ],
      },
    ],
  };
}

/**
 * Krypton fork: a bot takes one ticket at a time, oldest first. Its tickets share one computer,
 * which one run holds until it ends, so ten at once left nine idle and the bot's messages waiting
 * behind all of them. A ticket paused on a person, or waiting to retry, lets the next one start.
 */
function busyTicketRunWhere(
  run: Pick<ChatWaitingRun, "id" | "botId" | "createdAt">,
  now: Date,
): Prisma.RunWhereInput {
  return {
    id: { not: run.id },
    botId: run.botId,
    trigger: { in: [...BACKGROUND_RUN_TRIGGERS] },
    OR: [
      { status: { in: ["leased", "running"] } },
      {
        status: "queued",
        AND: [
          { OR: [{ wakeAt: null }, { wakeAt: { lte: now } }] },
          {
            OR: [
              { startedAt: { not: null } },
              { createdAt: { lt: run.createdAt } },
              { createdAt: run.createdAt, id: { lt: run.id } },
            ],
          },
        ],
      },
    ],
  };
}

/**
 * After a refused claim: hold a run its chat keeps busy. A scheduled task hands itself to the
 * working run once its wait is over. A message from another bot keeps waiting for a turn of its
 * own, because its reply goes back to that bot.
 */
export async function holdRunForChat(deps: ExecutorDeps, run: ChatWaitingRun): Promise<void> {
  if (!waitsForChat(run) || run.status !== "queued" || run.startedAt) return;
  // Read again: the claim saw the routine as it is now, which an edit may have changed since the
  // run was loaded.
  const current = await deps.prisma.run.findUnique({
    where: { id: run.id },
    select: { status: true, routine: { select: { inChat: true } } },
  });
  if (current?.status === "cancelled") return passCancelledChatTurn(deps, run);
  if (current?.routine && !current.routine.inChat) return;
  const now = new Date();
  // Not due yet: its wake comes back here.
  if (run.wakeAt && run.wakeAt > now) return;
  const peerUpdate = await isPeerUpdateRun(deps.prisma, run);
  const chatBusy = async () =>
    (await deps.prisma.run.findFirst({
      where: { threadId: run.threadId, ...busyRunWhere(run, new Date(), peerUpdate) },
      select: { id: true },
    })) !== null;
  if (!(await chatBusy())) return;
  const waitEnds = new Date(run.createdAt.getTime() + CHAT_WAIT_MS);
  if (run.trigger === "routine" && now >= waitEnds) {
    const task = await deps.prisma.run.findUnique({
      where: { taskId: run.taskId },
      select: {
        prompt: true,
        spaceId: true,
        userId: true,
        routinePromptPluginFree: true,
        routinePromptSnapshot: true,
      },
    });
    const prompt = task && (await routineHandoverInstructions(deps.prisma, task));
    const handed = prompt
      ? await handQueuedRunToWorkingRun(deps.prisma, {
          runId: run.id,
          text: dueRoutineHandoverPrompt(run.routine?.name ?? null, prompt),
        })
      : null;
    if (handed) {
      getLogger().info("routine.handed_to_working_run", {
        "run.id": run.id,
        "run.working_id": handed.workingRunId,
      });
      await deps.events.notify(handed.threadId, handed.seq);
      if (deps.events.publishSpaceChange)
        await bestEffort(
          "publish routine handover",
          deps.events.publishSpaceChange(handed.spaceId, "runs"),
        );
      return;
    }
  }
  // The run ending first starts this one sooner; see startNextRunWaitingOnChat.
  await wakeRun(deps.jobs, run.id, {
    at: now < waitEnds ? waitEnds : new Date(now.getTime() + CHAT_WAIT_MS),
  });
  // A run that ended before the wake time was saved found nothing to start.
  if (!(await chatBusy())) await wakeRun(deps.jobs, run.id);
}

/** A waiter cancelled before claim never reaches finishRunAttempt to wake its successor. */
export async function passCancelledChatTurn(deps: ExecutorDeps, run: ChatWaitingRun) {
  if (!isWaitingForFirstChatTurn(run)) return;
  await bestEffort("start next run after cancellation", startNextRunWaitingOnChat(deps, run));
}

/**
 * A run stopped working on its chat: the oldest run waiting on it may start now. Waiting runs start
 * one at a time, so the rest stay asleep until that one ends or their own wait is over.
 *
 * Krypton fork: tickets and the chat are two lines that never wait for each other, so the oldest of
 * each wakes. One wake for both would go to a ticket still behind another and leave the chat asleep.
 */
export async function startNextRunWaitingOnChat(
  deps: ExecutorDeps,
  run: { id: string; botId: string; threadId: string },
): Promise<void> {
  const oldestWaiting = (line: Prisma.RunWhereInput) =>
    deps.prisma.run.findFirst({
      where: {
        id: { not: run.id },
        threadId: run.threadId,
        botId: run.botId,
        status: "queued",
        startedAt: null,
        AND: line,
        OR: [
          {
            trigger: { in: [...CHAT_WAITING_TRIGGERS] },
            OR: [{ routineId: null }, { routine: { is: { inChat: true } } }],
            wakeAt: { gt: new Date() },
          },
          {
            // The active turn can finish before the follow-up has recorded its wait.
            trigger: "follow_up",
            OR: waitingNonces,
          },
        ],
        // A retry, or a run backing off after a failed attempt, keeps its own delay.
        retryOfRunId: null,
        attempts: { none: {} },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
  const tickets = [...BACKGROUND_RUN_TRIGGERS];
  const oldest = await Promise.all([
    oldestWaiting({ trigger: { notIn: tickets } }),
    oldestWaiting({ trigger: { in: tickets } }),
  ]);
  for (const next of oldest) if (next) await wakeRun(deps.jobs, next.id);
}
