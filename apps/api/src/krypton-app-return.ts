// Krypton fork, November 2026 (both editions): the HTTPS return of a sign-in started in the mobile
// app (ads, MCP OAuth, catalog connectors). The app's auth session catches this link before it
// loads (an iOS Universal Link, apple-app-site-association), so the server only sees it when no
// app did. It never hands a sign-in's answer on to the krypton:// scheme, which any app can
// register: an ads or MCP answer gets a page that says how to finish, and a catalog connect (its
// result is the app's poll of connections/complete) only closes an auth session that could not use
// HTTPS with krypton://integrations?connected=1, a marker the app never trusts and that names no
// code or token (it keeps the router from navigating on Android). Session-less on purpose, and nothing the vendor or provider sent is used.
import { KRYPTON_APP_RETURN_PATH, MOBILE_INTEGRATIONS_CALLBACK_URL } from "@krypton/contracts";
import type { Hono } from "hono";
import type { KryptonDesktopConnect } from "./krypton-desktop-connect.js";

/** Keys only an ads or MCP sign-in's answer carries; vendors of catalog connects never send them. */
const SIGN_IN_ANSWER_KEYS = ["ads", "relay", "mcp_code", "mcp_state", "mcp_error"];

const FINISH_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Finish in the Krypton app</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
    box-sizing: border-box; text-align: center; background: Canvas; color: CanvasText; }
  main { max-width: 26rem; display: grid; gap: 16px; }
  h1 { font-size: 1.25rem; margin: 0; }
  p { margin: 0; line-height: 1.5; opacity: .8; }
  a { display: inline-block; justify-self: center; min-height: 44px; box-sizing: border-box;
    padding: 12px 20px; border-radius: 999px; background: #111; color: #fff; text-decoration: none;
    font-weight: 600; }
  a:focus-visible { outline: 2px solid #3b82f6; outline-offset: 2px; }
  @media (prefers-color-scheme: dark) { a { background: #fff; color: #111; } }
</style>
</head>
<body>
<main>
  <h1>This sign-in could not return to the app</h1>
  <p>Update the Krypton app to the latest version and connect again, or connect this integration on the web.</p>
  <a href="/integrations">Connect on the web</a>
</main>
</body>
</html>`;

export function mountKryptonAppReturn(app: Hono, desktop?: KryptonDesktopConnect): void {
  app.get(KRYPTON_APP_RETURN_PATH, (c) => {
    c.header("referrer-policy", "no-referrer");
    c.header("cache-control", "no-store");
    const query = new URL(c.req.url).searchParams;
    // A sign-in the desktop app started in the system browser goes back to the desktop app.
    const loopback = desktop?.divert(
      query.get("state") ?? query.get("mcp_state") ?? "",
      Object.fromEntries(query),
    );
    if (loopback) return c.redirect(loopback, 303);
    if (SIGN_IN_ANSWER_KEYS.some((key) => query.has(key))) {
      c.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'");
      return c.html(FINISH_PAGE);
    }
    return c.redirect(`${MOBILE_INTEGRATIONS_CALLBACK_URL}?connected=1`, 303);
  });
}
