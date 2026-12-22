// Krypton fork, November 2026: a marketplace team's bots are filed in the team's sidebar section,
// follow teammates into a renamed section, and an archived member comes back when asked again.
import type { PrismaClient } from "@krypton/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const repos = vi.hoisted(() => ({
  createBot: vi.fn(),
  createBotSection: vi.fn(),
}));
const restore = vi.hoisted(() => vi.fn());
vi.mock("@krypton/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@krypton/db")>()),
  createRepos: () => repos,
  restoreBotUnderComputerQuota: restore,
}));

const { spawnBot } = await import("./bots/child-bots.js");

const bot = { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() };
const deps = {
  prisma: { bot } as unknown as PrismaClient,
  jobs: { enqueue: vi.fn() } as never,
};
const spawnedBy = { id: "chief-1", name: "Chief", spaceId: "space-1", userId: "user-1" };

describe("team bot section", () => {
  beforeEach(() => {
    repos.createBot.mockReset().mockImplementation(async (_actor, input) => {
      await input.seed?.(undefined, "bot-1");
      return { id: "bot-1", name: "Developer 3", threadId: "t-1" };
    });
    repos.createBotSection.mockReset().mockResolvedValue({ id: "section-1" });
    bot.findUnique.mockReset();
    bot.findFirst.mockReset().mockResolvedValue(null);
    bot.update.mockReset().mockResolvedValue({});
    restore.mockReset().mockResolvedValue(undefined);
  });

  it("files a team member in the team's section, created once per user", async () => {
    const result = await spawnBot(deps, {
      spawnedBy,
      runId: "run-1",
      spawnKey: "krypton:preset:mid-dev-team-dev-3",
      name: "Developer 3",
    });
    expect(result).toMatchObject({ ok: true, botId: "bot-1" });
    expect(repos.createBotSection).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1", spaceId: "space-1" }),
      { botId: "bot-1", name: "Mid Dev Team" },
    );
  });

  it("follows teammates into the section the user renamed", async () => {
    bot.findFirst.mockResolvedValue({ sectionId: "renamed-1" });
    await spawnBot(deps, {
      spawnedBy,
      runId: "run-1",
      spawnKey: "krypton:preset:mid-dev-team-qa-2",
      name: "QA tester 2",
    });
    expect(bot.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: "user-1",
          spawnKey: { in: expect.arrayContaining(["krypton:preset:mid-dev-team-dev-1"]) },
        }),
      }),
    );
    expect(bot.update).toHaveBeenCalledWith({
      where: { id: "bot-1" },
      data: { sectionId: "renamed-1" },
    });
    expect(repos.createBotSection).not.toHaveBeenCalled();
  });

  it("leaves other bots where they are, and a section failure never fails the spawn", async () => {
    await spawnBot(deps, {
      spawnedBy,
      runId: "run-1",
      spawnKey: "krypton:preset:researcher",
      name: "Researcher",
    });
    expect(repos.createBotSection).not.toHaveBeenCalled();

    repos.createBotSection.mockRejectedValueOnce(new Error("db down"));
    const result = await spawnBot(deps, {
      spawnedBy,
      runId: "run-1",
      spawnKey: "krypton:preset:dev-team-qa-1",
      name: "QA tester 1",
    });
    expect(result).toMatchObject({ ok: true, botId: "bot-1" });
  });

  it("brings back an archived team member and files it again", async () => {
    repos.createBot.mockRejectedValue(new Error("unique spawn key"));
    bot.findUnique.mockResolvedValue({
      id: "old-1",
      name: "Developer 2",
      archivedAt: new Date(),
      computerId: "computer-1",
      thread: { id: "t-old" },
    });
    const result = await spawnBot(deps, {
      spawnedBy,
      runId: "run-1",
      spawnKey: "krypton:preset:dev-team-dev-2",
      name: "Developer 2",
    });
    expect(restore).toHaveBeenCalledWith(deps.prisma, {
      userId: "user-1",
      botId: "old-1",
      computerId: "computer-1",
    });
    expect(result).toMatchObject({ ok: true, botId: "old-1" });
    expect(result).not.toHaveProperty("duplicate");
    expect(repos.createBotSection).toHaveBeenCalledWith(expect.anything(), {
      botId: "old-1",
      name: "Development Team",
    });

    restore.mockRejectedValueOnce(new Error("computer limit"));
    expect(
      await spawnBot(deps, {
        spawnedBy,
        runId: "run-1",
        spawnKey: "krypton:preset:dev-team-dev-2",
        name: "Developer 2",
      }),
    ).toEqual({ error: "Developer 2 is archived and could not be restored." });
  });

  it("a live team member asked for again is a plain duplicate", async () => {
    repos.createBot.mockRejectedValue(new Error("unique spawn key"));
    bot.findUnique.mockResolvedValue({
      id: "live-1",
      name: "Developer 2",
      archivedAt: null,
      computerId: "computer-1",
      thread: { id: "t-live" },
    });
    const result = await spawnBot(deps, {
      spawnedBy,
      runId: "run-1",
      spawnKey: "krypton:preset:dev-team-dev-2",
      name: "Developer 2",
    });
    expect(result).toMatchObject({ duplicate: true, botId: "live-1" });
    expect(restore).not.toHaveBeenCalled();
    expect(repos.createBotSection).not.toHaveBeenCalled();
  });
});
