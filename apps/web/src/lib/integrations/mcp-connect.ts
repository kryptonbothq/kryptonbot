// Modified for the Krypton fork, October 2026: application identity and runtime namespace; a closed
// popup is not a cancelled sign-in (provider pages with COOP make popup.closed read true while the
// window is still open), so the flow keeps waiting for the real result until timeout, Cancel, or
// the popup reading closed while this page has focus again (the user really closed it).
import type { RpcInput, RpcOutput } from "@krypton/contracts";
import { MCP_SIGNIN_WINDOW_PREFIX } from "@krypton/contracts";
import { MCP_OAUTH_CALLBACK_PATH } from "../auth/sign-in-next";
import { desktopBridge } from "../platform/desktop";
import type { RpcClient } from "../query/rpc";
import { createSpaceRpc, selectedSpaceId } from "../query/rpc";
import { desktopConnect, usesDesktopBrowserConnect } from "../desktop-connect"; // Krypton fork hook
import { MCP_OAUTH_CHANNEL } from "./mcp-oauth-channel";

export { MCP_OAUTH_CHANNEL } from "./mcp-oauth-channel";

const MCP_OAUTH_TIMEOUT_MS = 2 * 60 * 1000;
/** How often the server is asked whether the sign-in finished once the popup looks closed. */
const MCP_OAUTH_STATUS_POLL_MS = 2500;
/** How often a closed-looking popup is checked against this page's focus. */
const MCP_OAUTH_FOCUS_POLL_MS = 500;
/** Re-enable retry in the UI if a system-browser sign-in has not returned quickly. */
const SYSTEM_BROWSER_SLOW_MS = 5_000;
/** The main process closes a captured popup just before its message reaches us. */
const CAPTURE_GRACE_MS = 500;

export type McpOauthResult =
  | "connected"
  | "cancelled"
  | "already_connected"
  | "authorization_not_requested";

/** The sign-in waiting on its popup, for the "Finish signing in" note and its Cancel button. */
export type McpSignInWaiting = { serverId: string; cancel: () => void };

// ponytail: one module store, since only one sign-in popup can be open at a time.
let waiting: McpSignInWaiting | null = null;
const listeners = new Set<() => void>();
function setWaiting(next: McpSignInWaiting | null) {
  waiting = next;
  for (const listener of listeners) listener();
}
export function subscribeMcpSignIn(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function mcpSignInWaiting(): McpSignInWaiting | null {
  return waiting;
}

/** Where providers send the user back; a pre-registered client must allow it. */
export function mcpOAuthRedirectUri(): string {
  return `${window.location.origin}${MCP_OAUTH_CALLBACK_PATH}`;
}

/**
 * The desktop shell's sign-in window reads the code from a loopback redirect itself, so the
 * server may fall back to one for a provider that refuses the web callback. A browser popup
 * would only land on an address nothing answers.
 */
function capturesLoopback(): true | undefined {
  const desktop = desktopBridge();
  // An older desktop app has no loopback capture to report the code with.
  return desktop?.mcpBrowser && desktop.oauth ? true : undefined;
}

/** `redirectIfBlocked` is false for a sign-in started without a click of its own: a blocked popup then stays put. */
type SignInOptions = { redirectIfBlocked?: boolean };

type ConnectOptions = SignInOptions & {
  botId?: string;
  expectedEndpoint?: string;
  signal?: AbortSignal;
  onSlow?: () => void;
};

/** Desktop apps whose OS delivers `krypton://` links sign in through the user's regular browser. */
function desktopBrowserClient(): "desktop" | undefined {
  return desktopBridge()?.mcpBrowser?.open ? "desktop" : undefined;
}

/** Run the browser OAuth flow for an MCP server: request an authorization URL,
 * open the user's regular browser (on desktop when supported) or a popup, and
 * wait until completion arrives or the sign-in is cancelled.
 *
 * The BroadcastChannel (not window.opener) is the completion signal in web
 * popups because provider login pages with COOP sever the opener link.
 *
 * The second argument is the Space the sign-in is for (unset follows the selected one); the
 * Krypton callers may pass `ConnectOptions` there instead. */
export async function connectMcpOauth(
  serverId: string,
  spaceOrOptions?: string | null | ConnectOptions,
  card?: RpcInput<"mcp/oauth/begin">["card"],
  moreOptions: ConnectOptions = {},
): Promise<McpOauthResult> {
  const optionsInSecond = typeof spaceOrOptions === "object" && spaceOrOptions !== null;
  const spaceId =
    optionsInSecond || spaceOrOptions === undefined ? selectedSpaceId() : spaceOrOptions;
  const options = optionsInSecond ? spaceOrOptions : moreOptions;
  const client = createSpaceRpc(spaceId);
  // Krypton fork hook: the desktop app signs in in the system browser (desktop-connect.ts).
  if (usesDesktopBrowserConnect()) return connectMcpOauthInBrowser(serverId, client, card, options);
  const started = await client.mcp.oauth.begin({
    serverId,
    expectedEndpoint: options?.expectedEndpoint,
    botId: options?.botId,
    card,
    client: desktopBrowserClient(),
    redirectUri: mcpOAuthRedirectUri(),
    capturesLoopback: capturesLoopback(),
  });
  if (started.status !== "authorization_required") return started.status;
  return await signIn(serverId, started, client, spaceId, options);
}

/** True once the server holds a grant for this server (the callback finished somewhere). */
async function signedIn(serverId: string, client: RpcClient): Promise<boolean> {
  try {
    const rows = await client.mcp.servers.list();
    return rows.some((row) => row.id === serverId && row.oauthStatus === "connected");
  } catch {
    return false;
  }
}

/** Adds a remote MCP server by URL, or reuses the one already added, and signs in to it. The
 * bot gets the server once the sign-in finishes, even when it finishes in this tab instead. */
export async function connectMcpEndpoint(
  input: {
    name: string;
    card?: RpcInput<"mcp/servers/connect">["card"];
    account?: RpcInput<"mcp/servers/connect">["account"];
    offerSetup?: boolean;
    onServer?: (result: RpcOutput<"mcp/servers/connect">) => void;
    endpoint: string;
    botId?: string;
    spaceId?: string | null;
    signal?: AbortSignal;
    onSlow?: () => void;
  },
  options: SignInOptions = {},
): Promise<McpOauthResult> {
  const { spaceId = selectedSpaceId(), signal, onSlow, onServer, ...rest } = input;
  const client = createSpaceRpc(spaceId);
  const result = await client.mcp.servers.connect({
    ...rest,
    client: desktopBrowserClient(),
    redirectUri: mcpOAuthRedirectUri(),
    capturesLoopback: capturesLoopback(),
  });
  onServer?.(result);
  if (result.setupRequired) return "cancelled";
  const { server, signIn: started } = result;
  if (started.status !== "authorization_required") return started.status;
  // Krypton fork hook: the desktop app signs in in the system browser (desktop-connect.ts), with
  // a fresh app-return session for the server that was just added.
  if (usesDesktopBrowserConnect())
    return connectMcpOauthInBrowser(server.id, client, input.card, { botId: input.botId, signal });
  return await signIn(server.id, started, client, spaceId, { ...options, signal, onSlow });
}

async function signIn(
  serverId: string,
  started: { sessionId: string; authorizationUrl: string },
  client: RpcClient,
  spaceId: string | null,
  options?: SignInOptions & { signal?: AbortSignal; onSlow?: () => void },
): Promise<McpOauthResult> {
  const browser = desktopBridge()?.mcpBrowser;
  if (browser?.open) {
    return await signInInSystemBrowser(
      { open: browser.open, cancel: browser.cancel, onOAuthCallback: browser.onOAuthCallback },
      serverId,
      started,
      client,
      options,
    );
  }
  return await signInInPopup(serverId, started, client, spaceId, options);
}

type DesktopMcpBrowser = NonNullable<NonNullable<ReturnType<typeof desktopBridge>>["mcpBrowser"]>;

async function signInInSystemBrowser(
  browser: {
    open: NonNullable<DesktopMcpBrowser["open"]>;
    cancel: DesktopMcpBrowser["cancel"];
    onOAuthCallback: DesktopMcpBrowser["onOAuthCallback"];
  },
  serverId: string,
  started: { sessionId: string; authorizationUrl: string },
  client: RpcClient,
  options?: { signal?: AbortSignal; onSlow?: () => void },
): Promise<McpOauthResult> {
  if (options?.signal?.aborted) return "cancelled";
  return await new Promise<McpOauthResult>((resolve, reject) => {
    const channel = new BroadcastChannel(MCP_OAUTH_CHANNEL);
    let settled = false;
    let captured = false;
    const onAbort = () => finish("cancelled");
    const finish = (result: McpOauthResult | Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutTimer);
      window.clearTimeout(slowTimer);
      options?.signal?.removeEventListener("abort", onAbort);
      channel.close();
      releaseCallback();
      if (!captured) void browser.cancel?.(started.sessionId);
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    options?.signal?.addEventListener("abort", onAbort, { once: true });
    const slowTimer = options?.onSlow
      ? window.setTimeout(() => {
          if (!settled && !captured) options.onSlow?.();
        }, SYSTEM_BROWSER_SLOW_MS)
      : 0;
    const timeoutTimer = window.setTimeout(() => {
      finish("cancelled");
    }, MCP_OAUTH_TIMEOUT_MS);
    const releaseCallback = browser.onOAuthCallback((callback) => {
      if (callback.serverId !== serverId || callback.state !== started.sessionId) return;
      if (captured || settled) return;
      captured = true;
      window.clearTimeout(timeoutTimer);
      window.clearTimeout(slowTimer);
      if (callback.code === null) return finish("cancelled");
      void client.mcp.oauth
        .complete({ sessionId: started.sessionId, code: callback.code, state: started.sessionId })
        .then(
          (result) => {
            if (settled) return;
            if (result.cardError) return finish(new Error(result.cardError));
            channel.postMessage({ type: "mcp-oauth-complete", sessionId: started.sessionId });
            finish("connected");
          },
          (error: unknown) => finish(error instanceof Error ? error : new Error(String(error))),
        );
    });
    void browser
      .open(serverId, started.authorizationUrl, started.sessionId)
      .catch((error: unknown) => {
        finish(error instanceof Error ? error : new Error(String(error)));
      });
  });
}

/** Run the browser OAuth popup flow for an MCP server: request an authorization URL, open the
 * popup, and wait until the callback page broadcasts completion, the server reports the grant,
 * the user presses Cancel, or two minutes pass.
 *
 * The BroadcastChannel (not window.opener) is the completion signal because provider login pages
 * with COOP sever the opener link; for the same reason popup.closed only starts status checks. The
 * desktop shell gives each server its own browser session, so its popup never reaches the callback
 * page; the main process captures the code and reports it instead. */
async function signInInPopup(
  serverId: string,
  started: { sessionId: string; authorizationUrl: string },
  client: RpcClient,
  spaceId: string | null,
  options: SignInOptions & { signal?: AbortSignal } = {},
): Promise<McpOauthResult> {
  const { signal } = options;
  if (signal?.aborted) return "cancelled";
  // The callback page finishes the sign-in in this Space, in a popup or after this tab leaves.
  const spaceKey = `${MCP_OAUTH_CHANNEL}:${started.sessionId}`;
  try {
    localStorage.setItem(spaceKey, spaceId ?? "");
  } catch {
    // Without storage the callback page finishes in the selected Space, as before.
  }
  const browser = desktopBridge()?.mcpBrowser;
  const popup = window.open(
    started.authorizationUrl,
    // The desktop shell gives a per-server window its own browser session.
    browser
      ? `${MCP_SIGNIN_WINDOW_PREFIX}${serverId}`
      : `${MCP_OAUTH_CHANNEL}:${started.sessionId}`,
    "popup,width=560,height=720",
  );
  if (!popup) {
    // Popup blocked: navigate this tab instead; the callback page returns to /app.
    if (options.redirectIfBlocked !== false) window.location.assign(started.authorizationUrl);
    return "cancelled";
  }
  waiting?.cancel();
  return await new Promise<McpOauthResult>((resolve, reject) => {
    const channel = new BroadcastChannel(MCP_OAUTH_CHANNEL);
    let settled = false;
    let checking = false;
    const onAbort = () => {
      popup.close();
      finish("cancelled");
    };
    let captured = false;
    let pollTimer = 0;
    let timeoutTimer = 0;
    let unsubscribe: (() => void) | undefined;
    const finish = (result: McpOauthResult | Error) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      // The desktop shell finishes here; a browser sign-in leaves it for the callback page.
      if (browser) {
        try {
          localStorage.removeItem(spaceKey);
        } catch {
          // A key left behind only names a finished sign-in's Space.
        }
      }
      window.clearInterval(pollTimer);
      window.clearTimeout(timeoutTimer);
      channel.close();
      unsubscribe?.();
      if (waiting?.serverId === serverId) setWaiting(null);
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const cancel = () => {
      try {
        popup.close();
      } catch {
        // A cross-origin popup may refuse; the result is still "cancelled".
      }
      finish("cancelled");
    };
    setWaiting({ serverId, cancel });
    let lastCheck = 0;
    pollTimer = window.setInterval(() => {
      if (!popup.closed) return;
      // COOP makes an open popup read as closed, but it keeps focus until the user really
      // closes it: closed while this page has focus again means the user gave up.
      if (document.hasFocus()) {
        if (!browser) return finish("cancelled");
        // A captured sign-in closes the popup as it hands over the code; give that message its
        // turn before counting the closed window as a cancel.
        window.clearInterval(pollTimer);
        window.setTimeout(() => {
          if (captured || settled) return;
          popup.close();
          finish("cancelled");
        }, CAPTURE_GRACE_MS);
        return;
      }
      if (checking || Date.now() - lastCheck < MCP_OAUTH_STATUS_POLL_MS) return;
      checking = true;
      lastCheck = Date.now();
      void signedIn(serverId, client).then((done) => {
        checking = false;
        if (done) finish("connected");
      });
    }, MCP_OAUTH_FOCUS_POLL_MS);
    timeoutTimer = window.setTimeout(cancel, MCP_OAUTH_TIMEOUT_MS);
    channel.onmessage = (event: MessageEvent) => {
      const message = event.data as { type?: string; sessionId?: string; message?: string } | null;
      if (message?.sessionId !== started.sessionId) return;
      const type = message?.type;
      if (type === "mcp-oauth-failed") {
        finish(new Error(message?.message));
        return;
      }
      if (type !== "mcp-oauth-complete") return;
      finish("connected");
    };
    const complete = (code: string | null) => {
      // A sign-in session completes only once; ignore a repeated report.
      if (captured || settled) return;
      captured = true;
      window.clearTimeout(timeoutTimer);
      if (code === null) return finish("cancelled");
      void client.mcp.oauth
        .complete({ sessionId: started.sessionId, code, state: started.sessionId })
        .then(
          (result) => {
            if (settled) return;
            if (result.cardError) return finish(new Error(result.cardError));
            // Other open views refresh on the same signal the callback page sends.
            channel.postMessage({ type: "mcp-oauth-complete", sessionId: started.sessionId });
            finish("connected");
          },
          (error: unknown) => finish(error instanceof Error ? error : new Error(String(error))),
        );
    };
    const releaseCallback = browser?.onOAuthCallback((callback) => {
      if (callback.serverId !== serverId || callback.state !== started.sessionId) return;
      complete(callback.code);
    });
    // A provider sent back to a loopback address is captured as any loopback sign-in is; the
    // state says it is this one.
    const releaseLoopback = browser
      ? desktopBridge()?.oauth?.onCallback((callback) => {
          if (callback.state === started.sessionId) complete(callback.code);
        })
      : undefined;
    unsubscribe = () => {
      releaseCallback?.();
      releaseLoopback?.();
    };
  });
}

/**
 * Krypton fork, November 2026: the desktop app's MCP sign-in. It starts in the app-return mode (an
 * "m." session, as the mobile app's), runs in the system browser and finishes here with this
 * window's session. "Finish signing in" and its Cancel show while the browser is open.
 */
async function connectMcpOauthInBrowser(
  serverId: string,
  client: RpcClient,
  card?: RpcInput<"mcp/oauth/begin">["card"],
  options: ConnectOptions = {},
): Promise<McpOauthResult> {
  if (options.signal?.aborted) return "cancelled";
  const started = await client.mcp.oauth.begin({
    serverId,
    expectedEndpoint: options.expectedEndpoint,
    botId: options.botId,
    card,
    redirectUri: mcpOAuthRedirectUri(),
    client: "mobile",
  });
  if (started.status !== "authorization_required") return started.status;
  waiting?.cancel();
  const controller = new AbortController();
  options.signal?.addEventListener("abort", () => controller.abort(), { once: true });
  const { answer } = await desktopConnect("mcp", started.authorizationUrl, controller.signal);
  setWaiting({ serverId, cancel: () => controller.abort() });
  try {
    const values = await answer;
    const code = values?.get("mcp_code");
    if (!code || values?.get("mcp_state") !== started.sessionId) return "cancelled";
    await client.mcp.oauth.complete({
      sessionId: started.sessionId,
      code,
      state: started.sessionId,
    });
    return "connected";
  } finally {
    if (waiting?.serverId === serverId) setWaiting(null);
  }
}
