// Added for the Krypton fork, November 2026 (both editions): the GitHub connect. The customer's
// personal access token is checked with an MCP initialize and tools/list against GitHub's official
// remote MCP server (all toolsets), through the same guarded transport as any remote MCP endpoint,
// and only then saved as an ordinary workspace MCP server whose Authorization header is encrypted
// like other MCP secrets. The token is never logged, returned or put in an error message.
import { listRemoteMcpTools } from "@krypton/adapters";
import type { GitHubAuthKind, GitHubConnectError, McpServerConfigInput } from "@krypton/contracts";
import {
  GITHUB_CATALOG_ID,
  GITHUB_CONNECT_PER_MINUTE,
  GITHUB_LOGIN,
  GITHUB_MCP_ENDPOINT,
  GITHUB_MCP_READONLY_ENDPOINT,
  gitHubAccount,
  gitHubAccountDescription,
} from "@krypton/contracts";
import { ORPCError } from "@orpc/server";
import type { RouterDeps } from "./router.js";
import { connectTryAllowed } from "./woocommerce-connect.js";

export const GITHUB_MESSAGES: Record<GitHubConnectError, string> = {
  token:
    "That doesn't look like a GitHub personal access token. Create one on GitHub and paste it here (it starts with github_pat_ or ghp_).",
  auth: "GitHub did not accept this token. It may be mistyped, expired or revoked. Create a new one and try again.",
  forbidden:
    "GitHub refused this token for its MCP server. If your organisation limits personal access tokens or Copilot MCP access, ask an owner to allow it, or use a token from your own account.",
  unreachable: "GitHub did not answer. Try again in a moment.",
  rate_limited: "Too many tries. Wait a minute and try again.",
  plan: "GitHub isn't available on this account. Contact support if you need it.",
  expired: "The GitHub sign-in expired or was started by another account or workspace. Try again.",
  oauth: "GitHub did not finish the sign-in. Try again.",
  unavailable: "Sign in with GitHub isn't set up on this server. Use a token instead.",
};

/** Connect tries per workspace per minute, apart from WooCommerce's. */
export const gitHubConnectAllowed = (spaceId: string, now = Date.now()): boolean =>
  connectTryAllowed(`github:${spaceId}`, GITHUB_CONNECT_PER_MINUTE, now);

export function gitHubFailure(reason: GitHubConnectError) {
  return new ORPCError(reason === "rate_limited" ? "TOO_MANY_REQUESTS" : "BAD_REQUEST", {
    message: GITHUB_MESSAGES[reason],
    data: { reason },
  });
}

/** What a failed handshake means for the customer; GitHub's own text is never passed on. */
export function gitHubProbeReason(error: unknown, depth = 0): GitHubConnectError {
  if (depth > 5 || !(error instanceof Error)) return "unreachable";
  // The MCP client reports an HTTP answer as an error whose `code` is the status.
  const { code } = error as { code?: unknown };
  if (code === 401) return "auth";
  if (code === 403) return "forbidden";
  return error.cause ? gitHubProbeReason(error.cause, depth + 1) : "unreachable";
}

/** The server config to save for a token. Never logged or returned: it holds the token. */
export function gitHubServerConfig(
  token: string,
  readOnly: boolean,
  account?: { login: string | null; kind: GitHubAuthKind; slug: string },
) {
  const login = account?.login;
  return {
    transport: "streamable_http" as const,
    slug: account?.slug ?? GITHUB_CATALOG_ID,
    name: login ? `GitHub: @${login}` : "GitHub",
    description: login
      ? gitHubAccountDescription(login, account?.kind ?? "token")
      : "GitHub's official MCP server, connected with your GitHub account.",
    enabled: true,
    endpoint: readOnly ? GITHUB_MCP_READONLY_ENDPOINT : GITHUB_MCP_ENDPOINT,
    headers: { Authorization: `Bearer ${token}` },
  } satisfies McpServerConfigInput;
}

/** Probes GitHub with the token; throws the customer-facing failure, else returns the tool count. */
export async function checkGitHubToken(
  deps: Pick<RouterDeps, "remoteConnectors" | "env">,
  config: ReturnType<typeof gitHubServerConfig>,
): Promise<number> {
  try {
    const tools = await listRemoteMcpTools({
      endpoint: config.endpoint,
      headers: config.headers,
      fetch: deps.remoteConnectors?.fetch,
      resolveHostname: deps.remoteConnectors?.resolveHostname,
      allowPrivateEndpoint: deps.env.mcpAllowPrivateEndpoint === true,
    });
    return tools.length;
  } catch (error) {
    throw gitHubFailure(gitHubProbeReason(error));
  }
}

const GITHUB_USER_URL = "https://api.github.com/user";
const USER_TIMEOUT_MS = 10_000;

/**
 * Krypton fork, 2026-11-03: the login a checked token signs in as, for "Connected as @login". Only
 * for display: any failure is null and the connect goes on. The token never leaves the header.
 */
export async function fetchGitHubLogin(
  deps: Pick<RouterDeps, "remoteConnectors">,
  token: string,
): Promise<string | null> {
  try {
    const response = await (deps.remoteConnectors?.fetch ?? fetch)(GITHUB_USER_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "Krypton",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      redirect: "error",
      signal: AbortSignal.timeout(USER_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { login?: unknown } | null;
    const login = body?.login;
    return typeof login === "string" && GITHUB_LOGIN.test(login) ? login : null;
  } catch {
    return null;
  }
}

type GitHubRow = { id: string; slug: string; description: string };

/** A GitHub account's slug: the first one's plain "github", or an added "github-<12 hex>". */
export const isGitHubAccountSlug = (slug: string): boolean =>
  /^github(?:-[0-9a-f]{12})?$/.test(slug);

/**
 * Which connection a new token takes over: the one already signed in as the same login (never two
 * of one account), else the one the person chose to sign in again or replace, else none (a new
 * account); with no login known, the first one. Pure, so the rule is tested without a database.
 */
export function gitHubReplacement<Row extends GitHubRow>(
  rows: readonly Row[],
  login: string | null,
  replaceId?: string,
): Row | null {
  const same = login
    ? rows.find(
        (row) => gitHubAccount(row.description)?.login.toLowerCase() === login.toLowerCase(),
      )
    : undefined;
  const chosen = same ?? rows.find((row) => row.id === replaceId);
  // GitHub did not say who this is: replace the first connection, as before accounts existed.
  return chosen ?? (login ? null : (rows[0] ?? null));
}
