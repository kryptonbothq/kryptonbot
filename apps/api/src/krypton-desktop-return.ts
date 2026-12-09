// Added for the Krypton fork, November 2026: browser to desktop sign-in. Google refuses sign-in
// inside an embedded browser, so the desktop app's Continue with Google / Apple runs in the system
// browser (RFC 8252). The app opens /desktop-sign-in with a PKCE challenge, its state and a
// 127.0.0.1 redirect; once the provider signs the browser in, that page asks POST /desktop-return
// (session minutes old) for a one-time code and sends it to the loopback. The app spends code plus
// verifier (POST /desktop-return/consume) for its own session cookie. A code is 256 random bits,
// stored only as a SHA-256, valid for 60 seconds, usable once, and useless without the verifier.
import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@krypton/db";
import { runAsSystem } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import type { Context, Hono } from "hono";
import { requestClientIp } from "./http/client-ip.js";

export const KRYPTON_DESKTOP_RETURN_PATH = "/api/v1/krypton/desktop-return";
export const KRYPTON_DESKTOP_RETURN_CONSUME_PATH = `${KRYPTON_DESKTOP_RETURN_PATH}/consume`;
export const KRYPTON_DESKTOP_RETURN_TTL_MS = 60_000;
/** Only a sign-in the browser just finished may go to the desktop app, never an old session. */
export const KRYPTON_DESKTOP_RETURN_SESSION_AGE_MS = 10 * 60_000;
export const KRYPTON_DESKTOP_RETURN_RATE = { max: 5, windowMs: 10 * 60_000 };
const MAX_BODY_BYTES = 1024;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function kryptonDesktopReturnCodeHash(code: string): string {
  return createHash("sha256").update(code, "utf8").digest("hex");
}

/** PKCE S256: base64url SHA-256 of the verifier. */
export function kryptonDesktopReturnChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "utf8").digest("base64url");
}

interface SessionAuth {
  api: {
    getSession(input: { headers: Headers }): Promise<{
      session: { id: string; createdAt?: Date | string };
      user: { id: string };
    } | null>;
    kryptonDesktopReturnSession(input: {
      headers: Headers;
      body: { userId: string; ip: string | null; userAgent: string | null };
      returnHeaders: true;
    }): Promise<{ headers: Headers; response: unknown }>;
  };
}

export interface KryptonDesktopReturnDeps {
  prisma: PrismaClient;
  /** The app's Better Auth instance; kryptonDesktopReturnSession comes from @krypton/auth. */
  auth: unknown;
  webOrigin: string;
  now?: () => number;
}

function noStore(c: Context) {
  c.header("cache-control", "no-store");
  c.header("referrer-policy", "no-referrer");
}

/** One answer for every unusable code, so a caller learns nothing about why. */
function invalid(c: Context) {
  noStore(c);
  return c.json({ error: "invalid_desktop_return" }, 400);
}

async function readJson(c: Context): Promise<Record<string, unknown>> {
  try {
    const text = await c.req.text();
    if (text.length > MAX_BODY_BYTES) return {};
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function mountKryptonDesktopReturn(app: Hono, deps: KryptonDesktopReturnDeps): void {
  const { prisma } = deps;
  const auth = deps.auth as SessionAuth;
  const now = deps.now ?? Date.now;
  const webOrigin = new URL(deps.webOrigin).origin;
  const system = <T>(fn: () => Promise<T>) => runAsSystem("krypton desktop return", fn);

  // The system browser, signed in moments ago by Google or Apple, asks for the desktop's code.
  app.post(KRYPTON_DESKTOP_RETURN_PATH, async (c) => {
    noStore(c);
    if (c.req.header("origin") !== webOrigin) return c.json({ error: "Forbidden" }, 403);
    const signedIn = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
    if (!signedIn) return c.json({ error: "Unauthorized" }, 401);
    const body = await readJson(c);
    const challenge = typeof body.challenge === "string" ? body.challenge : "";
    if (!TOKEN_PATTERN.test(challenge)) return c.json({ error: "Invalid request" }, 400);
    const { session, user } = signedIn;
    const createdAt = session.createdAt ? new Date(session.createdAt).getTime() : 0;
    if (now() - createdAt > KRYPTON_DESKTOP_RETURN_SESSION_AGE_MS)
      return c.json({ error: "desktop_return_unavailable" }, 403);
    const issued = await system(async () => {
      const recent = await prisma.kryptonDesktopReturn.count({
        where: {
          userId: user.id,
          createdAt: { gte: new Date(now() - KRYPTON_DESKTOP_RETURN_RATE.windowMs) },
        },
      });
      if (recent >= KRYPTON_DESKTOP_RETURN_RATE.max) return "limited" as const;
      const code = randomBytes(32).toString("base64url");
      const row = await prisma.kryptonDesktopReturn.create({
        data: {
          codeHash: kryptonDesktopReturnCodeHash(code),
          userId: user.id,
          sessionId: session.id,
          challenge,
          createdAt: new Date(now()),
          expiresAt: new Date(now() + KRYPTON_DESKTOP_RETURN_TTL_MS),
          ip: requestClientIp(c) ?? null,
          userAgent: c.req.header("user-agent")?.slice(0, 512) ?? null,
        },
      });
      return { code, row };
    });
    if (issued === "limited") return c.json({ error: "rate_limited" }, 429);
    getLogger().info("krypton desktop return issued", {
      "user.id": user.id,
      "desktop_return.id": issued.row.id,
    });
    return c.json({ code: issued.code, expiresAt: issued.row.expiresAt.toISOString() });
  });

  // The desktop app (its renderer is the web origin) spends code and verifier for a session cookie.
  app.post(KRYPTON_DESKTOP_RETURN_CONSUME_PATH, async (c) => {
    noStore(c);
    if (c.req.header("origin") !== webOrigin) return c.json({ error: "Forbidden" }, 403);
    const body = await readJson(c);
    const code = typeof body.code === "string" ? body.code : "";
    const verifier = typeof body.verifier === "string" ? body.verifier : "";
    if (!TOKEN_PATTERN.test(code) || !TOKEN_PATTERN.test(verifier)) return invalid(c);
    const at = new Date(now());
    const found = await system(async () => {
      const row = await prisma.kryptonDesktopReturn.findUnique({
        where: { codeHash: kryptonDesktopReturnCodeHash(code) },
      });
      if (!row || row.consumedAt || row.expiresAt <= at) return null;
      if (row.challenge !== kryptonDesktopReturnChallenge(verifier)) return null;
      // Bound to the browser session that asked: signed out or revoked since means no.
      const source = await prisma.session.findUnique({
        where: { id: row.sessionId },
        select: { userId: true, expiresAt: true },
      });
      if (!source || source.userId !== row.userId || source.expiresAt <= at) return null;
      return row;
    });
    if (!found) return invalid(c);
    const spent = await system(() =>
      prisma.kryptonDesktopReturn.updateMany({
        where: { id: found.id, consumedAt: null, expiresAt: { gt: at } },
        data: { consumedAt: at, consumedIp: requestClientIp(c) ?? null },
      }),
    );
    if (spent.count !== 1) return invalid(c);
    try {
      const result = await system(() =>
        auth.api.kryptonDesktopReturnSession({
          headers: c.req.raw.headers,
          body: {
            userId: found.userId,
            ip: requestClientIp(c) ?? null,
            userAgent: c.req.header("user-agent")?.slice(0, 512) ?? null,
          },
          returnHeaders: true,
        }),
      );
      for (const cookie of result.headers.getSetCookie())
        c.header("set-cookie", cookie, { append: true });
    } catch (error) {
      // The session hooks refused (verification, allowlist): the same answer as a bad code.
      getLogger().warn("krypton desktop return session refused", {
        "desktop_return.id": found.id,
        reason: error instanceof Error ? error.message : "unknown",
      });
      return invalid(c);
    }
    getLogger().info("krypton desktop return consumed", {
      "user.id": found.userId,
      "desktop_return.id": found.id,
    });
    return c.json({ ok: true });
  });
}
