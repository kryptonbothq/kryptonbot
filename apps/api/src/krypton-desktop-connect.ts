// Krypton fork, November 2026 (owner: "my save facebook is on my browser"): integration sign-ins
// started in the desktop app (ads, Sign in with GitHub, MCP OAuth) run in the system browser,
// where the person's Google, Facebook and GitHub sign-ins and passkeys live, and come back to the
// app that started them. The browser has neither the app's Krypton session nor a pending cookie,
// so it never finishes anything itself:
//
// 1. The app (its renderer is the web origin, signed in) starts the flow in its app-return mode
//    (ads client "desktop", MCP client "mobile": an "m." state; GitHub's signed state as is), then
//    registers it here: POST /desktop-connect with the provider URL (only one this server minted for
//    this member: kryptonDesktopConnectMinted) and a 127.0.0.1 redirect the
//    desktop main process listens on. It gets back a krypton.bot open link carrying that redirect
//    and a fresh handle as state: the shape every installed desktop build's browser bridge
//    (desktop.oauth.open) accepts, so no desktop release is needed.
// 2. The browser opens the link once (GET /desktop-connect/open), which forwards it to the
//    provider. The provider's callback lands on the usual return (app-return or the GitHub
//    callback); for a registered state it stores the answer here and sends the browser to the
//    loopback with a one-time ticket instead (divert), which the desktop hands to the renderer.
// 3. The renderer redeems the ticket (POST /desktop-connect/redeem): only the user and workspace
//    that registered the flow, once, within ten minutes. The answer is what the mobile app gets
//    (an encrypted ads relay, GitHub's or the MCP server's code), and the renderer finishes with
//    the routes that already re-check user, workspace and state (ads complete, GitHub and MCP
//    oauthComplete). An attacker's link signs the victim in for the attacker's registration, whose
//    ticket goes to the victim's own loopback and only the attacker could redeem: nothing crosses.
// ponytail: in memory, like the ads mobile states; one API process. Move to a table if the API
// ever runs as several replicas (a redeem on another replica would answer "expired").
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Actor } from "@krypton/contracts";
import type { Context, Hono } from "hono";
import { KRYPTON_API_PREFIX, readJson, sameOrigin } from "./krypton-mailbux-http.js";

export const KRYPTON_DESKTOP_CONNECT_PATH = `${KRYPTON_API_PREFIX}/desktop-connect`;
export const KRYPTON_DESKTOP_CONNECT_OPEN_PATH = `${KRYPTON_DESKTOP_CONNECT_PATH}/open`;
export const KRYPTON_DESKTOP_CONNECT_REDEEM_PATH = `${KRYPTON_DESKTOP_CONNECT_PATH}/redeem`;
/** As long as the desktop main process keeps its loopback open. */
export const KRYPTON_DESKTOP_CONNECT_TTL_MS = 10 * 60_000;
const PER_USER = 8;
const MAX_ENTRIES = 10_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** The values a provider's answer may carry on to the app, each bounded (no free-form query). */
const ANSWER_KEYS = [
  "ads",
  "result",
  "state",
  "relay",
  "github_code",
  "github_state",
  "github_error",
  "mcp_code",
  "mcp_state",
  "mcp_error",
];
const ANSWER_VALUE_MAX = 2048;

/**
 * Provider sign-in URLs this server handed out, by their state: the only URLs a registration may
 * open, so /open never forwards anywhere a member chose. Recorded by ads connect (app return),
 * GitHub's oauthStart and MCP oauth.begin.
 */
const minted = new Map<string, { url: string; userId: string; spaceId: string; until: number }>();

/** Called where a provider sign-in URL is made for `actor`; keyed by its state. */
export function kryptonDesktopConnectMinted(
  actor: Pick<Actor, "userId" | "spaceId">,
  url: string,
  now = Date.now(),
): void {
  let href: URL;
  try {
    href = new URL(url);
  } catch {
    return;
  }
  const state = href.searchParams.get("state");
  if (!state || state.length > 1024) return;
  for (const [key, entry] of minted) if (entry.until <= now) minted.delete(key);
  // ponytail: oldest first out at the cap; a sign-in older than the cap's churn re-mints on retry.
  while (minted.size >= MAX_ENTRIES) minted.delete(minted.keys().next().value!);
  minted.set(state, {
    url: href.href,
    userId: actor.userId,
    spaceId: actor.spaceId,
    until: now + KRYPTON_DESKTOP_CONNECT_TTL_MS,
  });
}

function mintedFor(state: string, url: string, actor: Actor, now = Date.now()): boolean {
  const entry = minted.get(state);
  return Boolean(
    entry &&
      entry.until > now &&
      entry.url === url &&
      entry.userId === actor.userId &&
      entry.spaceId === actor.spaceId,
  );
}
export type KryptonDesktopConnectKind = "ads" | "github" | "mcp";

interface Entry {
  userId: string;
  spaceId: string;
  state: string;
  url: string;
  redirectUri: string;
  expiresAt: number;
  opened: boolean;
  answer?: Record<string, string>;
  ticketHash?: Buffer;
}

export interface KryptonDesktopConnectDeps {
  sessionActor: (request: Request) => Promise<Actor | null>;
  webOrigin: string;
  now?: () => number;
}

export interface KryptonDesktopConnect {
  /**
   * The loopback link for a provider's answer to a registered desktop sign-in (the answer is
   * kept for the redeem), or null when the state is not one: the return then goes on as before.
   */
  divert(state: string, answer: Record<string, string>): string | null;
}

/** Only loopback callbacks the desktop main process listens on (as the Google sign-in's). */
export function kryptonDesktopRedirectValid(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 256) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
      Number(url.port) >= 1024 &&
      url.pathname === "/callback" &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

const hashOf = (value: string) => createHash("sha256").update(value, "utf8").digest();
const token = () => randomBytes(32).toString("base64url");

function noStore(c: Context) {
  c.header("cache-control", "no-store");
  c.header("referrer-policy", "no-referrer");
}

const PAGE = (title: string, text: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
    box-sizing: border-box; text-align: center; background: Canvas; color: CanvasText; }
  main { max-width: 26rem; display: grid; gap: 12px; }
  h1 { font-size: 1.25rem; margin: 0; }
  p { margin: 0; line-height: 1.5; opacity: .8; }
</style>
</head>
<body><main><h1>${title}</h1><p>${text}</p></main></body>
</html>`;
const EXPIRED_PAGE = PAGE(
  "This sign-in link has expired",
  "Return to the Krypton app and connect again. Each link opens once.",
);

export function mountKryptonDesktopConnect(
  app: Hono,
  deps: KryptonDesktopConnectDeps,
): KryptonDesktopConnect {
  const now = deps.now ?? Date.now;
  const webOrigin = new URL(deps.webOrigin).origin;
  const entries = new Map<string, Entry>();
  const byState = new Map<string, string>();

  function sweep() {
    const at = now();
    for (const [handle, entry] of entries)
      if (entry.expiresAt <= at) {
        entries.delete(handle);
        if (byState.get(entry.state) === handle) byState.delete(entry.state);
      }
  }
  function drop(handle: string) {
    const entry = entries.get(handle);
    entries.delete(handle);
    if (entry && byState.get(entry.state) === handle) byState.delete(entry.state);
  }
  function live(handle: string): Entry | null {
    sweep();
    return entries.get(handle) ?? null;
  }

  app.post(KRYPTON_DESKTOP_CONNECT_PATH, async (c) => {
    noStore(c);
    if (!sameOrigin(c, webOrigin)) return c.json({ error: "Forbidden" }, 403);
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const body = (await readJson(c)) as
      | { kind?: unknown; url?: unknown; redirectUri?: unknown }
      | undefined;
    const kind = body?.kind;
    if (kind !== "ads" && kind !== "github" && kind !== "mcp")
      return c.json({ error: "Invalid request" }, 400);
    if (!kryptonDesktopRedirectValid(body?.redirectUri))
      return c.json({ error: "Invalid request" }, 400);
    let url: URL;
    try {
      url = new URL(typeof body?.url === "string" && body.url.length <= 8192 ? body.url : "");
    } catch {
      return c.json({ error: "Invalid request" }, 400);
    }
    const state = url.searchParams.get("state") ?? "";
    if (url.protocol !== "https:" || url.username || url.password || !state || state.length > 1024)
      return c.json({ error: "Invalid request" }, 400);
    if (!mintedFor(state, url.href, actor)) return c.json({ error: "Invalid request" }, 400);
    sweep();
    // One sign-in at a time per member, as the app runs them: a newer one replaces any still
    // waiting (cancelled, abandoned, a busy port's retry), so nothing piles up.
    for (const [handle, entry] of entries)
      if (entry.userId === actor.userId && !entry.answer) drop(handle);
    let mine = 0;
    for (const entry of entries.values()) if (entry.userId === actor.userId) mine += 1;
    if (mine >= PER_USER || entries.size >= MAX_ENTRIES)
      return c.json({ error: "rate_limited" }, 429);
    const previous = byState.get(state);
    if (previous) drop(previous);
    const handle = token();
    entries.set(handle, {
      userId: actor.userId,
      spaceId: actor.spaceId,
      state,
      url: url.href,
      redirectUri: body!.redirectUri as string,
      expiresAt: now() + KRYPTON_DESKTOP_CONNECT_TTL_MS,
      opened: false,
    });
    byState.set(state, handle);
    const open = new URL(KRYPTON_DESKTOP_CONNECT_OPEN_PATH, webOrigin);
    // The browser bridge listens on redirect_uri and accepts only this state back.
    open.searchParams.set("state", handle);
    open.searchParams.set("redirect_uri", body!.redirectUri as string);
    return c.json({ url: open.href, state: handle });
  });

  // Session-less: the system browser. Opens once, so the link never works as a redirector.
  app.get(KRYPTON_DESKTOP_CONNECT_OPEN_PATH, (c) => {
    noStore(c);
    const handle = c.req.query("state") ?? "";
    const entry = TOKEN.test(handle) ? live(handle) : null;
    if (!entry || entry.opened || entry.answer) {
      c.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'");
      return c.html(EXPIRED_PAGE, 410);
    }
    entry.opened = true;
    return c.redirect(entry.url, 303);
  });

  app.post(KRYPTON_DESKTOP_CONNECT_REDEEM_PATH, async (c) => {
    noStore(c);
    if (!sameOrigin(c, webOrigin)) return c.json({ error: "Forbidden" }, 403);
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const body = (await readJson(c)) as { state?: unknown; ticket?: unknown } | undefined;
    const handle = typeof body?.state === "string" ? body.state : "";
    const ticket = typeof body?.ticket === "string" ? body.ticket : "";
    if (!TOKEN.test(handle) || !TOKEN.test(ticket)) return c.json({ error: "expired" }, 400);
    const entry = live(handle);
    if (
      !entry?.answer ||
      !entry.ticketHash ||
      !timingSafeEqual(entry.ticketHash, hashOf(ticket)) ||
      entry.userId !== actor.userId ||
      entry.spaceId !== actor.spaceId
    )
      return c.json({ error: "expired" }, 400);
    // Spent whoever asks right: the person, or a replay of the same request.
    drop(handle);
    return c.json({ answer: entry.answer });
  });

  return {
    divert(state, answer) {
      const handle = state ? byState.get(state) : undefined;
      const entry = handle ? live(handle) : null;
      if (!handle || !entry) return null;
      // One answer per registration: a second callback for the state is refused, not swapped in.
      if (entry.answer || !entry.opened) {
        drop(handle);
        return EXPIRED_REDIRECT;
      }
      const ticket = token();
      entry.answer = Object.fromEntries(
        ANSWER_KEYS.flatMap((key) =>
          typeof answer[key] === "string" ? [[key, answer[key].slice(0, ANSWER_VALUE_MAX)]] : [],
        ),
      );
      entry.ticketHash = hashOf(ticket);
      const target = new URL(entry.redirectUri);
      target.searchParams.set("code", ticket);
      target.searchParams.set("state", handle);
      return target.href;
    },
  };
}

/** Where a refused second answer goes: the expired page, never the loopback. */
const EXPIRED_REDIRECT = `${KRYPTON_DESKTOP_CONNECT_OPEN_PATH}?state=expired`;
