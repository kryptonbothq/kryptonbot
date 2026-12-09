// Krypton fork, November 2026: the HTTP helpers the Mailbux routes share (open-source edition).
import type { Context } from "hono";
import { readBoundedBody } from "./http/http-body.js";

export const KRYPTON_API_PREFIX = "/api/v1/krypton";
const MAX_BODY_BYTES = 16 * 1024;

/** State-changing requests must come from the web app itself. */
export function sameOrigin(c: Context, webOrigin: string): boolean {
  return c.req.header("origin") === new URL(webOrigin).origin;
}

/** The web app (same origin), or a native app: a Bearer token and no cookie, so not CSRF-able. */
export function trustedCaller(c: Context, webOrigin: string): boolean {
  if (sameOrigin(c, webOrigin)) return true;
  return Boolean(c.req.header("authorization")?.startsWith("Bearer ") && !c.req.header("cookie"));
}

/** The request's JSON body (16 KB cap); undefined when it is too large or not JSON. */
export async function readJson(c: Context): Promise<unknown> {
  const raw = await readBoundedBody(c.req.raw, MAX_BODY_BYTES);
  if (raw === null) return undefined;
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return undefined;
  }
}
