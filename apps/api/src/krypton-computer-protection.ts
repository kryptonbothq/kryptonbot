// Krypton, 2026-11-12: Settings, Computer, "Protect the computer's browser and screen" (owner
// ruling 2026-11-12: "Put ui and toggle in settings and off by default"). Any member reads it;
// the account owner or an admin switches it. The web app sends its own origin, the mobile app a
// bearer token.
import type { Actor, KryptonComputerProtectionView } from "@krypton/contracts";
import { KryptonComputerProtectionChangeSchema } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import {
  kryptonComputerProtection,
  kryptonSaveComputerProtection,
  organizationForMember,
  runAsSystem,
} from "@krypton/db";
import { getLogger } from "@krypton/logging";
import type { Context, Hono } from "hono";
import { readBoundedBody } from "./http/http-body.js";

export const KRYPTON_COMPUTER_PROTECTION_PATH = "/api/v1/krypton/computer-protection";
const MAX_BODY_BYTES = 1024;
const WRITES_PER_MINUTE = 20;

export interface KryptonComputerProtectionDeps {
  prisma: PrismaClient;
  webOrigin: string;
  sessionActor: (request: Request) => Promise<Actor | null>;
}

type Account = { actor: Actor; organizationId: string; canManage: boolean };

function hasRole(role: string | undefined, wanted: string): boolean {
  return Boolean(role?.split(",").some((value) => value.trim() === wanted));
}

/** Same-origin web requests, or the mobile app's bearer token; nothing else may change it. */
function trustedWriter(c: Context, webOrigin: string): boolean {
  // A page on another site cannot add an Authorization header without a CORS preflight.
  if (/^Bearer\s+\S+/i.test(c.req.header("authorization") ?? "")) return true;
  return c.req.header("origin") === new URL(webOrigin).origin;
}

function parseJson(raw: string | null): unknown {
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function mountKryptonComputerProtectionRoutes(
  app: Hono,
  deps: KryptonComputerProtectionDeps,
): void {
  // ponytail: per-process fixed window per user; one api process, like the Mailbux limits.
  const writes = new Map<string, { start: number; count: number }>();
  function writeAllowed(userId: string): boolean {
    const now = Date.now();
    if (writes.size > 5000)
      for (const [key, row] of writes) if (now - row.start >= 60_000) writes.delete(key);
    const entry = writes.get(userId);
    if (!entry || now - entry.start >= 60_000) {
      writes.set(userId, { start: now, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= WRITES_PER_MINUTE;
  }

  /** The caller's account, or a response that ends the request. */
  async function account(c: Context, write: boolean): Promise<Account | Response> {
    c.header("cache-control", "no-store");
    if (write && !trustedWriter(c, deps.webOrigin)) return c.json({ error: "Forbidden" }, 403);
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    if (write && !writeAllowed(actor.userId)) return c.json({ error: "Too many requests" }, 429);
    const org = await runAsSystem("krypton computer protection", async () => {
      const found = await organizationForMember(deps.prisma, {
        spaceId: actor.spaceId,
        userId: actor.userId,
      });
      if (!found || found.isOwner) return found && { ...found, canManage: found.isOwner };
      const member = await deps.prisma.member.findUnique({
        where: {
          organizationId_userId: { organizationId: found.organizationId, userId: actor.userId },
        },
        select: { role: true },
      });
      return { ...found, canManage: hasRole(member?.role, "admin") };
    });
    if (!org) return c.json({ error: "Not found" }, 404);
    return { actor, organizationId: org.organizationId, canManage: org.canManage };
  }

  async function view(found: Account): Promise<KryptonComputerProtectionView> {
    return {
      enabled: await kryptonComputerProtection(deps.prisma, found.organizationId),
      canManage: found.canManage,
    };
  }

  app.get(KRYPTON_COMPUTER_PROTECTION_PATH, async (c) => {
    try {
      const found = await account(c, false);
      if (found instanceof Response) return found;
      return c.json(await view(found));
    } catch (error) {
      getLogger().warn("krypton computer protection unavailable", { error });
      return c.json({ error: "Computer settings are unavailable right now." }, 503);
    }
  });

  app.put(KRYPTON_COMPUTER_PROTECTION_PATH, async (c) => {
    try {
      const found = await account(c, true);
      if (found instanceof Response) return found;
      const change = KryptonComputerProtectionChangeSchema.safeParse(
        parseJson(await readBoundedBody(c.req.raw, MAX_BODY_BYTES)),
      );
      if (!change.success) return c.json({ error: "Invalid request" }, 400);
      if (!found.canManage)
        return c.json({ error: "Only the account owner or an admin can change this." }, 403);
      await kryptonSaveComputerProtection(deps.prisma, {
        organizationId: found.organizationId,
        enabled: change.data.enabled,
        userId: found.actor.userId,
      });
      return c.json(await view(found));
    } catch (error) {
      getLogger().warn("krypton computer protection save failed", { error });
      return c.json({ error: "Could not save. Try again." }, 503);
    }
  });
}
