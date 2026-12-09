// Krypton fork, November 2026: the Mailbux Management API app.
// A member pastes a Mailbux management token once. The Mailbux gateway (infra/mailbux/management.mjs)
// checks it with one session fetch; it is then stored encrypted as the secret of the member's own
// MCP row (slug krypton-mailbux-management) and is never returned or shown again. The row's secret
// is base64url JSON { token, spaceId, userId }: the gateway reads the token, and sends the whole
// credential back to /attach so the api knows which member a create-and-attach is for. Nothing here
// logs, returns or stores the token anywhere else.
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { SecretStore } from "@krypton/adapter-kit";
import { buildMcpCredentialBlob } from "@krypton/adapters";
import type { Actor, KryptonMailbuxManagementError } from "@krypton/contracts";
import {
  KRYPTON_MAILBUX_MANAGEMENT_CATALOG_ID,
  KRYPTON_MAILBUX_MANAGEMENT_ENDPOINT,
  KRYPTON_MAILBUX_MANAGEMENT_SLUG,
  KRYPTON_MAILBUX_MANAGEMENT_VERIFY_URL,
  kryptonMailbuxAddress,
  kryptonMailbuxAppPassword,
  kryptonMailbuxManagementRow,
  kryptonMailbuxManagementToken,
} from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { kryptonErrorReason, kryptonMailboxEnabled, runAsSystem } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import type { Context, Hono } from "hono";
import type { KryptonMailboxAttacher } from "./krypton-mailbux.js";
import { planAllows } from "./krypton-mailbux.js";
import { KRYPTON_API_PREFIX, readJson, trustedCaller } from "./krypton-mailbux-http.js";

const VERIFY_TIMEOUT_MS = 35_000;
/** Token checks per workspace per minute, before the gateway's own per-token limit. */
const CONNECT_PER_MINUTE = 5;
/** Create-and-attach calls per member per hour (the gateway holds the tighter per-token limit). */
const ATTACH_PER_HOUR = 20;
/** Unauthenticated /attach tries per claimed workspace, and in all, per minute. */
const ATTACH_TRIES_PER_SPACE = 20;
const ATTACH_TRIES_ALL = 300;
const ROUTE = `${KRYPTON_API_PREFIX}/mailbux-management`;

type Db = Pick<PrismaClient, "mcpServer" | "secret" | "space" | "$transaction">;
type Deps = { prisma: Db; secrets: Pick<SecretStore, "put" | "load"> };

const STATUS: Record<KryptonMailbuxManagementError, 400 | 401 | 403 | 429 | 502> = {
  format: 400,
  auth: 401,
  mailbux_plan: 403,
  plan: 403,
  rate_limited: 429,
  unavailable: 502,
};
const MESSAGES: Record<KryptonMailbuxManagementError, string> = {
  format: "Paste the management token from your Mailbux dashboard.",
  auth: "Mailbux did not accept this token.",
  mailbux_plan:
    "Mailbux's API is not part of your Mailbux plan. It needs a paid or lifetime-deal plan.",
  plan: "The Mailbux Management API isn't available on this account. Contact support if you need it.",
  rate_limited: "Too many tries. Wait a minute and try again.",
  unavailable: "Mailbux is unavailable right now. Try again.",
};

/**
 * The row's secret: base64url JSON the gateway parses (token) and echoes back to /attach. A random
 * nonce makes it unforgeable even for someone who knows the same token and the member's ids.
 */
export function kryptonMailbuxManagementCredential(
  token: string,
  owner: { spaceId: string; userId: string } | null = null,
): string {
  return Buffer.from(
    JSON.stringify(
      owner
        ? { token, spaceId: owner.spaceId, userId: owner.userId, nonce: randomUUID() }
        : { token },
    ),
  ).toString("base64url");
}

/** Asks the gateway to open a Mailbux session with the token. Never throws; never logs it. */
export async function kryptonMailbuxManagementVerify(
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<KryptonMailbuxManagementError | null> {
  try {
    const response = await fetchFn(KRYPTON_MAILBUX_MANAGEMENT_VERIFY_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${kryptonMailbuxManagementCredential(token)}` },
      redirect: "manual",
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => null)) as { ok?: unknown; code?: unknown };
    if (response.ok && body?.ok === true) return null;
    const code = typeof body?.code === "string" ? body.code : "";
    return code === "auth" || code === "mailbux_plan" || code === "rate_limited"
      ? code
      : "unavailable";
  } catch (error) {
    getLogger().warn("krypton mailbux management verify failed", {
      reason: error instanceof Error ? error.name : "error",
    });
    return "unavailable";
  }
}

// The token is one member's own: every lookup is scoped to (space, member).
const rowWhere = (spaceId: string, userId: string) => ({
  spaceId,
  userId,
  slug: KRYPTON_MAILBUX_MANAGEMENT_SLUG,
  endpoint: KRYPTON_MAILBUX_MANAGEMENT_ENDPOINT,
});

/** The member's row, or null. Never decrypts. */
async function findRow(deps: Deps, spaceId: string, userId: string) {
  const row = await deps.prisma.mcpServer.findFirst({
    where: rowWhere(spaceId, userId),
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      slug: true,
      endpoint: true,
      secretId: true,
      enabled: true,
      healthStatus: true,
      createdAt: true,
    },
  });
  return row && kryptonMailbuxManagementRow(row) ? row : null;
}

/** The stored credential of the member's row, decrypted on the server; null when none. */
async function loadCredential(deps: Deps, spaceId: string, userId: string): Promise<string | null> {
  const row = await findRow(deps, spaceId, userId);
  if (!row?.secretId) return null;
  const secret = await deps.prisma.secret.findFirst({
    where: { id: row.secretId, spaceId, userId },
    select: { id: true, ciphertext: true },
  });
  if (!secret) return null;
  try {
    const material = JSON.parse(
      await deps.secrets.load(secret.ciphertext, { recordId: secret.id }),
    ) as { secret?: unknown };
    return typeof material.secret === "string" ? material.secret : null;
  } catch {
    return null;
  }
}

/** Saves (or replaces) the member's token row; the old secret goes in the same transaction. */
export async function saveKryptonMailbuxManagement(
  deps: Deps,
  actor: Pick<Actor, "spaceId" | "userId">,
  token: string,
): Promise<void> {
  const stored = await deps.secrets.put(
    buildMcpCredentialBlob({
      secret: kryptonMailbuxManagementCredential(token, actor),
    })!,
    {
      operationId: "krypton.mailbux.management.connect",
      traceId: "krypton.mailbux.management.connect",
      spaceId: actor.spaceId,
      userId: actor.userId,
      botId: "mcp",
      signal: new AbortController().signal,
    },
  );
  await deps.prisma.$transaction(async (tx) => {
    const existing = await tx.mcpServer.findFirst({
      where: rowWhere(actor.spaceId, actor.userId),
      orderBy: { createdAt: "asc" },
      select: { id: true, secretId: true },
    });
    // Row and secret share the member as owner, so both cascade with that member.
    await tx.secret.create({
      data: {
        id: stored.id,
        userId: actor.userId,
        spaceId: actor.spaceId,
        kind: "mcp",
        ciphertext: stored.ciphertext,
      },
    });
    if (existing) {
      await tx.mcpServer.update({
        where: { id: existing.id },
        data: {
          secretId: stored.id,
          enabled: true,
          revision: { increment: 1 },
          healthStatus: "unknown",
          healthMessage: null,
        },
      });
      if (existing.secretId)
        await tx.secret.deleteMany({
          where: { id: existing.secretId, spaceId: actor.spaceId, userId: actor.userId },
        });
      return;
    }
    await tx.mcpServer.create({
      data: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        slug: KRYPTON_MAILBUX_MANAGEMENT_SLUG,
        name: "Mailbux Management API",
        description:
          "Manage your Mailbux account: domains, mailboxes, aliases, forwarding, quotas and app passwords.",
        transport: "streamable_http",
        endpoint: KRYPTON_MAILBUX_MANAGEMENT_ENDPOINT,
        secretId: stored.id,
        enabled: true,
      },
      select: { id: true },
    });
  });
}

/** Removes the member's own management row and its secret; never anyone else's. */
export async function removeKryptonMailbuxManagement(
  prisma: Db,
  spaceId: string,
  userId: string,
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.mcpServer.findMany({
      where: rowWhere(spaceId, userId),
      select: { id: true, secretId: true },
    });
    for (const row of rows) {
      await tx.mcpServer.delete({ where: { id: row.id } });
      if (row.secretId)
        await tx.secret.deleteMany({ where: { id: row.secretId, spaceId, userId } });
    }
    return rows.length;
  });
}

/** Refused (not available), off (row disabled), not_working (last check) or ok. */
export type KryptonMailbuxManagementState = "ok" | "not_working" | "off" | "refused";

const digest = (value: string) => createHash("sha256").update(value).digest();
const sameCredential = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export interface KryptonMailbuxManagementDeps {
  prisma: PrismaClient;
  secrets: Pick<SecretStore, "put" | "load">;
  sessionActor: (request: Request) => Promise<Actor | null>;
  webOrigin: string;
  attacher: KryptonMailboxAttacher;
  fetch?: typeof fetch;
  now?: () => number;
}

export function mountKryptonMailbuxManagementRoutes(
  app: Hono,
  deps: KryptonMailbuxManagementDeps,
): void {
  if (!kryptonMailboxEnabled()) return;
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const prisma = deps.prisma as unknown as Db;
  const store: Deps = { prisma, secrets: deps.secrets };
  const { attacher } = deps;
  const system = <T>(fn: () => Promise<T>) => runAsSystem("krypton mailbux management", fn);
  const allowed = (spaceId: string) =>
    system(() => planAllows(prisma, spaceId, KRYPTON_MAILBUX_MANAGEMENT_CATALOG_ID));
  // ponytail: per-process fixed windows; one api process, like Mailbux's connect limit.
  const windows = new Map<string, { start: number; count: number }>();
  const within = (key: string, max: number, windowMs: number) => {
    const at = now();
    const entry = windows.get(key);
    if (!entry || at - entry.start >= windowMs) {
      windows.set(key, { start: at, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= max;
  };
  const sweep = () => {
    const at = now();
    if (windows.size > 5000)
      for (const [name, row] of windows) if (at - row.start >= 3_600_000) windows.delete(name);
  };
  const refuse = (c: Context, reason: KryptonMailbuxManagementError) =>
    c.json({ error: MESSAGES[reason], reason }, STATUS[reason]);

  // Status never carries the token, not even masked: only whether it is connected and since when.
  app.get(ROUTE, async (c) => {
    c.header("cache-control", "no-store");
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    try {
      const row = await system(() => findRow(store, actor.spaceId, actor.userId));
      if (!row) return c.json({ connected: false, state: null, connectedAt: null });
      const state: KryptonMailbuxManagementState = !(await allowed(actor.spaceId))
        ? "refused"
        : row.enabled === false
          ? "off"
          : row.healthStatus === "error"
            ? "not_working"
            : "ok";
      return c.json({ connected: true, state, connectedAt: row.createdAt.toISOString() });
    } catch (error) {
      getLogger().warn("krypton mailbux management status failed", {
        reason: kryptonErrorReason(error),
      });
      return refuse(c, "unavailable");
    }
  });

  app.post(`${ROUTE}/connect`, async (c) => {
    c.header("cache-control", "no-store");
    if (!trustedCaller(c, deps.webOrigin)) return c.json({ error: "Forbidden" }, 403);
    const body = (await readJson(c)) as { token?: unknown } | undefined;
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const token = kryptonMailbuxManagementToken(body?.token);
    if (!token) return refuse(c, "format");
    try {
      if (!(await allowed(actor.spaceId))) return refuse(c, "plan");
      if (!within(`connect:${actor.spaceId}`, CONNECT_PER_MINUTE, 60_000))
        return refuse(c, "rate_limited");
      const failure = await kryptonMailbuxManagementVerify(token, doFetch);
      if (failure) return refuse(c, failure);
      await attacher.serial(`${actor.spaceId}:${actor.userId}:management`, () =>
        system(() => saveKryptonMailbuxManagement(store, actor, token)),
      );
      return c.json({ connected: true });
    } catch (error) {
      getLogger().warn("krypton mailbux management connect failed", {
        reason: kryptonErrorReason(error),
      });
      return refuse(c, "unavailable");
    }
  });

  app.post(`${ROUTE}/disconnect`, async (c) => {
    if (!trustedCaller(c, deps.webOrigin)) return c.json({ error: "Forbidden" }, 403);
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    try {
      await attacher.serial(`${actor.spaceId}:${actor.userId}:management`, () =>
        system(() => removeKryptonMailbuxManagement(prisma, actor.spaceId, actor.userId)),
      );
      return c.json({ disconnected: true });
    } catch (error) {
      getLogger().warn("krypton mailbux management disconnect failed", {
        reason: kryptonErrorReason(error),
      });
      return c.json({ error: "Could not disconnect. Try again." }, 502);
    }
  });

  // Called by the Mailbux gateway for create_bot_mailbox / attach_mailbox. No cookie, no session:
  // the Bearer credential must equal the one stored (encrypted) on that member's own row, so only
  // the token's owner, through their own tools, can attach a mailbox to their own Mailbux row.
  app.post(`${ROUTE}/attach`, async (c) => {
    c.header("cache-control", "no-store");
    if (c.req.header("cookie")) return c.json({ ok: false, reason: "format" }, 400);
    const presented = /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "")?.[1] ?? "";
    let owner: { spaceId?: unknown; userId?: unknown } = {};
    try {
      owner = JSON.parse(Buffer.from(presented, "base64url").toString("utf8")) as typeof owner;
    } catch {
      return c.json({ ok: false, reason: "auth" }, 401);
    }
    if (typeof owner.spaceId !== "string" || typeof owner.userId !== "string" || !presented)
      return c.json({ ok: false, reason: "auth" }, 401);
    const actor = { spaceId: owner.spaceId, userId: owner.userId };
    // Before any database read or decrypt: unauthenticated callers cost a counter, not a lookup.
    sweep();
    if (
      !within(`attach-try:${actor.spaceId.slice(0, 64)}`, ATTACH_TRIES_PER_SPACE, 60_000) ||
      !within("attach-try:all", ATTACH_TRIES_ALL, 60_000)
    )
      return c.json({ ok: false, reason: "rate_limited" }, 429);
    try {
      const stored = await system(() => loadCredential(store, actor.spaceId, actor.userId));
      if (!stored || !sameCredential(stored, presented))
        return c.json({ ok: false, reason: "auth" }, 401);
      if (!(await allowed(actor.spaceId))) return c.json({ ok: false, reason: "plan" }, 403);
      const body = (await readJson(c)) as
        | { phase?: unknown; address?: unknown; appPassword?: unknown }
        | undefined;
      if (body?.phase === "check") {
        // Before the gateway creates anything: a member at the cap gets no stray mailbox. A mailbox
        // the member already holds can be connected again at the cap (it replaces its entry).
        const held = kryptonMailbuxAddress(body?.address);
        return (await attacher.hasRoom(actor, held ?? undefined))
          ? c.json({ ok: true })
          : c.json({ ok: false, reason: "limit" }, 409);
      }
      // Only real attaches count toward the hourly budget, not the cap checks before them.
      if (!within(`attach:${actor.spaceId}:${actor.userId}`, ATTACH_PER_HOUR, 3_600_000))
        return c.json({ ok: false, reason: "rate_limited" }, 429);
      const address = kryptonMailbuxAddress(body?.address);
      const password = kryptonMailbuxAppPassword(body?.appPassword);
      if (body?.phase !== "attach" || !address || !password)
        return c.json({ ok: false, reason: "format" }, 400);
      const result = await attacher.attach(actor, address, password);
      if (!result.ok)
        return c.json(
          { ok: false, reason: result.reason },
          result.reason === "limit" ? 409 : result.reason === "rate_limited" ? 429 : 502,
        );
      return c.json({ ok: true, address, count: result.accounts.length });
    } catch (error) {
      getLogger().warn("krypton mailbux management attach failed", {
        reason: kryptonErrorReason(error),
      });
      return c.json({ ok: false, reason: "unavailable" }, 502);
    }
  });
}
