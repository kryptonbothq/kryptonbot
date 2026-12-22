// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import {
  APP_CONNECTION_FOLLOW_UP_NONCE_PREFIX,
  BACKGROUND_RUN_TRIGGERS,
  botMessageContext,
  CHAT_WAITING_RUN_TRIGGERS,
  isAppConnectionFollowUp,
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

function waitsForChat(run: Pick<ChatWaitingRun, "trigger" | "clientNonce">) {
  return CHAT_WAITING_TRIGGERS.includes(run.trigger) || isAppConnectionFollowUp(run);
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
 * A scheduled task, a message from another bot or an app connection follow-up waits for its chat, so
 * their messages never mix and it reads what that run did instead of doing the same work at the
 * same time: its claim waits for that run to end. Holds until then; after a while a scheduled task
 * hands itself to that run instead, so a run that goes on for hours does not hold it back. A
 * routine that runs alongside its chat starts on time. A check-in belongs to no routine and runs
 * in the chat.
 */
export function claimWaitsForChat(
  run: Pick<ChatWaitingRun, "id" | "botId" | "trigger" | "createdAt">,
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
  OR: [
    { trigger: { not: "follow_up" } },
    { clientNonce: null },
    { NOT: { clientNonce: { startsWith: APP_CONNECTION_FOLLOW_UP_NONCE_PREFIX } } },
  ],
};

/**
 * Another run in the chat is under way, or due and ahead of this one: queued earlier, or a
 * person's turn, since someone waiting for an answer goes before work queued for the bot.
 *
 * Krypton fork: other work holds a teammate's update for CHAT_WAIT_MS at most, as with a scheduled
 * task. Updates still take their turns one at a time.
 */
function busyRunWhere(
  run: Pick<ChatWaitingRun, "id" | "botId" | "trigger" | "createdAt">,
  now: Date,
  peerUpdate: boolean,
): Prisma.RunWhereInput {
  if (isBackgroundRunTrigger(run.trigger)) return busyTicketRunWhere(run, now);
  return {
    id: { not: run.id },
    ...(peerUpdate && now.getTime() >= run.createdAt.getTime() + CHAT_WAIT_MS
      ? { trigger: "bot_message" }
      : {}),
    botId: run.botId,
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
    select: { routine: { select: { inChat: true } } },
  });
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
    const task = await deps.prisma.task.findUnique({
      where: { id: run.taskId },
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
  // The run ending first starts this one sooner; see startRunsWaitingOnChat.
  await wakeRun(deps.jobs, run.id, {
    at: now < waitEnds ? waitEnds : new Date(now.getTime() + CHAT_WAIT_MS),
  });
  // A run that ended before the wake time was saved found nothing to start.
  if (!(await chatBusy())) await wakeRun(deps.jobs, run.id);
}

/** A run stopped working on its chat: runs waiting on it may start now. */
export async function startRunsWaitingOnChat(
  deps: ExecutorDeps,
  run: { id: string; botId: string; threadId: string },
): Promise<void> {
  const waiting = await deps.prisma.run.findMany({
    where: {
      id: { not: run.id },
      threadId: run.threadId,
      botId: run.botId,
      status: "queued",
      startedAt: null,
      OR: [
        {
          trigger: { in: [...CHAT_WAITING_TRIGGERS] },
          OR: [{ routineId: null }, { routine: { is: { inChat: true } } }],
          wakeAt: { gt: new Date() },
        },
        {
          // The active turn can finish before the follow-up has recorded its wait.
          trigger: "follow_up",
          clientNonce: { startsWith: APP_CONNECTION_FOLLOW_UP_NONCE_PREFIX },
        },
      ],
      // A retry, or a run backing off after a failed attempt, keeps its own delay.
      retryOfRunId: null,
      attempts: { none: {} },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  for (const { id } of waiting) await wakeRun(deps.jobs, id);
}
