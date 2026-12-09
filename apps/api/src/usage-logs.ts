// Settings > Logs: the member's own recorded model calls. The slim usage_records row is the whole
// log (no prompt or reply is copied; the thread already holds them), read by keyset on
// (createdAt, id) through the (spaceId, userId, createdAt) index. Only the drawer asks the
// provider, once, for who served the call.
import type { UsageOperationKind } from "@krypton/adapter-kit";
import { lookupOpenRouterCall } from "@krypton/adapters";
import type { UsageLog, UsageLogDetail } from "@krypton/contracts";
import type { PrismaClient, UsageRecord } from "@krypton/db";
import { IsolationError } from "@krypton/db";

type Actor = { spaceId: string; userId: string };
type Prisma = Pick<PrismaClient, "usageRecord" | "modelCreditEntry">;

const MICROS = 1_000_000;
// Provider lookups are cached per generation and capped per member, so a script cannot turn
// the detail endpoint into a stream of requests on the shared key.
const LOOKUP_TTL_MS = 10 * 60_000;
const LOOKUP_CACHE_MAX = 500;
const LOOKUPS_PER_MINUTE = 30;
const lookupCache = new Map<string, { at: number; value: UsageLogDetail["upstream"] }>();
const lookupLog = new Map<string, number[]>();

function lookupAllowed(userId: string, now: number): boolean {
  const recent = (lookupLog.get(userId) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= LOOKUPS_PER_MINUTE) return false;
  lookupLog.set(userId, [...recent, now]);
  return true;
}

/** Credits the calls drew, by call id, read for the member's own entries only. */
async function creditsByCall(prisma: Prisma, actor: Actor, rows: UsageRecord[]) {
  const callIds = rows.flatMap((row) => (row.callId ? [row.callId] : []));
  if (callIds.length === 0) return new Map<string, number>();
  const entries = await prisma.modelCreditEntry.findMany({
    where: {
      callId: { in: callIds },
      spaceId: actor.spaceId,
      userId: actor.userId,
    },
    select: { callId: true, amountMicros: true },
  });
  return new Map(
    entries.flatMap((entry) =>
      entry.callId ? [[entry.callId, Math.abs(Number(entry.amountMicros)) / MICROS] as const] : [],
    ),
  );
}

const DEFAULT_PAGE = 25;

export class UsageLogCursorError extends Error {}

function encodeCursor(row: Pick<UsageRecord, "id" | "createdAt">): string {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString("base64url");
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, "base64url").toString().split("|");
  const createdAt = new Date(iso ?? "");
  if (!id || Number.isNaN(createdAt.getTime())) throw new UsageLogCursorError();
  return { createdAt, id };
}

export function toUsageLog(row: UsageRecord, creditsUsd: number | null = null): UsageLog {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    botId: row.botId,
    runId: row.runId,
    provider: row.provider,
    model: row.model,
    operationKind: row.operationKind as UsageOperationKind,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cacheReadTokens: row.cacheReadTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    reasoningTokens: row.reasoningTokens,
    totalTokens: row.totalTokens,
    costUsd: row.costUsd,
    latencyMs: row.latencyMs,
    finishReason: row.finishReason,
    // Included AI is stored with no member connection; a member's own key always has one.
    viaDeploymentKey: row.provider === "openrouter" && row.modelCredentialId === null,
    creditsUsd,
  };
}

export async function listUsageLogs(
  prisma: Prisma,
  actor: Actor,
  input: {
    cursor?: string;
    limit?: number;
    provider?: string;
    model?: string;
    from?: string;
  },
): Promise<{ items: UsageLog[]; nextCursor: string | null }> {
  const limit = input.limit ?? DEFAULT_PAGE;
  const after = input.cursor ? decodeCursor(input.cursor) : null;
  const rows = await prisma.usageRecord.findMany({
    where: {
      // Own calls only, like the Activity totals: no other member's or space's row can match.
      spaceId: actor.spaceId,
      userId: actor.userId,
      ...(input.provider ? { provider: input.provider } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.from ? { createdAt: { gte: new Date(input.from) } } : {}),
      ...(after
        ? {
            OR: [
              { createdAt: { lt: after.createdAt } },
              { createdAt: after.createdAt, id: { lt: after.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
  });
  const page = rows.slice(0, limit);
  const credits = await creditsByCall(prisma, actor, page);
  return {
    items: page.map((row) => toUsageLog(row, credits.get(row.callId ?? "") ?? null)),
    nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]!) : null,
  };
}

export async function getUsageLogDetail(
  prisma: Prisma,
  actor: Actor,
  id: string,
  env: NodeJS.ProcessEnv,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<UsageLogDetail> {
  const row = await prisma.usageRecord.findFirst({
    where: { id, spaceId: actor.spaceId, userId: actor.userId },
  });
  if (!row) throw new IsolationError();
  // Only calls the deployment's own OpenRouter key served can be asked.
  const key = env.OPENROUTER_API_KEY?.trim();
  const askable =
    row.provider === "openrouter" && row.modelCredentialId === null && row.providerRequestId && key;
  let upstream: UsageLogDetail["upstream"] = null;
  if (askable && key) {
    const now = Date.now();
    const cached = lookupCache.get(row.providerRequestId!);
    if (cached && now - cached.at < LOOKUP_TTL_MS) upstream = cached.value;
    else if (lookupAllowed(actor.userId, now)) {
      upstream = await lookupOpenRouterCall(key, row.providerRequestId!, fetcher);
      if (upstream) {
        if (lookupCache.size >= LOOKUP_CACHE_MAX)
          lookupCache.delete(lookupCache.keys().next().value!);
        lookupCache.set(row.providerRequestId!, { at: now, value: upstream });
      }
    }
  }
  const credits = await creditsByCall(prisma, actor, [row]);
  return {
    ...toUsageLog(row, credits.get(row.callId ?? "") ?? null),
    providerRequestId: row.providerRequestId,
    cacheWrite1hTokens: row.cacheWrite1hTokens,
    costSource: row.costSource,
    usageSource: row.usageSource,
    upstream,
  };
}
