import { describe, expect, it } from "vitest";
import {
  GITHUB_MCP_ENDPOINT,
  GITHUB_MCP_READONLY_ENDPOINT,
  GITHUB_OAUTH_CALLBACK_PATH,
  GitHubConnectInput,
  GitHubOAuthCompleteInput,
  GitHubOAuthStartInput,
  isGitHubMcpEndpoint,
} from "./github-mcp.js";

describe("GitHubConnectInput", () => {
  it.each([
    "github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz0123456789",
    "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "gho_abcdefghijklmnopqrstuvwxyz0123456789",
    "ghu_abcdefghijklmnopqrstuvwxyz0123456789",
    "  ghp_abcdefghijklmnopqrstuvwxyz0123456789  ",
  ])("accepts %j", (token) => {
    expect(GitHubConnectInput.parse({ token }).readOnly).toBe(false);
  });

  it.each([
    "",
    "ghp_short",
    "abcdefghijklmnopqrstuvwxyz0123456789",
    "Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "ghs_abcdefghijklmnopqrstuvwxyz0123456789",
    "ghp_abcdefghijklmnopqrstuvwxyz 0123456789",
    `ghp_${"a".repeat(260)}`,
  ])("refuses %j", (token) => {
    expect(GitHubConnectInput.safeParse({ token }).success).toBe(false);
  });

  it("keeps the read-only choice", () => {
    const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    expect(GitHubConnectInput.parse({ token, readOnly: true }).readOnly).toBe(true);
  });
});

describe("GitHub endpoint", () => {
  it("recognises GitHub's hosted MCP server, on any path and with a trailing dot", () => {
    for (const url of [
      GITHUB_MCP_ENDPOINT,
      GITHUB_MCP_READONLY_ENDPOINT,
      "https://api.githubcopilot.com/mcp/",
      "https://api.githubcopilot.com./mcp/x/all",
    ])
      expect(isGitHubMcpEndpoint(new URL(url))).toBe(true);
    expect(isGitHubMcpEndpoint(new URL("https://evil.test/api.githubcopilot.com"))).toBe(false);
    expect(isGitHubMcpEndpoint(new URL("https://api.github.com/mcp"))).toBe(false);
  });
});

describe("Sign in with GitHub inputs", () => {
  it("starts read-write unless asked, on the fixed callback path", () => {
    expect(GitHubOAuthStartInput.parse({})).toEqual({ readOnly: false });
    expect(GitHubOAuthStartInput.parse({ readOnly: true })).toEqual({ readOnly: true });
    expect(GITHUB_OAUTH_CALLBACK_PATH).toBe("/api/v1/krypton/github/callback");
  });

  it("accepts GitHub's code shape and a bounded state only", () => {
    expect(GitHubOAuthCompleteInput.safeParse({ code: "a1B2_c-3", state: "p.s" }).success).toBe(
      true,
    );
    for (const input of [
      { code: "", state: "s" },
      { code: "a b", state: "s" },
      { code: "a&b=c", state: "s" },
      { code: "a".repeat(257), state: "s" },
      { code: "abc", state: "" },
      { code: "abc", state: "s".repeat(1025) },
    ])
      expect(
        GitHubOAuthCompleteInput.safeParse(input).success,
        JSON.stringify(input).slice(0, 40),
      ).toBe(false);
  });
});
