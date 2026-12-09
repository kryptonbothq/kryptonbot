// Krypton fork, November 2026 (owner 2026-11-05): this month's catalog app MCP calls for the
// Integrations pill. The open-source edition meters nothing, so the count is read from the tool
// call events already in the thread history: calls to tools of servers installed from the catalog
// (an install), made by the member's own bots in this space. Servers added by hand do not count.
// ponytail: an agent on the lazy tool catalog calls through the generic execute wrapper, whose event
// names no server, so those calls are not counted; add a per-call counter if exact totals matter.
import type { Prisma } from "@krypton/db";

/** The first moment of the current UTC month, like every monthly meter. */
export function utcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Tool call events this month whose tool belongs to one of `slugs`, minus the stand-in tool a
 * server that failed to start gets (`mcp__<slug>__unavailable`), which never reaches the server. */
export function catalogMcpCallsWhere(input: {
  spaceId: string;
  botIds: string[];
  slugs: string[];
  now: Date;
}): Prisma.EventWhereInput {
  return {
    spaceId: input.spaceId,
    botId: { in: input.botIds },
    type: "agent.tool.called",
    createdAt: { gte: utcMonthStart(input.now) },
    OR: input.slugs.map((slug) => ({
      payload: { path: ["name"], string_starts_with: `mcp__${slug}__` },
    })),
    NOT: {
      OR: input.slugs.map((slug) => ({
        payload: { path: ["name"], equals: `mcp__${slug}__unavailable` },
      })),
    },
  };
}

type CallsDb = {
  mcpServer: { findMany(args: Prisma.McpServerFindManyArgs): Promise<Array<{ slug: string }>> };
  bot: { findMany(args: Prisma.BotFindManyArgs): Promise<Array<{ id: string }>> };
  event: { count(args: { where: Prisma.EventWhereInput }): Promise<number> };
};

export async function catalogMcpCallsThisMonth(
  db: CallsDb,
  scope: { spaceId: string; userId: string; servers: Prisma.McpServerWhereInput },
  now = new Date(),
): Promise<number> {
  const [servers, bots] = await Promise.all([
    db.mcpServer.findMany({
      where: { AND: [scope.servers, { installId: { not: null } }] },
      select: { slug: true },
    }),
    db.bot.findMany({
      where: { spaceId: scope.spaceId, userId: scope.userId },
      select: { id: true },
    }),
  ]);
  const slugs = [...new Set(servers.map((server) => server.slug))];
  if (slugs.length === 0 || bots.length === 0) return 0;
  return db.event.count({
    where: catalogMcpCallsWhere({
      spaceId: scope.spaceId,
      botIds: bots.map((bot) => bot.id),
      slugs,
      now,
    }),
  });
}
