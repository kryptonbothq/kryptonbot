// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { Actor } from "@krypton/contracts";
import type { PrismaClient, ThreadEvents } from "@krypton/db";
import {
  ensureMemberThread,
  IsolationError,
  isPrivateBot,
  safeIsSpaceOwner,
  visibleBotWhere,
} from "@krypton/db";

export type BotThreadDeps = {
  prisma: PrismaClient;
  events: ThreadEvents;
};

/** The person's chat with a bot: its shared chat, or their own while the bot is private. */
export async function requireBotThread(deps: BotThreadDeps, actor: Actor, botId: string) {
  const spaceOwner = await safeIsSpaceOwner(deps.prisma, actor);
  const bot = await deps.prisma.bot.findFirst({
    where: {
      id: botId,
      spaceId: actor.spaceId,
      AND: [visibleBotWhere(actor.userId, spaceOwner)],
    },
    include: { thread: true },
  });
  if (!bot) throw new IsolationError();
  if (!isPrivateBot(bot)) {
    if (!bot.thread) throw new IsolationError();
    return { bot, thread: bot.thread };
  }
  const threadId = await ensureMemberThread(deps.prisma, {
    spaceId: actor.spaceId,
    userId: actor.userId,
    botId: bot.id,
  });
  const thread = await deps.prisma.thread.findUnique({ where: { id: threadId } });
  if (!thread) throw new IsolationError();
  return { bot, thread };
}
