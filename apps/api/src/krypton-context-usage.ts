// Krypton fork, October 2026: how full a chat's context is, for the composer's context ring.
import type { ThreadContextUsage } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";

/** Recent runs searched for the latest answer call; a chat's newest run nearly always has one. */
const RECENT_RUNS = 20;

type TokenRow = {
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  reasoningTokens: number | null;
};

/**
 * Prompt tokens (uncached + cache read + cache write, the 1h bucket being part of cache write)
 * plus the visible reply, which the next turn carries. Null when the provider sent no input count.
 */
export function contextUsedTokens(row: TokenRow): number | null {
  if (row.inputTokens === null) return null;
  const reply = Math.max(0, (row.outputTokens ?? 0) - (row.reasoningTokens ?? 0));
  return row.inputTokens + (row.cacheReadTokens ?? 0) + (row.cacheWriteTokens ?? 0) + reply;
}

/** The latest main answer call since the chat's first remaining message (a clear deletes them). */
export async function threadContextUsage(
  prisma: Pick<PrismaClient, "message" | "run" | "usageRecord">,
  input: { spaceId: string; userId: string; threadId: string },
): Promise<ThreadContextUsage> {
  const first = await prisma.message.findFirst({
    where: { threadId: input.threadId },
    orderBy: { seq: "asc" },
    select: { createdAt: true },
  });
  if (!first) return null;
  const runs = await prisma.run.findMany({
    where: {
      spaceId: input.spaceId,
      threadId: input.threadId,
      createdAt: { gte: first.createdAt },
    },
    orderBy: { createdAt: "desc" },
    take: RECENT_RUNS,
    select: { id: true, modelProvider: true, modelId: true, modelCredentialId: true },
  });
  if (!runs.length) return null;
  const row = await prisma.usageRecord.findFirst({
    where: {
      spaceId: input.spaceId,
      userId: input.userId,
      runId: { in: runs.map((run) => run.id) },
      operationKind: "answer",
      agentId: null,
      inputTokens: { not: null },
    },
    orderBy: { createdAt: "desc" },
  });
  const used = row ? contextUsedTokens(row) : null;
  if (!row || used === null) return null;
  const run = runs.find((candidate) => candidate.id === row.runId);
  return {
    provider: row.provider,
    model: row.model,
    runProvider: run?.modelProvider ?? null,
    runModel: run?.modelId ?? null,
    modelCredentialId: row.modelCredentialId ?? run?.modelCredentialId ?? null,
    usedTokens: used,
    recordedAt: row.createdAt.toISOString(),
  };
}
