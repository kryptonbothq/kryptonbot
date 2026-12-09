// Krypton fork, November 2026: integration
// sign-ins (Sign in with GitHub) return to the app that started them. On desktop the system browser has
// neither the pending sign-in cookie nor the Krypton session, so the sign-in runs in the desktop
// app's own sign-in window, which shares the app's cookies; its return page is handed back to the
// main window. Works with installed desktop builds: the window name is one they already open in-app.
// Since the owner's 2026-11-04 ruling ("my save facebook is on my browser") the desktop app on an
// https server signs in in the system browser instead (desktop-connect.ts); this in-app window is
// left for a local http server, which the system browser's return cannot reach.
import { desktopBridge } from "./platform/desktop";

/** A window name every desktop build opens in-app with the app's session. */
const SIGN_IN_WINDOW = "krypton-app-connect";
const CHANNEL = "krypton-oauth-return";
/** Query keys of the return pages: GitHub (?github_code / ?github_error). */
const RETURN_KEYS = ["github_code", "github_error"];

/** Leave for a provider sign-in that comes back to this app. */
export function goToOAuth(url: string) {
  if (desktopBridge() && window.open(url, SIGN_IN_WINDOW, "popup,width=560,height=720")) return;
  window.location.assign(url);
}

/**
 * Run once at load. The sign-in window (inside the desktop app, without its bridge) hands its
 * return page to the main window and closes; the main window opens that page.
 */
export function relayOAuthReturn(view: Window = window): void {
  if (typeof BroadcastChannel === "undefined") return;
  if (desktopBridge()) {
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: MessageEvent<{ url?: unknown }>) => {
      const url = typeof event.data?.url === "string" ? event.data.url : "";
      // Only this app's own pages: the message comes from a same-origin window, but stay strict.
      if (url && new URL(url, view.location.href).origin === view.location.origin)
        view.location.assign(url);
    };
    return;
  }
  if (!/\bElectron\//.test(view.navigator.userAgent)) return;
  const params = new URLSearchParams(view.location.search);
  if (!RETURN_KEYS.some((key) => params.has(key))) return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ url: view.location.href });
  channel.close();
  view.close();
}
