// Modified for the Krypton fork, October 2026: application identity and runtime namespace.

import type { Actor, RoutineHistory, RoutineRun, RoutineRunCursor } from "@krypton/contracts";
import { ROUTINE_HISTORY_PAGE_SIZE } from "@krypton/contracts";
import { runFailureError } from "@krypton/core";
import type { PrismaClient } from "@krypton/db";
import {
  memberVisibleWhere,
  Prisma,
  routineActorVisibleWhere,
  safeIsSpaceOwner,
  visibleBotWhere,
} from "@krypton/db";
import { ORPCError } from "@orpc/server";

export async function listRoutineRuns(
  prisma: PrismaClient,
  actor: Actor,
  routineId: string,
  before?: RoutineRunCursor,
  limit = ROUTINE_HISTORY_PAGE_SIZE,
): Promise<RoutineHistory> {
  const spaceOwner = await safeIsSpaceOwner(prisma, actor);
  const routine = await prisma.routine.findFirst({
    where: {
      id: routineId,
      spaceId: actor.spaceId,
      bot: { archivedAt: null, AND: [visibleBotWhere(actor.userId, spaceOwner)] },
      AND: [routineActorVisibleWhere(actor.userId)],
    },
    select: { botId: true },
  });
  if (!routine) throw new ORPCError("NOT_FOUND");

  const rows = await prisma.run.findMany({
    where: {
      routineId,
      botId: routine.botId,
      spaceId: actor.spaceId,
      // A routine kept across a switch back to shared ran in its owner's private chat meanwhile.
      thread: memberVisibleWhere(actor.userId),
      ...(before
        ? {
            OR: [
              { createdAt: { lt: new Date(before.createdAt) } },
              { createdAt: new Date(before.createdAt), id: { lt: before.id } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      botId: true,
      threadId: true,
      thread: { select: { groupId: true } },
      status: true,
      error: true,
      lateSince: true,
      createdAt: true,
      startedAt: true,
      completedAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
  });
  const runs = rows.slice(0, limit);
  const last = runs.at(-1);
  const nextCursor =
    rows.length > limit && last ? { id: last.id, createdAt: last.createdAt.toISOString() } : null;
  // Routine runs can finish silently. A chat link opens the first message a run posted.
  const replyByRun = await latestBotMessageByRun(
    prisma,
    actor,
    runs.map((run) => run.id),
    "first",
  );
  return {
    nextCursor,
    runs: runs.map((run) => ({
      id: run.id,
      botId: run.botId,
      groupId: run.thread.groupId,
      status: run.status as RoutineRun["status"],
      error: runFailureError({ type: `run.${run.status}`, payload: { error: run.error } }),
      createdAt: run.createdAt.toISOString(),
      startedAt: run.startedAt?.toISOString() ?? null,
      lateSince: run.lateSince?.toISOString() ?? null,
      completedAt: run.completedAt?.toISOString() ?? null,
      messageId: replyByRun.get(run.id) ?? null,
    })),
  };
}

/**
 * Latest bot message per run (the open question for Needs you), or the first one a run
 * posted with `pick: "first"` (routine run history). Scoped to the actor's space.
 */
export async function latestBotMessageByRun(
  prisma: PrismaClient,
  actor: Actor,
  runIds: string[],
  pick: "latest" | "first" = "latest",
): Promise<Map<string, string>> {
  if (runIds.length === 0) return new Map();
  const messages = await prisma.$queryRaw<Array<{ id: string; runId: string; threadId: string }>>(
    Prisma.sql`
      SELECT DISTINCT ON (m."runId") m.id, m."runId", m."threadId"
      FROM messages m
      INNER JOIN runs r ON r.id = m."runId" AND r."threadId" = m."threadId"
      INNER JOIN threads t ON t.id = m."threadId"
      WHERE r.id IN (${Prisma.join(runIds)})
        AND r."spaceId" = ${actor.spaceId}
        AND t."spaceId" = ${actor.spaceId}
        AND m.role = 'bot'
      ORDER BY m."runId", ${pick === "first" ? Prisma.sql`m.seq` : Prisma.sql`m."createdAt" DESC, m.id DESC`}
    `,
  );
  return new Map(messages.map((message) => [message.runId, message.id]));
}
