// Krypton fork, 2026-11-03: more than one account of the same remote connector (a second Stripe,
// a second Notion...). Each account is its own server row with its own sign-in or key and its own
// bots; it joins the app's plugin install and spaces, so removing one account never touches the
// others and removing the app removes all of them. An account carries its name in `description`
// ("Account: <name>"), which the bot also reads on every tool of that account.
import { randomBytes } from "node:crypto";
import type { Actor, McpServerConfigInput } from "@krypton/contracts";
import { MCP_ACCOUNT_PREFIX, mcpAccountLabel } from "@krypton/contracts";
import type { Prisma, PrismaClient } from "@krypton/db";
import { runAsSystemInTransaction } from "@krypton/db";
import { ORPCError } from "@orpc/server";
import { serverAvailability } from "./spaces/name-claims.js";

/** Accounts of one connector per person; a safety net, far above real use. */
export const MAX_ACCOUNTS_PER_CONNECTOR = 10;

type Source = {
  id: string;
  spaceId: string;
  userId: string;
  slug: string;
  name: string;
  description: string;
  transport: string;
  endpoint: string | null;
  headers: unknown;
  installId: string | null;
  allSpaces: boolean;
};

const HEX_SUFFIX = /-[0-9a-f]{12}$/;

/** "stripe-0123456789ab" -> "stripe": the part the plan gate and meter recognise the app by. */
export function accountSlug(sourceSlug: string): string {
  const base = sourceSlug.replace(HEX_SUFFIX, "").slice(0, 48);
  return `${base}-${randomBytes(6).toString("hex")}`;
}

/** "stripe: Main" -> "stripe: ", so the account list can show the account part alone. */
export function accountNamePrefix(name: string): string {
  const at = name.indexOf(": ");
  return at > 0 ? name.slice(0, at + 2) : `${name}: `;
}

/** What the first account is called until the person names it. */
export function firstAccountLabel(source: Pick<Source, "name">): string {
  const prefix = accountNamePrefix(source.name);
  const rest = source.name.startsWith(prefix) ? source.name.slice(prefix.length) : "";
  return rest && rest.toLowerCase() !== prefix.slice(0, -2).toLowerCase() ? rest : "Account 1";
}

/** A row's account name as the list shows it: its label, else the part of its name after "app: ". */
function effectiveLabel(row: { name: string; description: string }): string {
  return (mcpAccountLabel(row.description) ?? firstAccountLabel(row)).toLowerCase();
}

/** Only the stock plugin text or nothing is safe to replace with an account label. */
function descriptionIsStock(description: string): boolean {
  return !description.trim() || description.startsWith("Installed from plugin ");
}

function headerKeys(source: Pick<Source, "headers">): string[] {
  const value = source.headers;
  return value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value) : [];
}

export type AddAccountDeps = {
  prisma: PrismaClient;
  /** Encrypts the new account's key, when the connector takes one (mcp-servers.ts prepare). */
  prepare: (
    actor: Actor,
    input: McpServerConfigInput,
  ) => Promise<{ id: string; ciphertext: string } | null>;
};

/** A member's own row; an organization's server (no Space, no owner) is never an account source. */
export function memberSource<Row extends { spaceId: string | null; userId: string | null }>(
  row: Row | null,
) {
  return row?.spaceId && row.userId ? { ...row, spaceId: row.spaceId, userId: row.userId } : null;
}

/** Everything an account is for: where the row sits, which key names it needs. Pure check. */
export function accountSource(source: Source | null, actor: Pick<Actor, "userId">): Source {
  // A teammate's sign-in is theirs: an account is only ever added beside the caller's own.
  if (!source || source.userId !== actor.userId)
    throw new ORPCError("NOT_FOUND", { message: "Server not found" });
  if ((source.transport !== "streamable_http" && source.transport !== "sse") || !source.endpoint)
    throw new ORPCError("BAD_REQUEST", { message: "Only remote servers can have more accounts" });
  return source;
}

export async function addMcpAccount(
  deps: AddAccountDeps,
  actor: Actor,
  source: Source | null,
  input: { label: string; headers?: Record<string, string> },
) {
  const from = accountSource(source, actor);
  const keys = headerKeys(from);
  const given = input.headers ?? {};
  // A connector that takes a key needs the new account's own value for every header it sends.
  if (keys.length) {
    const missing = keys.filter((key) => !given[key]?.trim());
    if (missing.length)
      throw new ORPCError("BAD_REQUEST", {
        message: `Enter this account's ${missing.join(", ")}.`,
      });
  }
  const label = input.label.trim();
  const slug = accountSlug(from.slug);
  const prefix = accountNamePrefix(from.name);
  const config: McpServerConfigInput = {
    transport: from.transport as "streamable_http" | "sse",
    endpoint: from.endpoint!,
    slug,
    name: `${prefix}${label}`.slice(0, 120),
    description: `${MCP_ACCOUNT_PREFIX}${label}`,
    enabled: true,
    headers: keys.length ? Object.fromEntries(keys.map((key) => [key, given[key]!])) : {},
  };
  const stored = await deps.prepare(actor, config);
  const created = await deps.prisma.$transaction(async (tx) => {
    // One lock per person, so two quick adds can neither pass the limit nor reuse a name.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp-accounts:${actor.userId}`}, 0))`;
    return runAsSystemInTransaction(tx, "add an account beside the owner's connector", async () => {
      const siblings = await tx.mcpServer.findMany({
        where: { userId: actor.userId, endpoint: from.endpoint },
        select: { id: true, name: true, description: true },
      });
      if (siblings.length >= MAX_ACCOUNTS_PER_CONNECTOR)
        throw new ORPCError("BAD_REQUEST", { message: "This app has the most accounts it can." });
      if (siblings.some((row) => effectiveLabel(row) === label.toLowerCase()))
        throw new ORPCError("CONFLICT", { message: "You already have an account with that name." });
      const where = await serverAvailability(tx, from);
      // Available beyond one Space: the secret is the account's, so every such Space reads it.
      const secretSpace = where.allSpaces || where.spaceIds.length > 1 ? null : from.spaceId;
      if (stored)
        await tx.secret.create({
          data: {
            id: stored.id,
            userId: actor.userId,
            spaceId: secretSpace,
            kind: "mcp",
            ciphertext: stored.ciphertext,
          },
        });
      const row = await tx.mcpServer.create({
        data: {
          spaceId: from.spaceId,
          userId: actor.userId,
          allSpaces: from.allSpaces,
          installId: from.installId,
          slug,
          name: config.name,
          description: config.description,
          transport: from.transport,
          endpoint: from.endpoint,
          args: [],
          env: {},
          headers: Object.fromEntries(keys.map((key) => [key, true])),
          secretId: stored?.id,
          enabled: true,
        },
      });
      await tx.mcpServerSpace.createMany({
        data: where.spaceIds
          .filter((spaceId) => spaceId !== from.spaceId)
          .map((spaceId) => ({ serverId: row.id, spaceId, userId: actor.userId })),
      });
      // The first account takes a name too, so the bot can tell the two apart.
      // A description the person wrote themselves is kept.
      if (
        !from.description.startsWith(MCP_ACCOUNT_PREFIX) &&
        descriptionIsStock(from.description)
      ) {
        const first = firstAccountLabel(from);
        await tx.mcpServer.update({
          where: { id: from.id },
          data: { description: `${MCP_ACCOUNT_PREFIX}${first}` },
        });
      }
      return row;
    });
  });
  return created;
}

/** Renames one account: its list name, and the name the bot reads on its tools. */
export async function renameMcpAccount(
  prisma: PrismaClient,
  actor: Actor,
  source: Source | null,
  label: string,
): Promise<Prisma.McpServerGetPayload<object>> {
  const from = accountSource(source, actor);
  const clean = label.trim();
  const name = `${accountNamePrefix(from.name)}${clean}`.slice(0, 120);
  return prisma.$transaction((tx) =>
    runAsSystemInTransaction(tx, "rename an account of the owner's connector", async () => {
      // Same per-person lock as adding, so a rename and an add cannot pick the same name.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp-accounts:${actor.userId}`}, 0))`;
      const others = await tx.mcpServer.findMany({
        where: { userId: actor.userId, endpoint: from.endpoint, NOT: { id: from.id } },
        select: { name: true, description: true },
      });
      if (others.some((row) => effectiveLabel(row) === clean.toLowerCase()))
        throw new ORPCError("CONFLICT", { message: "You already have an account with that name." });
      return tx.mcpServer.update({
        where: { id: from.id },
        data: { name, description: `${MCP_ACCOUNT_PREFIX}${clean}`, revision: { increment: 1 } },
      });
    }),
  );
}
