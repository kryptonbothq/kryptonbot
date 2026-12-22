// Added for the Krypton fork, November 2026: Continue with Google / Apple. In a browser, Better Auth's
// redirect. In the desktop app, the system browser (Google refuses embedded browsers): the app opens
// /desktop-sign-in with a PKCE challenge and a 127.0.0.1 redirect the main process listens on, the
// browser signs in and sends back a one-time code, and the app spends code plus verifier for its own
// session. Desktop builds without the browser bridge, and local http servers, keep the in-app popup.
import { t } from "@lingui/core/macro";
import { authClient } from "./auth/auth";
import { desktopBridge } from "./platform/desktop";
import { DESKTOP_SIGN_IN_TIMEOUT_MS, usesDesktopBrowserSignIn } from "./desktop-connect";
import { runSsoFlow } from "./auth/browser-sign-in";

export type SocialProvider = "google" | "apple";
type SocialResult = { error: { message?: string; code?: string } | null };

export const DESKTOP_SIGN_IN_PATH = "/desktop-sign-in";
const DESKTOP_RETURN = "/api/v1/krypton/desktop-return";
const LOOPBACK_PORT_MIN = 49152;
const LOOPBACK_PORT_SPAN = 16_000;

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return base64Url(bytes);
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

// Lives in desktop-connect.ts, which must not load the auth client (query.ts imports it).
export { DESKTOP_SIGN_IN_TIMEOUT_MS, usesDesktopBrowserSignIn } from "./desktop-connect";

/** Starts Continue with Google / Apple from the sign-in or sign-up page. */
export async function startSocialSignIn(
  provider: SocialProvider,
  next: string | null,
  /** Desktop only: gets a cancel function while the system browser is open, null once it is over. */
  onDesktopPending?: (cancel: (() => void) | null) => void,
): Promise<SocialResult> {
  if (usesDesktopBrowserSignIn()) return desktopBrowserSignIn(provider, onDesktopPending);
  const errorPath = window.location.pathname === "/sign-up" ? "/sign-up" : "/sign-in";
  return runSsoFlow(
    (disableRedirect, callbackURL) =>
      authClient.signIn.social({
        provider,
        disableRedirect,
        callbackURL: callbackURL(next === "/integrations/setup" ? next : "/app"),
        newUserCallbackURL: callbackURL("/onboarding"),
        errorCallbackURL: callbackURL(errorPath),
      }),
    ["/app", "/onboarding", "/integrations/setup", "/sign-in", "/sign-up"],
  );
}

async function desktopBrowserSignIn(
  provider: SocialProvider,
  onPending?: (cancel: (() => void) | null) => void,
): Promise<SocialResult> {
  const oauth = desktopBridge()!.oauth!;
  const verifier = randomToken();
  const state = randomToken();
  const port = LOOPBACK_PORT_MIN + Math.floor(Math.random() * LOOPBACK_PORT_SPAN);
  const url = new URL(DESKTOP_SIGN_IN_PATH, window.location.origin);
  url.searchParams.set("provider", provider);
  url.searchParams.set("redirect_uri", `http://127.0.0.1:${port}/callback`);
  url.searchParams.set("state", state);
  url.searchParams.set("challenge", await pkceChallenge(verifier));
  let settle: (result: SocialResult) => void = () => undefined;
  const done = new Promise<SocialResult>((resolve) => {
    settle = resolve;
  });
  let received = false;
  const stopCallback = oauth.onCallback((callback) => {
    if (callback.state !== state) return;
    // The main process refocuses the window after the callback; a slow exchange must not stall.
    received = true;
    if (callback.error) return finish({ error: { code: callback.error } });
    void consumeDesktopCode(callback.code, verifier).then(
      () => {
        window.location.assign("/app");
        finish({ error: null });
      },
      () => finish({ error: { message: t`Could not continue` } }),
    );
  });
  // Returning focus never cancels: 2FA and passkeys take time. The person can cancel from the
  // button area; otherwise only the long expiry (matching the main process's) gives up.
  const expiry = window.setTimeout(() => {
    if (received) return;
    void oauth.cancel?.(url.href);
    finish({ error: { message: t`Sign-in did not finish in the browser. Try again.` } });
  }, DESKTOP_SIGN_IN_TIMEOUT_MS);
  function finish(result: SocialResult) {
    stopCallback();
    window.clearTimeout(expiry);
    onPending?.(null);
    settle(result);
  }
  onPending?.(() => {
    void oauth.cancel?.(url.href);
    finish({ error: null });
  });
  try {
    await oauth.open!(url.href);
  } catch {
    finish({ error: { message: t`Could not continue` } });
  }
  return done;
}

async function consumeDesktopCode(code: string, verifier: string): Promise<void> {
  const response = await fetch(`${DESKTOP_RETURN}/consume`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, verifier }),
  });
  if (!response.ok) throw new Error("desktop return refused");
}

/** Only loopback callbacks the desktop main process listens on. */
export function desktopRedirectValid(value: string | null): value is string {
  if (!value) return false;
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

/** The browser half: once signed in, asks for the desktop app's code and sends it to the loopback. */
export async function finishDesktopSignIn(params: {
  redirectUri: string;
  state: string;
  challenge: string;
}): Promise<string> {
  const response = await fetch(DESKTOP_RETURN, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ challenge: params.challenge }),
  });
  const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
  if (!response.ok || typeof body?.code !== "string") throw new Error("desktop return refused");
  const target = new URL(params.redirectUri);
  target.searchParams.set("code", body.code);
  target.searchParams.set("state", params.state);
  return target.href;
}
