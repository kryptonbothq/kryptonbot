// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { createHash } from "node:crypto";
import type { ProductAnalytics } from "@krypton/adapter-kit";
import type { Actor, Bot } from "@krypton/contracts";
import { BOT_COLOR_LIST, FIRST_BOT_SPAWN_KEY } from "@krypton/contracts";
import { KRYPTON_CHIEF_NAME } from "@krypton/core";
import type { PrismaClient } from "@krypton/db";
import { BotCreationLockedError, personalOrganizationSlug, runAsSystem } from "@krypton/db";
import { bestEffort } from "@krypton/logging";

// A deletion keeps the bot id even after a rename, so a later login cannot resurrect it.
function kryptonId(actor: Actor) {
  return createHash("sha256")
    .update(JSON.stringify(["krypton", actor.spaceId, actor.userId]))
    .digest("hex")
    .slice(0, 32);
}

function kryptonInput(actor: Actor) {
  return {
    id: kryptonId(actor),
    name: KRYPTON_CHIEF_NAME, // Krypton fork: the first bot stays Chief, matched by the presets
    description: "",
    instructions: "",
    notifyOnFinish: true,
    color: BOT_COLOR_LIST.find((color) => color.id === "orange")!.hex,
    spawnKey: FIRST_BOT_SPAWN_KEY,
  } as const;
}

async function personalSpace(prisma: PrismaClient, actor: Actor) {
  return prisma.space.findFirst({
    where: {
      id: actor.spaceId,
      isDefault: true,
      createdByUserId: actor.userId,
      organization: { slug: personalOrganizationSlug(actor.userId) },
      pausedAt: null,
      deletingAt: null,
      memberships: { some: { userId: actor.userId } },
    },
    select: { id: true },
  });
}

type BotCreate = ReturnType<typeof kryptonInput>;

export type FirstBotDeps = {
  analytics?: ProductAnalytics;
  prisma: PrismaClient;
  /** Idempotent on spawnKey: a concurrent create of the same key returns the bot that won. */
  createBot: (actor: Actor, input: BotCreate) => Promise<Bot>;
  /** Starts a new bot's intro run, which asks what it is for when a model is set up. */
  introduce: (actor: Actor, bot: Bot) => Promise<void>;
  /** Posts the focus choice while the thread is still idle and no intro run asks instead. */
  promptFocus: (actor: Actor, botId: string) => Promise<void>;
};

/** Welcome a new account once. Existing accounts get Chief through space navigation. */
export async function ensureFirstBot(
  deps: FirstBotDeps,
  actor: Actor,
): Promise<{ botId: string | null }> {
  const botId =
    (await existingFirstBot(deps.prisma, actor)) ??
    (await createFirstBot(deps, actor)) ??
    // Another tab or device may have made Chief between the two reads, so its history is Chief.
    (await existingFirstBot(deps.prisma, actor));
  return { botId };
}

async function existingFirstBot(prisma: PrismaClient, actor: Actor): Promise<string | null> {
  const candidates = await prisma.bot.findMany({
    where: {
      spaceId: actor.spaceId,
      archivedAt: null,
      OR: [{ spawnKey: FIRST_BOT_SPAWN_KEY }, { name: KRYPTON_CHIEF_NAME }],
    },
    select: { id: true, spawnKey: true },
    orderBy: { createdAt: "asc" },
  });
  // A Chief made before the spawn key existed is matched by name.
  const found =
    candidates.find((bot) => bot.spawnKey === FIRST_BOT_SPAWN_KEY) ?? candidates.at(0) ?? null;
  return found?.id ?? null;
}

async function createFirstBot(deps: FirstBotDeps, actor: Actor): Promise<string | null> {
  if (await hasChatHistory(deps.prisma, actor)) return null;
  if (!(await personalSpace(deps.prisma, actor))) return null;
  let bot: Bot;
  try {
    bot = await deps.createBot(actor, kryptonInput(actor));
  } catch (error) {
    // The owner bars members from creating bots, so the invitee opens the Space as it is.
    if (error instanceof BotCreationLockedError) return null;
    throw error;
  }
  deps.analytics?.capture(
    actor.userId,
    { name: "primary_bot_created" },
    { id: bot.id, at: new Date() },
  );
  // Each runs at most once per thread, and in this order: the focus card waits for an intro run
  // that is already committed, so a concurrent call cannot leave both openers. A bot that is
  // only found is left as it is, since whoever created it greets it.
  await bestEffort("first bot intro run", deps.introduce(actor, bot));
  // A failed card leaves Chief usable; the person can type to it.
  await bestEffort("first bot focus prompt", deps.promptFocus(actor, bot.id));
  return bot.id;
}

/**
 * Whether the person has chatted before. Chief welcomes a new account, not a new Space: a chat in
 * any Space the person made means they have been here before, so a Space or organization they add
 * later starts empty.
 * A request sees only its own Space, so this one read looks past it, and only at
 * whether the person's own Spaces hold anything: ids, never content.
 */
export function hasChatHistory(prisma: PrismaClient, actor: Actor): Promise<boolean> {
  return runAsSystem("first bot checks the person's own Spaces for chats", async () => {
    const created = await prisma.space.findMany({
      // Still a member: a Space handed over when they left an organization is no longer theirs to
      // look into, even as a yes or no.
      where: { createdByUserId: actor.userId, memberships: { some: { userId: actor.userId } } },
      select: { id: true },
    });
    const where = {
      spaceId: { in: [actor.spaceId, ...created.map((space) => space.id)] },
    };
    const select = { id: true } as const;
    const found = await Promise.all([
      prisma.bot.findFirst({ where, select }),
      prisma.chatGroup.findFirst({ where, select }),
      prisma.botDeletion.findFirst({ where, select }),
    ]);
    return found.some(Boolean);
  });
}
