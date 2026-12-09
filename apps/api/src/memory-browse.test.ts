// Krypton fork, October 2026: the Memories page stays inside the actor's Space and bots.
import type { SemanticMemoryBrowser } from "@krypton/adapter-kit";
import type { Actor } from "@krypton/contracts";
import { IsolationError } from "@krypton/db";
import { ORPCError } from "@orpc/server";
import { describe, expect, it, vi } from "vitest";
import {
  type MemoryBrowseDeps,
  memoryBrowseChange,
  memoryBrowseCounts,
  memoryBrowseList,
} from "./memory-browse.js";

const actor: Actor = { userId: "u1", spaceId: "s1", email: "a@b.com", isDeploymentOwner: false };

type BotWhere = { id?: string; spaceId: string; userId: string; archivedAt: null };
const BOTS = [
  { id: "bot-a", name: "Chief", spaceId: "s1", userId: "u1", archivedAt: null },
  { id: "bot-b", name: "Writer", spaceId: "s1", userId: "u1", archivedAt: null },
  { id: "bot-other-user", name: "Theirs", spaceId: "s1", userId: "u2", archivedAt: null },
  { id: "bot-other-space", name: "Elsewhere", spaceId: "s2", userId: "u1", archivedAt: null },
];

function fakeBrowser() {
  return {
    count: vi.fn(async (target: Parameters<SemanticMemoryBrowser["count"]>[0]) =>
      target.kind === "bot" && target.botId === "bot-b"
        ? { ok: false as const, error: "down" }
        : { ok: true as const, value: target.kind === "shared" ? 7 : 3 },
    ),
    list: vi.fn(async () => ({
      ok: true as const,
      value: { entries: [{ id: "m-1", memory: "Fact." }], page: 1, totalPages: 1, total: 1 },
    })),
    add: vi.fn(async () => ({ ok: true as const, value: undefined })),
    update: vi.fn(async () => ({ ok: false as const, error: "Memory not found." })),
    remove: vi.fn(async () => ({ ok: true as const, value: undefined })),
  };
}

function makeDeps(options: { role?: string; browsable?: boolean } = {}) {
  const browser = fakeBrowser();
  const inScope = (bot: (typeof BOTS)[number], where: BotWhere) =>
    bot.spaceId === where.spaceId && bot.userId === where.userId && bot.archivedAt === null;
  const resolve = vi.fn(async (spaceId: string) =>
    spaceId === "s1"
      ? {
          provider: options.browsable === false ? {} : { browse: browser },
          defaultScope: "isolated",
        }
      : null,
  );
  const deps = {
    prisma: {
      bot: {
        findFirst: vi.fn(async ({ where }: { where: BotWhere }) => {
          const bot = BOTS.find((row) => inScope(row, where) && row.id === where.id);
          return bot ? { id: bot.id } : null;
        }),
        findMany: vi.fn(async ({ where }: { where: BotWhere }) =>
          BOTS.filter((row) => inScope(row, where)).map(({ id, name }) => ({ id, name })),
        ),
      },
      spaceMember: {
        findUnique: vi.fn(async () => (options.role ? { role: options.role } : null)),
      },
    },
    memoryProviders: { resolve },
  };
  return { deps: deps as unknown as MemoryBrowseDeps, browser, resolve };
}

describe("memory browse", () => {
  it("counts the actor's own bots and, for an owner, the shared memory", async () => {
    const { deps, browser } = makeDeps({ role: "member,owner" });

    await expect(memoryBrowseCounts(deps, actor)).resolves.toEqual({
      available: true,
      canOpenShared: true,
      shared: 7,
      bots: [
        { botId: "bot-a", name: "Chief", count: 3 },
        { botId: "bot-b", name: "Writer", count: null },
      ],
    });
    expect(browser.count).toHaveBeenCalledTimes(3);
  });

  it("hides shared memory from members and refuses it on every route", async () => {
    const { deps, browser } = makeDeps({ role: "member" });
    await expect(memoryBrowseCounts(deps, actor)).resolves.toMatchObject({
      canOpenShared: false,
      shared: null,
    });
    expect(browser.count).not.toHaveBeenCalledWith({ kind: "shared" }, expect.anything());

    const target = { kind: "shared" } as const;
    for (const call of [
      () => memoryBrowseList(deps, actor, { target, page: 1 }),
      () => memoryBrowseChange(deps, actor, { action: "add", target, content: "x" }),
      () => memoryBrowseChange(deps, actor, { action: "remove", target, id: "m-1" }),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(browser.list).not.toHaveBeenCalled();
    expect(browser.add).not.toHaveBeenCalled();
    expect(browser.remove).not.toHaveBeenCalled();
  });

  it("refuses another user's bot and a bot in another Space before reaching the provider", async () => {
    const { deps, browser, resolve } = makeDeps({ role: "owner" });

    for (const botId of ["bot-other-user", "bot-other-space", "missing"]) {
      const target = { kind: "bot", botId } as const;
      await expect(memoryBrowseList(deps, actor, { target, page: 1 })).rejects.toBeInstanceOf(
        IsolationError,
      );
      await expect(
        memoryBrowseChange(deps, actor, { action: "remove", target, id: "m-1" }),
      ).rejects.toBeInstanceOf(IsolationError);
    }
    expect(browser.list).not.toHaveBeenCalled();
    expect(browser.remove).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });

  it("lists a page of twenty with the trimmed query", async () => {
    const { deps, browser } = makeDeps();

    await memoryBrowseList(deps, actor, {
      target: { kind: "bot", botId: "bot-a" },
      page: 2,
      query: "  deploys ",
    });

    expect(browser.list).toHaveBeenCalledWith(
      { target: { kind: "bot", botId: "bot-a" }, page: 2, limit: 20, query: "deploys" },
      expect.objectContaining({ spaceId: "s1", userId: "u1" }),
    );
  });

  it("reports a missing memory, and hides provider details behind a fixed message", async () => {
    const { deps, browser } = makeDeps();
    const target = { kind: "bot", botId: "bot-a" } as const;

    const missing = await memoryBrowseChange(deps, actor, {
      action: "update",
      target,
      id: "m-1",
      content: "New text.",
    }).catch((caught: unknown) => caught);
    expect(missing).toBeInstanceOf(ORPCError);
    expect(missing).toMatchObject({
      code: "NOT_FOUND",
      message: "That memory is gone. Refresh the list.",
    });

    browser.add.mockResolvedValueOnce({
      ok: false as const,
      error: "Supermemory is unreachable: connect ECONNREFUSED supermemory:6767",
    } as never);
    const down = await memoryBrowseChange(deps, actor, {
      action: "add",
      target,
      content: "Fact.",
    }).catch((caught: unknown) => caught);
    expect(down).toMatchObject({
      code: "BAD_GATEWAY",
      message: "The memory provider did not answer. Try again.",
    });
    expect(JSON.stringify(down)).not.toContain("supermemory:6767");
  });

  it("reports no browsing when the provider cannot list memories", async () => {
    const { deps } = makeDeps({ role: "owner", browsable: false });

    await expect(memoryBrowseCounts(deps, actor)).resolves.toEqual({
      available: false,
      canOpenShared: true,
      shared: null,
      bots: [
        { botId: "bot-a", name: "Chief", count: null },
        { botId: "bot-b", name: "Writer", count: null },
      ],
    });
    await expect(
      memoryBrowseList(deps, actor, { target: { kind: "bot", botId: "bot-a" }, page: 1 }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});
