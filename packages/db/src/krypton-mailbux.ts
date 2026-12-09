// Krypton fork, October 2026: Mailbux (JMAP, app password) hooks.
// November 2026: also the Mailbux Management API row.
import {
  KRYPTON_MAILBUX_MANAGEMENT_SLUG,
  KRYPTON_MAILBUX_SLUG,
  kryptonMailbuxManagementRow,
  kryptonMailbuxRow,
} from "@krypton/contracts";
import { getLogger } from "@krypton/logging";
import type { PrismaClient } from "./database/client.js";
import type { BotMcpServer, McpServer } from "./generated/prisma/client.js";

/** A member's own Mailbux row as an implicit bot assignment. */
export type KryptonMailbuxAssignment = BotMcpServer & { server: McpServer };

/** A short reason for a log line. */
export function kryptonErrorReason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Mailbux and the Mailbux Management API are on by default. KRYPTON_MAILBUX_ENABLED=false
 * switches both off.
 */
export function kryptonMailboxEnabled(): boolean {
  return process.env.KRYPTON_MAILBUX_ENABLED !== "false";
}

/**
 * Hook: the MCP connector's private-endpoint check. Only the provisioned Mailbux or Mailbux
 * Management row (exact slug and gateway endpoint) may reach the internal Mailbux gateway.
 */
export function kryptonMailbuxPrivateEndpoint(server: {
  slug: string;
  endpoint: string | null;
}): boolean {
  return (
    kryptonMailboxEnabled() && (kryptonMailbuxRow(server) || kryptonMailbuxManagementRow(server))
  );
}

type Context = { spaceId: string; userId: string; botId?: string | null };

/** The run owner's own row with this slug, as an implicit assignment; null when there is none. */
async function ownRowAssignment(
  db: Pick<PrismaClient, "mcpServer">,
  context: Context,
  slug: string,
  isRow: (server: { slug: string; endpoint: string | null }) => boolean,
): Promise<KryptonMailbuxAssignment | null> {
  if (!kryptonMailboxEnabled() || !context.botId) return null;
  try {
    const rows = await db.mcpServer.findMany({
      where: { spaceId: context.spaceId, userId: context.userId, slug, enabled: true },
      orderBy: { createdAt: "asc" },
    });
    const server = rows.find(
      (row) => row.spaceId === context.spaceId && row.userId === context.userId && isRow(row),
    );
    if (!server) return null;
    return {
      id: `${slug}:${server.id}`,
      spaceId: context.spaceId,
      botId: context.botId,
      serverId: server.id,
      userId: context.userId,
      allowAllTools: true,
      allowedTools: [],
      createdAt: server.createdAt,
      updatedAt: server.updatedAt,
      server,
    };
  } catch (error) {
    // A catalog failure must never take a bot's other tools down with it.
    getLogger().warn("krypton mailbux row unavailable", { reason: kryptonErrorReason(error) });
    return null;
  }
}

/**
 * Hook: the run owner's own Mailbux row (the mailboxes that member connected) reaches that
 * member's bots in the space; another member's bots and MCP key never see it. Every call still
 * goes through the email consent. Null with Mailbux switched off.
 */
export const kryptonMailbuxSpaceAssignment = (
  db: Pick<PrismaClient, "mcpServer">,
  context: Context,
) => ownRowAssignment(db, context, KRYPTON_MAILBUX_SLUG, kryptonMailbuxRow);

/** Hook: the same for the member's own Mailbux Management API row (their management token). */
export const kryptonMailbuxManagementSpaceAssignment = (
  db: Pick<PrismaClient, "mcpServer">,
  context: Context,
) => ownRowAssignment(db, context, KRYPTON_MAILBUX_MANAGEMENT_SLUG, kryptonMailbuxManagementRow);
