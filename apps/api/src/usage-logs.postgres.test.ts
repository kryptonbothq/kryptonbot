import { randomUUID } from "node:crypto";
import { asSystem, createDb } from "@krypton/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getUsageLogDetail, listUsageLogs, UsageLogCursorError } from "./usage-logs.js";

const describePostgres =
  process.env.VERIFY_DATABASE === "1" && process.env.DATABASE_URL
    ? describe
    : describe.skip;

describePostgres("Settings > Logs (PostgreSQL)", () => {
  // The owner login sees every row, so only the query's own scoping can keep rows apart.
  const db = createDb(process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL!);
  const prisma = asSystem(db.prisma);
  const tag = randomUUID();
  const space = `space-${tag}`;
  const otherSpace = `space-other-${tag}`;
  const alice = { spaceId: space, userId: `alice-${tag}` };
  const bob = { spaceId: space, userId: `bob-${tag}` };
  const aliceElsewhere = { spaceId: otherSpace, userId: alice.userId };
  const nobody = { spaceId: `space-empty-${tag}`, userId: `nobody-${tag}` };
  const start = Date.parse("2026-11-01T00:00:00.000Z");

  const row = (owner: typeof alice, minute: number, extra: Record<string, unknown> = {}) => ({
    ...owner,
    provider: "openrouter",
    model: "deepseek/deepseek-v4.1-flash-1017",
    inputTokens: 100,
    outputTokens: 20,
    costUsd: 0.0004,
    createdAt: new Date(start + minute * 60_000),
    ...extra,
  });

  beforeAll(async () => {
    await prisma.usageRecord.createMany({
      data: [
        // Seven of Alice's, two sharing one timestamp so the cursor must tie-break on id.
        ...[0, 1, 2, 3, 4, 5].map((minute) => row(alice, minute)),
        row(alice, 5, { provider: "anthropic", model: "claude-opus-5-5" }),
        row(alice, 6, {
          id: `detail-${tag}`,
          providerRequestId: "gen-1",
          latencyMs: 1500,
          finishReason: "stop",
        }),
        row(bob, 3, { id: `bob-row-${tag}` }),
        row(aliceElsewhere, 4, { id: `else-row-${tag}` }),
      ],
    });
  });

  afterAll(async () => {
    // Usage is financial history: the runtime login cannot delete it, the owner may.
    await prisma.usageRecord.deleteMany({
      where: { spaceId: { in: [space, otherSpace] } },
    });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  it("pages every own row exactly once, newest first, across a timestamp tie", async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await listUsageLogs(prisma, alice, { limit: 3, cursor });
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor ?? undefined;
      pages++;
    } while (cursor);
    expect(seen).toHaveLength(8);
    expect(new Set(seen).size).toBe(8);
    expect(pages).toBe(3);
    expect(seen[0]).toBe(`detail-${tag}`);
  });

  it("never returns another member's or another space's rows", async () => {
    const mine = await listUsageLogs(prisma, alice, { limit: 50 });
    expect(mine.items.map((item) => item.id)).not.toContain(`bob-row-${tag}`);
    expect(mine.items.map((item) => item.id)).not.toContain(`else-row-${tag}`);
    const bobs = await listUsageLogs(prisma, bob, { limit: 50 });
    expect(bobs.items.map((item) => item.id)).toEqual([`bob-row-${tag}`]);
    // Reading someone else's row by id is the same answer as a missing one.
    await expect(getUsageLogDetail(prisma, bob, `detail-${tag}`, {})).rejects.toThrow();
    await expect(getUsageLogDetail(prisma, aliceElsewhere, `detail-${tag}`, {})).rejects.toThrow();
  });

  it("filters by model and by date", async () => {
    const claude = await listUsageLogs(prisma, alice, {
      provider: "anthropic",
      model: "claude-opus-5-5",
    });
    expect(claude.items).toHaveLength(1);
    const recent = await listUsageLogs(prisma, alice, {
      from: new Date(start + 5 * 60_000).toISOString(),
    });
    expect(recent.items).toHaveLength(3);
  });

  it("answers an empty page for a member with no calls and rejects a forged cursor", async () => {
    expect(await listUsageLogs(prisma, nobody, {})).toEqual({ items: [], nextCursor: null });
    await expect(listUsageLogs(prisma, alice, { cursor: "garbage" })).rejects.toBeInstanceOf(
      UsageLogCursorError,
    );
  });

  it("returns the stored latency and finish reason in the detail", async () => {
    const detail = await getUsageLogDetail(prisma, alice, `detail-${tag}`, {});
    expect(detail).toMatchObject({
      providerRequestId: "gen-1",
      latencyMs: 1500,
      finishReason: "stop",
      upstream: null,
    });
  });
});
