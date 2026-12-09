// Krypton fork, October 2026: Mailbux, a business mail service, over JMAP with a Mailbux app
// password. KRYPTON_MAILBUX_ENABLED=false unmounts it. A workspace
// member adds a mailbox (address + app password) in Integrations; the Mailbux gateway
// (infra/mailbux/mailbox.mjs) opens a JMAP session once to check it, then every mailbox that
// member added in the workspace is stored encrypted, together, as the secret of the member's own
// MCP row there (only that member's bots use it). Up to KRYPTON_MAILBUX_MAX_ACCOUNTS mailboxes.
// Passwords are never logged, returned or shown in chat.
import type { SecretStore } from "@krypton/adapter-kit";
import { buildMcpCredentialBlob } from "@krypton/adapters";
import type { Actor, KryptonMailbuxLoginError } from "@krypton/contracts";
import {
  KRYPTON_MAILBUX_CATALOG_ID,
  KRYPTON_MAILBUX_ENDPOINT,
  KRYPTON_MAILBUX_LEGACY_SLUG,
  KRYPTON_MAILBUX_MAX_ACCOUNTS,
  KRYPTON_MAILBUX_SLUG,
  KRYPTON_MAILBUX_VERIFY_URL,
  kryptonMailbuxAddress,
  kryptonMailbuxAppPassword,
  kryptonMailbuxLegacyRow,
  kryptonMailbuxRow,
} from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { kryptonErrorReason, kryptonMailboxEnabled, runAsSystem } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import type { Context, Hono } from "hono";
import { KRYPTON_API_PREFIX, readJson, trustedCaller } from "./krypton-mailbux-http.js";

const VERIFY_TIMEOUT_MS = 35_000;
/** Login checks per workspace per minute, before the gateway's own per-mailbox limit. */
const CONNECT_PER_MINUTE = 5;
const ROUTE = `${KRYPTON_API_PREFIX}/mailbux`;

type Db = Pick<PrismaClient, "mcpServer" | "secret" | "space" | "$transaction">;
type Account = { user: string; pass: string };

/** The row's secret: base64url JSON with only the mailboxes (one Bearer token for the gateway). */
export function kryptonMailbuxCredential(accounts: readonly Account[]): string {
  return Buffer.from(
    JSON.stringify({ accounts: accounts.map(({ user, pass }) => ({ user, pass })) }),
  ).toString("base64url");
}

const STATUS: Record<KryptonMailbuxLoginError, 400 | 401 | 403 | 409 | 429 | 502> = {
  format: 400,
  auth: 401,
  no_mail: 401,
  plan: 403,
  limit: 409,
  rate_limited: 429,
  unavailable: 502,
};
const MESSAGES: Record<KryptonMailbuxLoginError, string> = {
  format: "Enter the mailbox address and a Mailbux app password.",
  auth: "Mailbux did not accept this address and app password.",
  no_mail: "This Mailbux login has no mailbox.",
  plan: "Mailbux isn't available on this account. Contact support if you need it.",
  limit: `You can connect up to ${KRYPTON_MAILBUX_MAX_ACCOUNTS} mailboxes. Remove one first.`,
  rate_limited: "Too many tries. Wait a minute and try again.",
  unavailable: "Mailbux is unavailable right now. Try again.",
};

/** The open-source edition has no plans: every workspace may use Mailbux. */
export async function planAllows(
  _db: Db,
  _spaceId: string,
  _catalogId: string = KRYPTON_MAILBUX_CATALOG_ID,
): Promise<boolean> {
  return true;
}

/** Asks the gateway to open a JMAP session with one mailbox. Never throws; never logs it. */
export async function kryptonMailbuxVerify(
  credential: string,
  fetchFn: typeof fetch = fetch,
): Promise<KryptonMailbuxLoginError | null> {
  try {
    const response = await fetchFn(KRYPTON_MAILBUX_VERIFY_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${credential}` },
      redirect: "manual",
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => null)) as { ok?: unknown; code?: unknown };
    if (response.ok && body?.ok === true) return null;
    const code = typeof body?.code === "string" ? body.code : "";
    return code === "auth" || code === "no_mail" || code === "rate_limited"
      ? (code as KryptonMailbuxLoginError)
      : "unavailable";
  } catch (error) {
    getLogger().warn("krypton mailbux verify failed", {
      reason: error instanceof Error ? error.name : "error",
    });
    return "unavailable";
  }
}

// Mailboxes are one member's own: every lookup is scoped to (space, member).
const rowWhere = (spaceId: string, userId: string) => ({
  spaceId,
  userId,
  slug: KRYPTON_MAILBUX_SLUG,
  endpoint: KRYPTON_MAILBUX_ENDPOINT,
});

type Deps = { prisma: Db; secrets: Pick<SecretStore, "put" | "load"> };

/** The member's row and its mailboxes, decrypted on the server; null when there is none. */
async function loadConnection(deps: Deps, spaceId: string, userId: string) {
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
    },
  });
  if (!row || !kryptonMailbuxRow(row) || !row.secretId) return null;
  // A secret that is missing or cannot be opened is a failure, never "no mailboxes": saving on
  // top of it would delete every other mailbox. The routes answer unavailable and save nothing.
  const accounts = await readAccounts(deps, row.secretId, spaceId, userId);
  return { row, accounts };
}

/** The mailboxes in a row's secret; throws when the secret is missing or cannot be opened. */
async function readAccounts(
  deps: Deps,
  secretId: string,
  spaceId: string,
  userId: string,
): Promise<Account[]> {
  const secret = await deps.prisma.secret.findFirst({
    where: { id: secretId, spaceId, userId },
    select: { id: true, ciphertext: true },
  });
  if (!secret) throw new Error("mailbux secret missing");
  let decoded: { accounts?: Array<{ user?: unknown; pass?: unknown }> };
  try {
    const material = JSON.parse(
      await deps.secrets.load(secret.ciphertext, { recordId: secret.id }),
    ) as { secret?: unknown };
    decoded = JSON.parse(
      Buffer.from(String(material.secret ?? ""), "base64url").toString("utf8"),
    ) as typeof decoded;
  } catch (error) {
    throw new Error("mailbux secret unreadable", { cause: error });
  }
  return (decoded.accounts ?? []).flatMap((entry) => {
    const user = kryptonMailbuxAddress(entry.user);
    const pass = kryptonMailbuxAppPassword(entry.pass);
    return user && pass ? [{ user, pass }] : [];
  });
}

type LegacyRow = {
  id: string;
  slug: string;
  endpoint: string | null;
  userId: string;
  secretId: string | null;
};

/**
 * The workspace's pooled pre-isolation rows (see KRYPTON_MAILBUX_LEGACY_SLUG) and their
 * mailboxes. They serve no one; every member sees their addresses (as every member did before)
 * and may take one out. Never their passwords.
 */
async function loadLegacy(deps: Deps, spaceId: string) {
  const rows: LegacyRow[] = (
    await deps.prisma.mcpServer.findMany({
      where: { spaceId, slug: KRYPTON_MAILBUX_LEGACY_SLUG, endpoint: KRYPTON_MAILBUX_ENDPOINT },
      orderBy: { createdAt: "asc" },
      select: { id: true, slug: true, endpoint: true, userId: true, secretId: true },
    })
  ).flatMap((row) => (row.userId ? [{ ...row, userId: row.userId }] : []));
  const found: Array<{ row: LegacyRow; accounts: Account[] }> = [];
  for (const row of rows.filter(kryptonMailbuxLegacyRow)) {
    // The pooled secret is the row owner's (it already was before isolation).
    const accounts = row.secretId
      ? await readAccounts(deps, row.secretId, spaceId, row.userId)
      : [];
    found.push({ row, accounts });
  }
  return found;
}

/** Every address in the workspace's pooled rows, each once. */
async function legacyAddresses(deps: Deps, spaceId: string): Promise<string[]> {
  const rows = await loadLegacy(deps, spaceId);
  return [...new Set(rows.flatMap((entry) => entry.accounts.map((account) => account.user)))];
}

/**
 * Takes one address out of the workspace's pooled rows: the rest are saved again under the row
 * owner, and a row left empty goes. Answers how many rows changed.
 */
export async function removeKryptonMailbuxLegacy(
  deps: Deps,
  spaceId: string,
  address: string,
): Promise<number> {
  let changed = 0;
  for (const { row, accounts } of await loadLegacy(deps, spaceId)) {
    const rest = accounts.filter((entry) => entry.user !== address);
    if (rest.length === accounts.length) continue;
    changed += 1;
    const stored = rest.length
      ? await deps.secrets.put(
          buildMcpCredentialBlob({ secret: kryptonMailbuxCredential(rest) })!,
          {
            operationId: "krypton.mailbux.legacy",
            traceId: "krypton.mailbux.legacy",
            spaceId,
            userId: row.userId,
            botId: "mcp",
            signal: new AbortController().signal,
          },
        )
      : null;
    await deps.prisma.$transaction(async (tx) => {
      if (stored) {
        await tx.secret.create({
          data: {
            id: stored.id,
            userId: row.userId,
            spaceId,
            kind: "mcp",
            ciphertext: stored.ciphertext,
          },
        });
        await tx.mcpServer.update({
          where: { id: row.id },
          data: { secretId: stored.id, revision: { increment: 1 } },
        });
      } else {
        await tx.mcpServer.delete({ where: { id: row.id } });
      }
      if (row.secretId)
        await tx.secret.deleteMany({ where: { id: row.secretId, spaceId, userId: row.userId } });
    });
  }
  return changed;
}

/**
 * Saves the member's mailboxes on their own Mailbux row in the workspace: creates it, replaces its
 * secret, or, with no mailbox left, removes the row. The old secret is deleted in the same
 * transaction. Another member's row is never read or changed.
 */
export async function saveKryptonMailboxes(
  deps: Deps,
  actor: Pick<Actor, "spaceId" | "userId">,
  accounts: readonly Account[],
): Promise<void> {
  if (accounts.length === 0) {
    await removeKryptonMailbux(deps.prisma, actor.spaceId, actor.userId);
    return;
  }
  const stored = await deps.secrets.put(
    buildMcpCredentialBlob({ secret: kryptonMailbuxCredential(accounts) })!,
    {
      operationId: "krypton.mailbux.connect",
      traceId: "krypton.mailbux.connect",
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
        slug: KRYPTON_MAILBUX_SLUG,
        name: "Mailbux",
        description: "Read, search, label, draft and send mail from your Mailbux mailboxes.",
        transport: "streamable_http",
        endpoint: KRYPTON_MAILBUX_ENDPOINT,
        secretId: stored.id,
        enabled: true,
      },
      select: { id: true },
    });
  });
}

/** Removes the member's own Mailbux rows in the workspace and their secrets; never anyone else's. */
export async function removeKryptonMailbux(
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
export type KryptonMailbuxState = "ok" | "not_working" | "off" | "refused";

export interface KryptonMailbuxDeps {
  prisma: PrismaClient;
  secrets: Pick<SecretStore, "put" | "load">;
  sessionActor: (request: Request) => Promise<Actor | null>;
  webOrigin: string;
  fetch?: typeof fetch;
  now?: () => number;
}

type AttachResult =
  | { ok: true; accounts: string[]; address: string }
  | { ok: false; reason: KryptonMailbuxLoginError };

/**
 * Adds one mailbox (address + app password) to a member's own Mailbux row: plan check, 5 login
 * checks per workspace per minute, the cap, one real login on the gateway, then the save, all in
 * the member's write queue so two adds at once cannot drop one. The connect route and the Mailbux
 * Management API's create-and-attach both come through here.
 */
export function createKryptonMailboxAttacher(deps: {
  prisma: PrismaClient;
  secrets: Pick<SecretStore, "put" | "load">;
  fetch?: typeof fetch;
  now?: () => number;
}) {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const prisma = deps.prisma as unknown as Db;
  const store = { prisma, secrets: deps.secrets };
  // ponytail: per-process fixed window and write queue; one api process. Several api replicas
  // would need a row lock so two adds at once cannot drop one of them.
  const attempts = new Map<string, { start: number; count: number }>();
  const queues = new Map<string, Promise<unknown>>();
  const serial = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const run = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
    const settled = run.catch(() => {});
    queues.set(key, settled);
    void settled.then(() => {
      if (queues.get(key) === settled) queues.delete(key);
    });
    return run;
  };
  const allowAttempt = (spaceId: string) => {
    const at = now();
    const entry = attempts.get(spaceId);
    if (!entry || at - entry.start >= 60_000) {
      attempts.set(spaceId, { start: at, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= CONNECT_PER_MINUTE;
  };
  const system = <T>(fn: () => Promise<T>) => runAsSystem("krypton mailbux", fn);

  /** True when the member can still add a mailbox (below the cap). Reads only. */
  async function hasRoom(
    actor: Pick<Actor, "spaceId" | "userId">,
    address?: string,
  ): Promise<boolean> {
    const held = await system(() => loadConnection(store, actor.spaceId, actor.userId));
    if (address && held?.accounts.some((entry) => entry.user === address)) return true;
    return (held?.accounts.length ?? 0) < KRYPTON_MAILBUX_MAX_ACCOUNTS;
  }

  async function attach(
    actor: Pick<Actor, "spaceId" | "userId">,
    address: string,
    password: string,
  ): Promise<AttachResult> {
    const fail = (reason: KryptonMailbuxLoginError): AttachResult => ({ ok: false, reason });
    if (!(await system(() => planAllows(prisma, actor.spaceId)))) return fail("plan");
    if (!allowAttempt(actor.spaceId)) return fail("rate_limited");
    const held = await system(() => loadConnection(store, actor.spaceId, actor.userId));
    const others = (held?.accounts ?? []).filter((account) => account.user !== address);
    if (others.length >= KRYPTON_MAILBUX_MAX_ACCOUNTS) return fail("limit");
    const account = { user: address, pass: password };
    const failure = await kryptonMailbuxVerify(kryptonMailbuxCredential([account]), doFetch);
    if (failure) return fail(failure);
    const accounts = await serial(`${actor.spaceId}:${actor.userId}`, async () => {
      // Read again inside the queue: another add may have landed while this one was checked.
      const latest = await system(() => loadConnection(store, actor.spaceId, actor.userId));
      const kept = (latest?.accounts ?? []).filter((entry) => entry.user !== address);
      if (kept.length >= KRYPTON_MAILBUX_MAX_ACCOUNTS) return null;
      const next = [...kept, account];
      await system(() => saveKryptonMailboxes(store, actor, next));
      return next;
    });
    if (!accounts) return fail("limit");
    // Re-adding a mailbox (its password just checked) moves it out of a pooled row.
    await serial(`${actor.spaceId}:legacy`, () =>
      system(() => removeKryptonMailbuxLegacy(store, actor.spaceId, address)),
    ).catch((error: unknown) => {
      getLogger().warn("krypton mailbux legacy move failed", { reason: kryptonErrorReason(error) });
    });
    return { ok: true, accounts: accounts.map((entry) => entry.user), address };
  }

  return { attach, hasRoom, serial, store };
}
export type KryptonMailboxAttacher = ReturnType<typeof createKryptonMailboxAttacher>;

export function mountKryptonMailbuxRoutes(
  app: Hono,
  deps: KryptonMailbuxDeps,
): KryptonMailboxAttacher | null {
  if (!kryptonMailboxEnabled()) return null;
  const attacher = createKryptonMailboxAttacher(deps);
  const { store, serial } = attacher;
  const prisma = deps.prisma as unknown as Db;
  const refuse = (c: Context, reason: KryptonMailbuxLoginError) =>
    c.json({ error: MESSAGES[reason], reason }, STATUS[reason]);

  app.get(ROUTE, async (c) => {
    c.header("cache-control", "no-store");
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    try {
      const [found, legacy] = await runAsSystem("krypton mailbux", () =>
        Promise.all([
          loadConnection(store, actor.spaceId, actor.userId),
          legacyAddresses(store, actor.spaceId),
        ]),
      );
      if (!found || found.accounts.length === 0)
        return c.json({
          connected: false,
          accounts: [],
          legacy,
          state: null,
          max: KRYPTON_MAILBUX_MAX_ACCOUNTS,
        });
      const allowed = await runAsSystem("krypton mailbux", () => planAllows(prisma, actor.spaceId));
      const state: KryptonMailbuxState = !allowed
        ? "refused"
        : found.row.enabled === false
          ? "off"
          : found.row.healthStatus === "error"
            ? "not_working"
            : "ok";
      return c.json({
        connected: true,
        accounts: found.accounts.map((account) => account.user),
        legacy,
        state,
        max: KRYPTON_MAILBUX_MAX_ACCOUNTS,
      });
    } catch (error) {
      getLogger().warn("krypton mailbux status failed", { reason: kryptonErrorReason(error) });
      return refuse(c, "unavailable");
    }
  });

  app.post(`${ROUTE}/connect`, async (c) => {
    c.header("cache-control", "no-store");
    if (!trustedCaller(c, deps.webOrigin)) return c.json({ error: "Forbidden" }, 403);
    const body = (await readJson(c)) as { address?: unknown; appPassword?: unknown } | undefined;
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const address = kryptonMailbuxAddress(body?.address);
    const password = kryptonMailbuxAppPassword(body?.appPassword);
    if (!address || !password) return refuse(c, "format");
    try {
      const result = await attacher.attach(actor, address, password);
      if (!result.ok) return refuse(c, result.reason);
      return c.json({ connected: true, address, accounts: result.accounts });
    } catch (error) {
      getLogger().warn("krypton mailbux connect failed", { reason: kryptonErrorReason(error) });
      return refuse(c, "unavailable");
    }
  });

  // { address } removes that mailbox (from the member's row and any pooled row); no address
  // removes every mailbox the member connected.
  app.post(`${ROUTE}/disconnect`, async (c) => {
    if (!trustedCaller(c, deps.webOrigin)) return c.json({ error: "Forbidden" }, 403);
    const body = (await readJson(c)) as { address?: unknown } | undefined;
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const address = body?.address === undefined ? null : kryptonMailbuxAddress(body.address);
    if (body?.address !== undefined && !address) return refuse(c, "format");
    try {
      const accounts = await serial(`${actor.spaceId}:${actor.userId}`, async () => {
        if (!address) {
          await runAsSystem("krypton mailbux", () =>
            removeKryptonMailbux(prisma, actor.spaceId, actor.userId),
          );
          return [];
        }
        const held = await runAsSystem("krypton mailbux", () =>
          loadConnection(store, actor.spaceId, actor.userId),
        );
        const next = (held?.accounts ?? []).filter((entry) => entry.user !== address);
        if (next.length !== (held?.accounts.length ?? 0))
          await runAsSystem("krypton mailbux", () => saveKryptonMailboxes(store, actor, next));
        return next;
      });
      // A named mailbox also leaves the workspace's pooled rows: any member could remove one
      // before isolation, and a pooled row serves no one now.
      if (address)
        await serial(`${actor.spaceId}:legacy`, () =>
          runAsSystem("krypton mailbux", () =>
            removeKryptonMailbuxLegacy(store, actor.spaceId, address),
          ),
        );
      return c.json({ disconnected: true, accounts: accounts.map((entry) => entry.user) });
    } catch (error) {
      getLogger().warn("krypton mailbux disconnect failed", { reason: kryptonErrorReason(error) });
      return c.json({ error: "Could not disconnect Mailbux. Try again." }, 502);
    }
  });
  return attacher;
}
