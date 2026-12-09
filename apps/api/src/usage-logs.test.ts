import type { UsageRecord } from "@krypton/db";
import { describe, expect, it, vi } from "vitest";
import { getUsageLogDetail, listUsageLogs } from "./usage-logs.js";

const actor = { spaceId: "space-1", userId: "user-1" };
const record = (extra: Partial<UsageRecord> = {}) =>
  ({
    id: "u1",
    spaceId: actor.spaceId,
    userId: actor.userId,
    botId: "bot-1",
    runId: null,
    provider: "openrouter",
    model: "deepseek/deepseek-v4.1-flash-1017",
    inputTokens: 10,
    outputTokens: 5,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    cacheWrite1hTokens: null,
    reasoningTokens: null,
    totalTokens: 15,
    costUsd: 0.001,
    providerRequestId: "gen-9",
    costSource: null,
    usageSource: null,
    modelCredentialId: null,
    callId: "call-1",
    operationKind: "answer",
    latencyMs: null,
    finishReason: null,
    createdAt: new Date("2026-11-01T10:00:00.000Z"),
    ...extra,
  }) as UsageRecord;

function fake(rows: UsageRecord[], credits: { callId: string; amountMicros: bigint }[] = []) {
  const findMany = vi.fn(async () => rows);
  const findFirst = vi.fn(async () => rows[0] ?? null);
  const creditMany = vi.fn(async () => credits);
  return {
    prisma: {
      usageRecord: { findMany, findFirst },
      modelCreditEntry: { findMany: creditMany },
    } as never,
    findMany,
    findFirst,
    creditMany,
  };
}

describe("usage logs", () => {
  it("always scopes the list to the caller's space and user", async () => {
    const { prisma, findMany } = fake([]);
    await listUsageLogs(prisma, actor, { provider: "openrouter", model: "m" });
    expect(findMany.mock.calls[0]).toMatchObject([
      {
        where: {
          spaceId: "space-1",
          userId: "user-1",
          provider: "openrouter",
          model: "m",
        },
      },
    ]);
  });

  it("hands back a cursor only when more rows exist, and reads it back", async () => {
    const rows = [record({ id: "a" }), record({ id: "b" }), record({ id: "c" })];
    const { prisma, findMany } = fake(rows);
    const page = await listUsageLogs(prisma, actor, { limit: 2 });
    expect(page.items.map((item) => item.id)).toEqual(["a", "b"]);
    expect(page.nextCursor).toBeTruthy();
    await listUsageLogs(prisma, actor, { limit: 2, cursor: page.nextCursor! });
    const where = (findMany.mock.calls[1] as unknown as [{ where: { OR: unknown[] } }])[0].where;
    expect(where.OR).toHaveLength(2);
    expect(
      (await listUsageLogs(fake(rows.slice(0, 2)).prisma, actor, { limit: 2 })).nextCursor,
    ).toBe(null);
  });

  it("asks the provider about a call the included AI served, and no other", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        data: {
          id: "gen-9",
          provider_name: "DeepInfra",
          latency: 812.4,
          finish_reason: "stop",
        },
      }),
    ) as unknown as typeof fetch;
    const env = { OPENROUTER_API_KEY: "sk-or-test" } as NodeJS.ProcessEnv;
    const served = await getUsageLogDetail(fake([record()]).prisma, actor, "u1", env, fetcher);
    expect(served.upstream).toEqual({
      provider: "DeepInfra",
      latencyMs: 812,
      finishReason: "stop",
    });
    const own = await getUsageLogDetail(
      fake([record({ modelCredentialId: "cred-1" })]).prisma,
      actor,
      "u1",
      env,
      fetcher,
    );
    expect(own.upstream).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("marks calls on the deployment key and reads the credits each call drew, for this member only", async () => {
    const rows = [
      record({ id: "a" }),
      record({ id: "b", callId: "call-2", modelCredentialId: "cred-1" }),
    ];
    const { prisma, creditMany } = fake(rows, [{ callId: "call-1", amountMicros: -420n }]);
    const page = await listUsageLogs(prisma, actor, {});
    expect(page.items.map((item) => [item.viaDeploymentKey, item.creditsUsd])).toEqual([
      [true, 0.00042],
      [false, null],
    ]);
    expect(creditMany.mock.calls[0]).toMatchObject([
      {
        where: {
          callId: { in: ["call-1", "call-2"] },
          spaceId: "space-1",
          userId: "user-1",
        },
      },
    ]);
  });

  it("asks the provider once per call, then answers from memory", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        data: {
          id: "gen-cached",
          provider_name: "DeepInfra",
          latency: 5,
          finish_reason: "stop",
        },
      }),
    ) as unknown as typeof fetch;
    const env = { OPENROUTER_API_KEY: "sk-or-test" } as NodeJS.ProcessEnv;
    const prisma = fake([record({ providerRequestId: "gen-cached" })]).prisma;
    await getUsageLogDetail(prisma, actor, "u1", env, fetcher);
    const again = await getUsageLogDetail(prisma, actor, "u1", env, fetcher);
    expect(again.upstream?.provider).toBe("DeepInfra");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("stops asking the provider for a member who opens too many calls in a minute", async () => {
    const fetcher = vi.fn(async () => Response.json({ data: {} })) as unknown as typeof fetch;
    const env = { OPENROUTER_API_KEY: "sk-or-test" } as NodeJS.ProcessEnv;
    const busy = { spaceId: "space-1", userId: "user-busy" };
    for (let i = 0; i < 35; i++) {
      await getUsageLogDetail(
        fake([record({ userId: busy.userId, providerRequestId: `gen-${i}` })]).prisma,
        busy,
        "u1",
        env,
        fetcher,
      );
    }
    expect(fetcher).toHaveBeenCalledTimes(30);
  });

  it("treats a missing or foreign row as not found", async () => {
    await expect(getUsageLogDetail(fake([]).prisma, actor, "nope", {})).rejects.toThrow();
  });
});
