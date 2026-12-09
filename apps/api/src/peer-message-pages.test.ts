import type { Actor } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { RPCHandler } from "@orpc/server/fetch";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

type Row = {
  id: string;
  seq: number;
  threadId: string;
  role: string;
  botId: string;
  blocks: Record<string, unknown>[];
  createdAt: Date;
  runId: null;
  replyToMessageId: null;
  replyQuote: null;
};

function blocksFor(seq: number): Record<string, unknown>[] {
  if (seq % 5 === 0) return [{ kind: "text", text: `note ${seq}` }];
  if (seq % 7 === 0) {
    return [{ kind: "bot_message_sent", toBotId: "bot-3", toBotName: "Scout", text: `s ${seq}` }];
  }
  return seq % 2
    ? [{ kind: "bot_message_sent", toBotId: "bot-2", toBotName: "Dev", text: `t ${seq}` }]
    : [{ kind: "bot_message_received", fromBotId: "bot-2", fromBotName: "Dev", text: `f ${seq}` }];
}

/** 500 rows: every 5th is plain text, every 7th goes to another peer, the rest are the exchange. */
function thread(): Row[] {
  return Array.from({ length: 500 }, (_, index) => {
    const seq = index + 1;
    return {
      id: `message-${seq}`,
      seq,
      threadId: "thread-1",
      role: "bot",
      botId: "bot-1",
      blocks: blocksFor(seq),
      createdAt: new Date(Date.UTC(2026, 9, 1, 0, 0, seq)),
      runId: null,
      replyToMessageId: null,
      replyQuote: null,
    };
  });
}
const exchange = thread().filter((row) => row.seq % 5 !== 0 && row.seq % 7 !== 0);

type FindArgs = {
  where: {
    threadId: string;
    seq?: { lt?: number; gt?: number };
    OR?: { blocks: { array_contains: { kind: string }[] } }[];
  };
  orderBy: { seq: "asc" | "desc" };
  take: number;
};

function fixture() {
  const actor = {
    userId: "user-1",
    spaceId: "space-1",
    email: "fixture@example.test",
    isDeploymentOwner: false,
  } satisfies Actor;
  const bot = {
    id: "bot-1",
    userId: actor.userId,
    spaceId: actor.spaceId,
    archivedAt: null,
    thread: { id: "thread-1" },
    computer: null,
  };
  const rows = thread();
  const findBot = vi.fn(async ({ where }: { where: { id: string; spaceId: string } }) =>
    where.id === bot.id && where.spaceId === bot.spaceId ? bot : null,
  );
  // Mirrors Postgres: thread and seq bounds, jsonb containment on the plain `kind`, order, limit.
  const findMessages = vi.fn(async ({ where, orderBy, take }: FindArgs) => {
    const kinds = where.OR?.map((clause) => clause.blocks.array_contains[0]?.kind);
    const matched = rows.filter(
      (row) =>
        row.threadId === where.threadId &&
        (where.seq?.lt === undefined || row.seq < where.seq.lt) &&
        (where.seq?.gt === undefined || row.seq > where.seq.gt) &&
        (!kinds || row.blocks.some((block) => kinds.includes(block.kind as string))),
    );
    matched.sort((a, b) => (orderBy.seq === "asc" ? a.seq - b.seq : b.seq - a.seq));
    return matched.slice(0, take);
  });
  const prisma = {
    space: { findUnique: async () => ({ id: "space", pausedAt: null }) },
    bot: { findFirst: findBot },
    message: { findMany: findMessages },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(prisma)),
  };
  const deps = {
    prisma: prisma as unknown as PrismaClient,
    env: { webOrigin: "http://127.0.0.1", sandboxProvider: "fake", agentRuntime: "scripted" },
  } as RouterDeps;
  const handler = new RPCHandler(createRouter(deps));
  async function call(input: unknown, requestActor: Actor = actor) {
    const { response } = await handler.handle(
      new Request("http://127.0.0.1/rpc/threads/peerMessages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      }),
      { prefix: "/rpc", context: { actor: requestActor } },
    );
    return { status: response!.status, body: await response!.json() };
  }
  return { actor, call, findMessages };
}

const seqs = (body: { json: { messages: { seq: number }[] } }) =>
  body.json.messages.map((message) => message.seq);

describe("threads.peerMessages", () => {
  it("opens on the newest 50 of the exchange, oldest first, with the exchange total", async () => {
    const { call } = fixture();
    const result = await call({ botId: "bot-1", peerBotId: "bot-2" });
    expect(result.status).toBe(200);
    expect(seqs(result.body)).toEqual(exchange.slice(-50).map((row) => row.seq));
    expect(result.body.json.total).toBe(exchange.length);
    expect(result.body.json.olderCursor).toBe(exchange.at(-50)?.seq);
  });

  it("pages older with a stable cursor until the start of the exchange", async () => {
    const { call } = fixture();
    const first = await call({ botId: "bot-1", peerBotId: "bot-2" });
    let cursor: number | null = first.body.json.olderCursor;
    const loaded: number[] = [];
    while (cursor !== null) {
      const page = await call({ botId: "bot-1", peerBotId: "bot-2", before: cursor });
      expect(page.status).toBe(200);
      expect(page.body.json.total).toBeUndefined();
      expect(page.body.json.messages.length).toBeLessThanOrEqual(50);
      loaded.unshift(...seqs(page.body));
      cursor = page.body.json.olderCursor;
    }
    expect(loaded).toEqual(exchange.slice(0, -50).map((row) => row.seq));
  });

  it("returns only rows after the newest one shown for live polls", async () => {
    const { call } = fixture();
    const result = await call({ botId: "bot-1", peerBotId: "bot-2", after: 490 });
    expect(seqs(result.body)).toEqual(
      exchange.filter((row) => row.seq > 490).map((row) => row.seq),
    );
    expect(result.body.json.olderCursor).toBeNull();
    expect(result.body.json.total).toBeUndefined();
  });

  it("filters to the requested peer and skips non-peer rows in SQL", async () => {
    const { call, findMessages } = fixture();
    const result = await call({ botId: "bot-1", peerBotId: "bot-3", limit: 100 });
    expect(seqs(result.body)).toEqual(
      thread()
        .filter((row) => row.seq % 7 === 0 && row.seq % 5 !== 0)
        .map((row) => row.seq),
    );
    expect(result.body.json.total).toBe(result.body.json.messages.length);
    expect(findMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          threadId: "thread-1",
          OR: [
            { blocks: { array_contains: [{ kind: "bot_message_sent" }] } },
            { blocks: { array_contains: [{ kind: "bot_message_received" }] } },
          ],
        }),
      }),
    );
  });

  it("honours limit, caps it at 100, and rejects before with after", async () => {
    const { call } = fixture();
    const small = await call({ botId: "bot-1", peerBotId: "bot-2", before: 400, limit: 10 });
    expect(small.body.json.messages).toHaveLength(10);
    expect(seqs(small.body).every((seq) => seq < 400)).toBe(true);
    for (const input of [{ limit: 101 }, { limit: 0 }, { before: 10, after: 5 }]) {
      expect((await call({ botId: "bot-1", peerBotId: "bot-2", ...input })).status).toBe(400);
    }
  });

  it("stops scanning once an older page is full", async () => {
    const { call, findMessages } = fixture();
    await call({ botId: "bot-1", peerBotId: "bot-2", before: 450 });
    expect(findMessages).toHaveBeenCalledTimes(1);
  });

  it("keeps space isolation before any message read", async () => {
    const { actor, call, findMessages } = fixture();
    const input = { botId: "bot-1", peerBotId: "bot-2" };
    // Bots belong to the Space, so a member of the same Space may read them; another Space may not.
    expect((await call(input, { ...actor, spaceId: "other-space" })).status).toBe(403);
    expect(findMessages).not.toHaveBeenCalled();
  });
});
