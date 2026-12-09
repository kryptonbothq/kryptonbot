// Added for the Krypton fork, November 2026 (both editions): GitHub's official remote MCP server with
// every toolset. GitHub serves it at api.githubcopilot.com and takes a token as a Bearer header: a
// personal access token, or the user token of "Sign in with GitHub" when the server has a GitHub
// OAuth App (KRYPTON_GITHUB_MCP_CLIENT_ID/SECRET; Krypton Cloud has one, a self-host may register
// its own). Either way the token is checked with an MCP handshake, then saved as an ordinary MCP row.
import * as z from "zod";
import { MCP_ACCOUNT_PREFIX } from "./integrations/connections.js";

export const GITHUB_CATALOG_ID = "github";
export const GITHUB_MCP_HOST = "api.githubcopilot.com";
/** Every toolset: repos, issues, pull requests, Actions, code security, Discussions, Projects and more. */
export const GITHUB_MCP_ENDPOINT = `https://${GITHUB_MCP_HOST}/mcp/x/all`;
/** The same toolsets with every write tool hidden. */
export const GITHUB_MCP_READONLY_ENDPOINT = `https://${GITHUB_MCP_HOST}/mcp/x/all/readonly`;
/** Connect and verify tries per workspace per minute. */
export const GITHUB_CONNECT_PER_MINUTE = 5;

/** Fine-grained token page, then the classic one with the scopes the toolsets need. */
export const GITHUB_PAT_URL = "https://github.com/settings/personal-access-tokens/new";
export const GITHUB_CLASSIC_PAT_URL =
  "https://github.com/settings/tokens/new?scopes=repo,read:org,read:packages,workflow,gist,notifications,project&description=Krypton";

/** The OAuth App callback, on the server's public URL (register it on the GitHub OAuth App). */
export const GITHUB_OAUTH_CALLBACK_PATH = "/api/v1/krypton/github/callback";
/** What the sign-in asks for: what the toolsets need (repos, orgs, Actions, gists, Projects). */
export const GITHUB_OAUTH_SCOPES =
  "repo read:org read:user user:email notifications gist project workflow";

export const GITHUB_CONNECT_ERRORS = [
  "token",
  "auth",
  "forbidden",
  "unreachable",
  "rate_limited",
  "plan",
  // Sign in with GitHub: expired or started by another account or workspace, GitHub refused the
  // code, or this server has no GitHub OAuth App.
  "expired",
  "oauth",
  "unavailable",
] as const;
export type GitHubConnectError = (typeof GITHUB_CONNECT_ERRORS)[number];

export const GitHubConnectInput = z.object({
  token: z
    .string()
    .trim()
    .min(20)
    .max(256)
    .regex(/^(github_pat_|ghp_|gho_|ghu_)[A-Za-z0-9_]+$/),
  readOnly: z.boolean().default(false),
  /** Sign in again / Replace token on this connection; without it a new login adds an account. */
  replaceId: z.string().min(1).max(64).optional(),
});
export type GitHubConnectInput = z.infer<typeof GitHubConnectInput>;

export const GitHubOAuthStartInput = z.object({
  readOnly: z.boolean().default(false),
  /** Krypton fork, November 2026: sent by the mobile app; this server keeps the web return. */
  client: z.literal("mobile").optional(),
});
export const GitHubOAuthStartOutput = z.object({ url: z.string().url() });
export const GitHubOAuthCompleteInput = z.object({
  code: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/),
  state: z.string().min(1).max(1024),
  replaceId: z.string().min(1).max(64).optional(),
});
export type GitHubOAuthCompleteInput = z.infer<typeof GitHubOAuthCompleteInput>;

/** True for an endpoint on GitHub's hosted MCP server; the catalog counts it as the GitHub app. */
export function isGitHubMcpEndpoint(url: Pick<URL, "hostname">): boolean {
  return url.hostname.replace(/\.$/, "").toLowerCase() === GITHUB_MCP_HOST;
}

// Krypton fork, 2026-11-03: which GitHub account a connection signed in as. Only the public login
// and how it connected are kept, in the row's description ("Account: @octocat (sign-in)"), which
// the bot also reads; the avatar and profile come from the login. No secret is ever in it.
export type GitHubAuthKind = "sign-in" | "token";
/** GitHub's login rule: letters, digits and single hyphens, at most 39. */
export const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const ACCOUNT = /^Account: @([A-Za-z0-9-]{1,39}) \((sign-in|token)\)$/;

export const gitHubAccountDescription = (login: string, kind: GitHubAuthKind): string =>
  `${MCP_ACCOUNT_PREFIX}@${login} (${kind})`;

/** The account a GitHub row signed in as, or null for one connected before it was kept. */
export function gitHubAccount(
  description: string | null | undefined,
): { login: string; kind: GitHubAuthKind } | null {
  const match = description ? ACCOUNT.exec(description) : null;
  return match ? { login: match[1]!, kind: match[2] as GitHubAuthKind } : null;
}
