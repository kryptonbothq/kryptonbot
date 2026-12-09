// Krypton fork, November 2026 (owner: "my save facebook is on my browser"): in the desktop app,
// integration sign-ins (ads, Sign in with GitHub, MCP OAuth) run in the system browser, where the
// person's Google, Facebook and GitHub sign-ins live, and come back here. The server keeps the
// browser's answer for this user and workspace; the desktop main process catches the one-time
// ticket on a 127.0.0.1 loopback (its browser bridge, in every installed build) and this window
// redeems it with its own session. See apps/api/src/krypton-desktop-connect.ts.
import { desktopBridge } from "./platform/desktop";
import { withSpaceHeaders } from "./query/rpc";

export const DESKTOP_SIGN_IN_TIMEOUT_MS = 10 * 60_000;

/** The desktop app with the system-browser bridge, on an https server the browser can reach. */
export function usesDesktopBrowserSignIn(): boolean {
  return Boolean(desktopBridge()?.oauth?.open) && window.location.protocol === "https:";
}

export type DesktopConnectKind = "ads" | "github" | "mcp";

const PATH = "/api/v1/krypton/desktop-connect";
const LOOPBACK_PORT_MIN = 49152;
const LOOPBACK_PORT_SPAN = 16_000;
/** A busy port fails the browser bridge's listen; another one is tried. */
const ATTEMPTS = 3;

/** The desktop app with the system-browser bridge, on an https server the browser can reach. */
export const usesDesktopBrowserConnect = usesDesktopBrowserSignIn;

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: withSpaceHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(body),
  });
  const answer = (await response.json().catch(() => null)) as T | null;
  if (!response.ok || !answer) throw new Error(`desktop connect ${response.status}`);
  return answer;
}

// ponytail: one sign-in at a time, as the browser bridge and the web's popups allow.
let current: (() => void) | null = null;

/**
 * Opens a provider sign-in (`url`, started in its app-return mode) in the system browser; resolves
 * once it is open (throws when it could not be). `answer` then brings the values the mobile app's
 * return carries (ads state and relay or result, github_code and github_state, mcp_code and
 * mcp_state, or an error), or null when the person cancels, starts another, or ten minutes pass;
 * it rejects when this app could not take the answer.
 */
export async function desktopConnect(
  kind: DesktopConnectKind,
  url: string,
  signal?: AbortSignal,
): Promise<{ answer: Promise<URLSearchParams | null> }> {
  const oauth = desktopBridge()!.oauth!;
  current?.();
  let open = "";
  let state = "";
  for (let attempt = 1; ; attempt += 1) {
    const port = LOOPBACK_PORT_MIN + Math.floor(Math.random() * LOOPBACK_PORT_SPAN);
    ({ url: open, state } = await post<{ url: string; state: string }>(PATH, {
      kind,
      url,
      redirectUri: `http://127.0.0.1:${port}/callback`,
    }));
    if (signal?.aborted) return { answer: Promise.resolve(null) };
    let settle: (answer: URLSearchParams | null) => void = () => undefined;
    let fail: (error: Error) => void = () => undefined;
    const done = new Promise<URLSearchParams | null>((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });
    let received = false;
    const finish = (answer: URLSearchParams | Error | null) => {
      stopCallback();
      window.clearTimeout(expiry);
      signal?.removeEventListener("abort", cancel);
      if (current === cancel) current = null;
      if (answer instanceof Error) fail(answer);
      else settle(answer);
    };
    const cancel = () => {
      if (received) return;
      void oauth.cancel?.(open);
      finish(null);
    };
    const stopCallback = oauth.onCallback((callback) => {
      if (callback.state !== state || received) return;
      received = true;
      if (callback.error) return finish(null);
      void post<{ answer: Record<string, string> }>(`${PATH}/redeem`, {
        state,
        ticket: callback.code,
      }).then(
        ({ answer }) => finish(new URLSearchParams(answer)),
        // Signed in at the provider, refused here (too late, another workspace): say so.
        (error: Error) => finish(error),
      );
    });
    const expiry = window.setTimeout(cancel, DESKTOP_SIGN_IN_TIMEOUT_MS);
    signal?.addEventListener("abort", cancel, { once: true });
    current = cancel;
    try {
      await oauth.open!(open);
      return { answer: done };
    } catch (error) {
      finish(null);
      if (attempt >= ATTEMPTS) throw error;
    }
  }
}

/**
 * A catalog connector's vendor page (its result is the app's poll): on desktop the system browser,
 * a window name the desktop app never opens in-app; on the web the named popup as before.
 */
export function openConnectWindow(url: string, name: string, features: string) {
  return desktopBridge()
    ? window.open(url, "_blank", "noopener,noreferrer")
    : window.open(url, name, features);
}
