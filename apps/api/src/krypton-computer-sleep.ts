// Krypton fork, October 2026: Settings, Computer, "Sleep when idle" for the signed-in account.
// GET answers the resolved setting; PUT lets the account owner switch it. The web app sends its
// own origin, the mobile app a bearer token (no cookie, so no cross-site request can carry it).
import {
  computerIdleSleepEnabled,
  type KryptonComputerSleepState,
  kryptonComputerSleepState,
  sandboxIdleMs,
  saveKryptonComputerSleepChoice,
} from "@krypton/adapters";
import type { Actor } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { organizationForMember, runAsSystem } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import type { Context, Hono } from "hono";
import { readBoundedBody } from "./http/http-body.js";

export const KRYPTON_COMPUTER_SLEEP_PATH = "/api/v1/krypton/computer-sleep";
const MAX_BODY_BYTES = 1024;

export interface KryptonComputerSleepDeps {
  prisma: PrismaClient;
  webOrigin: string;
  sessionActor: (request: Request) => Promise<Actor | null>;
}

export type KryptonComputerSleepResponse = Omit<KryptonComputerSleepState, "choice"> & {
  /** Only the account owner switches it. */
  canManage: boolean;
};

/** The deployment's idle minutes; 0 when idle sleep is off for every computer. */
export function deploymentIdleMinutes(): number {
  return computerIdleSleepEnabled() ? Math.round(sandboxIdleMs() / 60_000) : 0;
}

/** Same-origin web requests, or the mobile app's bearer token; nothing else may change it. */
function trustedWriter(c: Context, webOrigin: string): boolean {
  // A page on another site cannot add an Authorization header without a CORS preflight.
  if (/^Bearer\s+\S+/i.test(c.req.header("authorization") ?? "")) return true;
  return c.req.header("origin") === new URL(webOrigin).origin;
}

export function parseSleepChange(raw: string | null): { enabled: boolean } | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const keys = Object.keys(value);
    const enabled = (value as { enabled?: unknown }).enabled;
    return keys.length === 1 && typeof enabled === "boolean" ? { enabled } : null;
  } catch {
    return null;
  }
}

export function mountKryptonComputerSleepRoutes(app: Hono, deps: KryptonComputerSleepDeps): void {
  async function account(actor: Actor) {
    return runAsSystem("krypton computer sleep", () =>
      organizationForMember(deps.prisma, { spaceId: actor.spaceId, userId: actor.userId }),
    );
  }

  async function response(organizationId: string, isOwner: boolean) {
    const { choice: _choice, ...state } = await kryptonComputerSleepState(
      deps.prisma,
      organizationId,
      deploymentIdleMinutes(),
    );
    return { ...state, canManage: isOwner && state.locked === null };
  }

  app.get(KRYPTON_COMPUTER_SLEEP_PATH, async (c) => {
    c.header("cache-control", "no-store");
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    try {
      const org = await account(actor);
      if (!org) return c.json({ error: "Not found" }, 404);
      return c.json(await response(org.organizationId, org.isOwner));
    } catch (error) {
      getLogger().warn("krypton computer sleep unavailable", { error });
      return c.json({ error: "Computer settings are unavailable right now." }, 503);
    }
  });

  app.put(KRYPTON_COMPUTER_SLEEP_PATH, async (c) => {
    c.header("cache-control", "no-store");
    if (!trustedWriter(c, deps.webOrigin)) return c.json({ error: "Forbidden" }, 403);
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const change = parseSleepChange(await readBoundedBody(c.req.raw, MAX_BODY_BYTES));
    if (!change) return c.json({ error: "Invalid request" }, 400);
    try {
      const org = await account(actor);
      if (!org) return c.json({ error: "Not found" }, 404);
      if (!org.isOwner) return c.json({ error: "Only the account owner can change this." }, 403);
      const current = await response(org.organizationId, true);
      if (current.locked) return c.json({ error: "This setting is fixed for your account." }, 409);
      await saveKryptonComputerSleepChoice(
        deps.prisma,
        org.organizationId,
        change.enabled,
        actor.userId,
      );
      return c.json(await response(org.organizationId, true));
    } catch (error) {
      getLogger().warn("krypton computer sleep save failed", { error });
      return c.json({ error: "Could not save. Try again." }, 503);
    }
  });
}
