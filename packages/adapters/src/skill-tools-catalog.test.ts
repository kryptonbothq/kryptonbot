// Krypton fork, October 2026: catalog skills reach a bot only when attached.
import { describe, expect, it, vi } from "vitest";
import { listAgentSkillRecords, skillCatalogFromTool, skillReadFromTool } from "./tools/skill-tools.js";

const fixture = vi.hoisted(() => [
  {
    slug: "frontend-design",
    name: "frontend-design",
    description: "Distinctive frontend design.",
    category: "design",
    license: "Apache-2.0",
    sourceRepo: "anthropics/skills",
    sourcePath: "skills/frontend-design",
    commit: "x",
    hasSupportFiles: false,
    content:
      "---\nname: frontend-design\ndescription: Distinctive frontend design.\n---\n\nDesign.\n",
  },
]);

vi.mock("./skill-catalog.js", () => ({
  listCatalogSkills: () => fixture,
  findCatalogSkill: (key: string) =>
    fixture.find((skill) => skill.slug === key.trim().toLowerCase()),
}));

type Row = { spaceId: string; userId: string; botId: string; slug: string };
type BotWhere = {
  spaceId: string;
  userId: string;
  id?: string;
  name?: { equals: string };
};

const BOTS = [
  { id: "bot-chief", name: "Chief", spaceId: "s1", userId: "u1" },
  { id: "bot-dev", name: "Developer", spaceId: "s1", userId: "u1" },
  { id: "bot-other", name: "Other", spaceId: "s2", userId: "u1" },
];

function makePrisma(
  rows: Row[] = [],
  bots = BOTS,
  userSkills: Array<{ id: string; name: string }> = [],
) {
  const store = [...rows];
  const inScope = (bot: (typeof BOTS)[number], where: BotWhere) =>
    bot.spaceId === where.spaceId && bot.userId === where.userId;
  const pick = (bot: (typeof BOTS)[number]) => ({ id: bot.id, name: bot.name });
  const matches = (row: Row, where: Partial<Row>) =>
    Object.entries(where).every(([key, value]) => row[key as keyof Row] === value);
  return {
    store,
    space: {
      findFirst: vi.fn(async () => ({
        organizationId: "org-1",
        organization: { members: [{ id: "m1" }], allowPersonalPlugins: true },
      })),
    },
    agentSkill: {
      findMany: vi.fn(async () =>
        userSkills.map((skill) => ({
          ...skill,
          description: `About ${skill.name}`,
          content: `---\nname: ${skill.name}\ndescription: About ${skill.name}\n---\n`,
          source: "user",
        })),
      ),
    },
    bot: {
      findFirst: vi.fn(async ({ where }: { where: BotWhere }) => {
        const bot = bots.find((row) => inScope(row, where) && row.id === where.id);
        return bot ? pick(bot) : null;
      }),
      findMany: vi.fn(async ({ where }: { where: BotWhere }) =>
        bots
          .filter(
            (row) =>
              inScope(row, where) && row.name.toLowerCase() === where.name?.equals.toLowerCase(),
          )
          .map(pick),
      ),
    },
    botCatalogSkill: {
      findMany: vi.fn(async ({ where }: { where: Partial<Row> & { bot?: unknown } }) => {
        const { bot: _archivedFilter, ...plain } = where;
        return store
          .filter((row) => matches(row, plain))
          .map((row) => ({
            slug: row.slug,
            bot: pick(bots.find((bot) => bot.id === row.botId)!),
          }));
      }),
      upsert: vi.fn(async ({ create }: { create: Row }) => {
        if (!store.some((row) => row.botId === create.botId && row.slug === create.slug)) {
          store.push(create);
        }
        return create;
      }),
      deleteMany: vi.fn(async ({ where }: { where: Partial<Row> }) => {
        const before = store.length;
        for (let i = store.length - 1; i >= 0; i--) {
          if (matches(store[i]!, where)) store.splice(i, 1);
        }
        return { count: before - store.length };
      }),
    },
  };
}

const owner = { spaceId: "s1", userId: "u1", botId: "bot-chief" };

describe("catalog skills per bot", () => {
  it("adds no catalog skill to a bot until one is attached", async () => {
    const records = await listAgentSkillRecords(makePrisma() as never, owner);
    expect(records.some((record) => record.name === "frontend-design")).toBe(false);
  });

  it("leaves skill lists without a bot exactly as before", async () => {
    const prisma = makePrisma([
      { spaceId: "s1", userId: "u1", botId: "bot-dev", slug: "frontend-design" },
    ]);
    const records = await listAgentSkillRecords(prisma as never, { spaceId: "s1", userId: "u1" });
    expect(records.some((record) => record.name === "frontend-design")).toBe(false);
    expect(prisma.botCatalogSkill.findMany).not.toHaveBeenCalled();
  });

  it("keeps the usual skills when attachments cannot load", async () => {
    const prisma = makePrisma();
    prisma.botCatalogSkill.findMany.mockRejectedValueOnce(new Error("db down"));
    const records = await listAgentSkillRecords(prisma as never, owner);
    expect(records.some((record) => record.name === "Grill Me")).toBe(true);
  });

  it("shows an attached skill only to its bot, read-only", async () => {
    const prisma = makePrisma([
      { spaceId: "s1", userId: "u1", botId: "bot-dev", slug: "frontend-design" },
    ]);
    const devOwner = { ...owner, botId: "bot-dev" };

    const dev = await listAgentSkillRecords(prisma as never, devOwner);
    const chief = await listAgentSkillRecords(prisma as never, owner);

    expect(dev.find((record) => record.name === "frontend-design")).toMatchObject({
      id: "catalog:frontend-design",
      source: "builtin",
      readOnly: true,
    });
    expect(chief.some((record) => record.name === "frontend-design")).toBe(false);
    await expect(
      skillReadFromTool(prisma as never, devOwner, { name: "frontend-design" }),
    ).resolves.toMatchObject({ name: "frontend-design", readOnly: true });
  });

  it("lists the catalog with the bots each skill is attached to", async () => {
    const prisma = makePrisma([
      { spaceId: "s1", userId: "u1", botId: "bot-dev", slug: "frontend-design" },
    ]);
    await expect(skillCatalogFromTool(prisma as never, owner, {})).resolves.toEqual({
      skills: [
        {
          name: "frontend-design",
          description: "Distinctive frontend design.",
          category: "design",
          license: "Apache-2.0",
          attachedTo: [{ id: "bot-dev", name: "Developer" }],
        },
      ],
    });
  });

  it("attaches to a named bot and detaches again", async () => {
    const prisma = makePrisma();

    await expect(
      skillCatalogFromTool(prisma as never, owner, {
        action: "attach",
        name: "frontend-design",
        bot: "developer",
      }),
    ).resolves.toEqual({ ok: true, skill: "frontend-design", bot: "Developer", attached: true });
    expect(prisma.store).toEqual([
      { spaceId: "s1", userId: "u1", botId: "bot-dev", slug: "frontend-design" },
    ]);

    await skillCatalogFromTool(prisma as never, owner, {
      action: "detach",
      name: "frontend-design",
      bot: "Developer",
    });
    expect(prisma.store).toEqual([]);
  });

  it("refuses a bot name shared by several bots and accepts the id", async () => {
    const twin = { id: "bot-dev-2", name: "developer", spaceId: "s1", userId: "u1" };
    const prisma = makePrisma([], [...BOTS, twin]);
    const attach = (bot: string) =>
      skillCatalogFromTool(prisma as never, owner, {
        action: "attach",
        name: "frontend-design",
        bot,
      });

    await expect(attach("Developer")).resolves.toEqual({
      error: "Several bots are named Developer; pass one id: bot-dev, bot-dev-2",
    });
    expect(prisma.store).toEqual([]);
    await expect(attach("bot-dev-2")).resolves.toMatchObject({ ok: true, bot: "developer" });
  });

  it("keeps the user skills ahead of attached ones, and a user skill wins a shared name", async () => {
    const attached: Row[] = [
      { spaceId: "s1", userId: "u1", botId: "bot-chief", slug: "frontend-design" },
    ];
    const mine = makePrisma(attached, BOTS, [{ id: "u-1", name: "zz-mine" }]);
    const names = (await listAgentSkillRecords(mine as never, owner)).map((skill) => skill.name);
    expect(names.indexOf("zz-mine")).toBeLessThan(names.indexOf("frontend-design"));

    const shadowed = makePrisma(attached, BOTS, [{ id: "u-2", name: "frontend-design" }]);
    const records = await listAgentSkillRecords(shadowed as never, owner);
    expect(records.filter((skill) => skill.name === "frontend-design")).toEqual([
      expect.objectContaining({ id: "u-2", source: "user" }),
    ]);
  });

  it("attaches to the calling bot by default", async () => {
    const prisma = makePrisma();
    await skillCatalogFromTool(prisma as never, owner, {
      action: "attach",
      name: "frontend-design",
    });
    expect(prisma.store[0]).toMatchObject({ botId: "bot-chief" });
  });

  it("refuses unknown skills, bots in other spaces and unknown actions", async () => {
    const prisma = makePrisma();
    await expect(
      skillCatalogFromTool(prisma as never, owner, { action: "attach", name: "nope" }),
    ).resolves.toMatchObject({ error: expect.stringContaining("No catalog skill") });
    await expect(
      skillCatalogFromTool(prisma as never, owner, {
        action: "attach",
        name: "frontend-design",
        bot: "Other",
      }),
    ).resolves.toMatchObject({ error: "No bot with that name in this space." });
    await expect(
      skillCatalogFromTool(prisma as never, owner, { action: "delete", name: "frontend-design" }),
    ).resolves.toMatchObject({ error: expect.stringContaining("action must be") });
    expect(prisma.store).toEqual([]);
  });
});
