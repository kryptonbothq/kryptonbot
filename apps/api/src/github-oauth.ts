// Added for the Krypton fork, November 2026 (both editions): "Sign in with GitHub" for GitHub's
// official MCP server. Only on a server with a classic GitHub OAuth App (env
// KRYPTON_GITHUB_MCP_CLIENT_ID / KRYPTON_GITHUB_MCP_CLIENT_SECRET): Krypton Cloud has one, and a
// self-host registers its own with the callback <its public URL>/api/v1/krypton/github/callback.
// The state is signed, expires in ten minutes and names the user and the workspace that started
// the sign-in; only that same user in that same workspace can finish it. The callback only hands
// code and state to the signed-in web app, which finishes through mcp.github.oauthComplete: the
// token is checked and saved exactly like a pasted token. Tokens and the client secret are never
// logged, returned or put in an error message.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  GITHUB_OAUTH_CALLBACK_PATH,
  GITHUB_OAUTH_SCOPES,
  GitHubConnectInput,
} from "@krypton/contracts";
import { getLogger } from "@krypton/logging";
import type { Hono } from "hono";
import { gitHubFailure } from "./github-connect.js";
import type { KryptonDesktopConnect } from "./krypton-desktop-connect.js"; // Krypton fork hook

type Env = Record<string, string | undefined>;

export interface GitHubOAuthClient {
  clientId: string;
  clientSecret: string;
}

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
export const GITHUB_STATE_TTL_MS = 10 * 60_000;
const TOKEN_TIMEOUT_MS = 15_000;

/** The server's GitHub OAuth App, or null when either value is missing (token connect only). */
export function gitHubOAuthClient(env: Env = process.env): GitHubOAuthClient | null {
  const clientId = env.KRYPTON_GITHUB_MCP_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.KRYPTON_GITHUB_MCP_CLIENT_SECRET?.trim() ?? "";
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** The callback on this server's public URL (what the OAuth App must have registered). */
export const gitHubOAuthRedirectUri = (webOrigin: string): string =>
  new URL(GITHUB_OAUTH_CALLBACK_PATH, webOrigin).toString();

interface StateClaims {
  /** User and workspace that started the sign-in. */
  u: string;
  s: string;
  /** Read-only endpoint. */
  r: boolean;
  /** Expiry (ms). */
  e: number;
  n: string;
}

// ponytail: keyed by the OAuth App's own secret, so no new server secret; rotating it ends
// pending sign-ins, nothing else.
const sign = (client: GitHubOAuthClient, payload: string) =>
  createHmac("sha256", `github-oauth-state:${client.clientSecret}`)
    .update(payload)
    .digest("base64url");

export function issueGitHubState(
  client: GitHubOAuthClient,
  scope: { userId: string; spaceId: string },
  readOnly: boolean,
  now = Date.now(),
): string {
  const claims: StateClaims = {
    u: scope.userId,
    s: scope.spaceId,
    r: readOnly,
    e: now + GITHUB_STATE_TTL_MS,
    n: randomBytes(12).toString("base64url"),
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${payload}.${sign(client, payload)}`;
}

/** The sign-in's options when the state is ours, unexpired and this user's in this workspace. */
export function verifyGitHubState(
  client: GitHubOAuthClient,
  state: string,
  scope: { userId: string; spaceId: string },
  now = Date.now(),
): { readOnly: boolean } | null {
  const [payload, signature, extra] = state.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const want = Buffer.from(sign(client, payload));
  const got = Buffer.from(signature);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let claims: Partial<StateClaims>;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as StateClaims;
  } catch {
    return null;
  }
  if (
    claims.u !== scope.userId ||
    claims.s !== scope.spaceId ||
    typeof claims.e !== "number" ||
    claims.e < now
  )
    return null;
  return { readOnly: claims.r === true };
}

/**
 * PKCE verifier derived from the state, so a code only trades with the state it was issued for: a
 * leaked code (proxy log, history) finished under another user's own valid state is refused by
 * GitHub. ponytail: derived, not stored, so the flow stays stateless.
 */
const pkceVerifier = (client: GitHubOAuthClient, state: string) =>
  createHmac("sha256", `github-oauth-pkce:${client.clientSecret}`)
    .update(state)
    .digest("base64url");

export function gitHubAuthorizeUrl(
  client: GitHubOAuthClient,
  redirectUri: string,
  state: string,
): string {
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    scope: GITHUB_OAUTH_SCOPES,
    state,
    code_challenge: createHash("sha256").update(pkceVerifier(client, state)).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

/** Trades the code for the user's token, server side; throws the customer-facing failure. */
export async function exchangeGitHubCode(
  client: GitHubOAuthClient,
  code: string,
  redirectUri: string,
  state: string,
  doFetch: typeof fetch = fetch,
): Promise<string> {
  let body: Record<string, unknown>;
  try {
    const response = await doFetch(TOKEN_URL, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code,
        redirect_uri: redirectUri,
        code_verifier: pkceVerifier(client, state),
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    throw gitHubFailure("unreachable");
  }
  const token = typeof body.access_token === "string" ? body.access_token : "";
  if (!token) {
    // GitHub's error code only (bad_verification_code, redirect_uri_mismatch…), never its text.
    const reason = typeof body.error === "string" ? body.error.slice(0, 64) : "no_token";
    getLogger().warn("github oauth exchange refused", { reason });
    throw gitHubFailure("oauth");
  }
  // ponytail: a classic OAuth App's token never expires. An app that issues expiring tokens (a
  // GitHub App) is refused rather than saved to stop working in eight hours; add refresh if one
  // is ever wanted.
  if (body.refresh_token !== undefined || body.expires_in !== undefined) {
    getLogger().warn("github oauth app issues expiring tokens; use a classic OAuth App");
    throw gitHubFailure("oauth");
  }
  if (!GitHubConnectInput.shape.token.safeParse(token).success) throw gitHubFailure("oauth");
  return token;
}

/**
 * GitHub's redirect: hands code and state (or the cancellation) to Integrations, where the signed-in
 * app finishes through mcp.github.oauthComplete with its session and workspace.
 */
export function mountGitHubOAuthCallback(
  app: Hono,
  webOrigin: string,
  desktop?: KryptonDesktopConnect, // Krypton fork hook
): void {
  app.get(GITHUB_OAUTH_CALLBACK_PATH, (c) => {
    const code = c.req.query("code") ?? "";
    const state = c.req.query("state") ?? "";
    const signedIn = Boolean(code && state && !c.req.query("error"));
    const result = signedIn
      ? `github_code=${encodeURIComponent(code.slice(0, 256))}&github_state=${encodeURIComponent(state.slice(0, 1024))}`
      : "github_error=cancelled";
    c.header("referrer-policy", "no-referrer");
    // Krypton fork hook: a sign-in the desktop app started in the system browser goes back to it.
    const loopback = desktop?.divert(
      state,
      signedIn
        ? { github_code: code.slice(0, 256), github_state: state.slice(0, 1024) }
        : { github_error: "cancelled" },
    );
    if (loopback) return c.redirect(loopback, 303);
    return c.redirect(new URL(`/app?integrations&${result}`, webOrigin).toString());
  });
}
