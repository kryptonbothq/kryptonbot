import { GITHUB_OAUTH_SCOPES } from "@krypton/contracts";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import {
  exchangeGitHubCode,
  GITHUB_STATE_TTL_MS,
  gitHubAuthorizeUrl,
  gitHubOAuthClient,
  gitHubOAuthRedirectUri,
  issueGitHubState,
  mountGitHubOAuthCallback,
  verifyGitHubState,
} from "./github-oauth.js";

const client = { clientId: "Ov23liTestClient", clientSecret: "test-client-secret-value" };
const A = { userId: "user-a", spaceId: "space-a" };
const TOKEN = "gho_abcdefghijklmnopqrstuvwxyz0123456789";

describe("GitHub OAuth App config", () => {
  it("needs both values", () => {
    expect(
      gitHubOAuthClient({
        KRYPTON_GITHUB_MCP_CLIENT_ID: " Ov23liX ",
        KRYPTON_GITHUB_MCP_CLIENT_SECRET: " s ",
      }),
    ).toEqual({ clientId: "Ov23liX", clientSecret: "s" });
    expect(gitHubOAuthClient({ KRYPTON_GITHUB_MCP_CLIENT_ID: "Ov23liX" })).toBeNull();
    expect(gitHubOAuthClient({ KRYPTON_GITHUB_MCP_CLIENT_SECRET: "s" })).toBeNull();
    expect(gitHubOAuthClient({})).toBeNull();
  });

  it("builds the callback from the server's own public URL (cloud or self-host)", () => {
    expect(gitHubOAuthRedirectUri("https://krypton.bot")).toBe(
      "https://krypton.bot/api/v1/krypton/github/callback",
    );
    expect(gitHubOAuthRedirectUri("https://bots.example.com/")).toBe(
      "https://bots.example.com/api/v1/krypton/github/callback",
    );
  });

  it("sends the user to GitHub's authorize page with the scopes, callback and state", () => {
    const url = new URL(
      gitHubAuthorizeUrl(client, gitHubOAuthRedirectUri("https://krypton.bot"), "st"),
    );
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: client.clientId,
      redirect_uri: "https://krypton.bot/api/v1/krypton/github/callback",
      scope: "repo read:org read:user user:email notifications gist project workflow",
      state: "st",
      code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      code_challenge_method: "S256",
    });
    expect(GITHUB_OAUTH_SCOPES.split(" ")).toHaveLength(8);
    // The client secret never goes to the browser.
    expect(url.toString()).not.toContain(client.clientSecret);
  });
});

describe("GitHub OAuth state", () => {
  const now = 1_800_000_000_000;

  it("round-trips for the same user in the same workspace, with the read-only choice", () => {
    expect(verifyGitHubState(client, issueGitHubState(client, A, true, now), A, now)).toEqual({
      readOnly: true,
    });
    expect(verifyGitHubState(client, issueGitHubState(client, A, false, now), A, now)).toEqual({
      readOnly: false,
    });
  });

  it("is refused for another user, another workspace, or after ten minutes", () => {
    const state = issueGitHubState(client, A, false, now);
    expect(verifyGitHubState(client, state, { ...A, userId: "user-b" }, now)).toBeNull();
    expect(verifyGitHubState(client, state, { ...A, spaceId: "space-b" }, now)).toBeNull();
    expect(
      verifyGitHubState(client, state, { userId: "user-b", spaceId: "space-b" }, now),
    ).toBeNull();
    expect(verifyGitHubState(client, state, A, now + GITHUB_STATE_TTL_MS - 1)).not.toBeNull();
    expect(verifyGitHubState(client, state, A, now + GITHUB_STATE_TTL_MS + 1)).toBeNull();
  });

  it("is refused when forged, edited or signed with another secret", () => {
    const state = issueGitHubState(client, A, false, now);
    const [payload, signature] = state.split(".") as [string, string];
    // Rewriting the claims for another user breaks the signature.
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const forged = Buffer.from(JSON.stringify({ ...claims, u: "user-b" })).toString("base64url");
    expect(
      verifyGitHubState(client, `${forged}.${signature}`, { ...A, userId: "user-b" }, now),
    ).toBeNull();
    const other = { ...client, clientSecret: "another-secret" };
    expect(verifyGitHubState(other, state, A, now)).toBeNull();
    for (const bad of ["", "x", "a.b", `${state}.extra`, `${payload}.`, `.${signature}`])
      expect(verifyGitHubState(client, bad, A, now), bad).toBeNull();
    // Each state is unique, so two sign-ins never share one.
    expect(issueGitHubState(client, A, false, now)).not.toBe(state);
  });
});

describe("GitHub OAuth code exchange", () => {
  const redirect = "https://krypton.bot/api/v1/krypton/github/callback";
  const answer = (body: unknown, status = 200) =>
    vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
    );

  it("posts the code server side and returns the user token", async () => {
    const fetch = answer({ access_token: TOKEN, token_type: "bearer", scope: "repo" });
    await expect(exchangeGitHubCode(client, "code123", redirect, "st", fetch as never)).resolves.toBe(
      TOKEN,
    );
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe("https://github.com/login/oauth/access_token");
    expect(init?.method).toBe("POST");
    const sent = JSON.parse(String(init?.body));
    expect(sent).toEqual({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      code: "code123",
      redirect_uri: redirect,
      code_verifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    });
    // PKCE: the verifier matches the challenge sent for this state, and only this state, so a
    // leaked code cannot be finished under another user's own state.
    const challenge = (state: string) =>
      new URL(gitHubAuthorizeUrl(client, redirect, state)).searchParams.get("code_challenge");
    const hash = createHash("sha256").update(sent.code_verifier).digest("base64url");
    expect(hash).toBe(challenge("st"));
    expect(hash).not.toBe(challenge("another-state"));
    expect(new Headers(init?.headers).get("accept")).toBe("application/json");
  });

  it("maps GitHub's refusal to oauth without repeating its text or the secret", async () => {
    const failure = await exchangeGitHubCode(
      client,
      "bad",
      redirect,
      "st",
      answer({ error: "bad_verification_code", error_description: "The code is wrong" }) as never,
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({ data: { reason: "oauth" } });
    const text = JSON.stringify(failure) + String((failure as Error).message);
    expect(text).not.toContain("The code is wrong");
    expect(text).not.toContain(client.clientSecret);
  });

  it("maps a network failure or a server error to unreachable", async () => {
    const down = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });
    await expect(exchangeGitHubCode(client, "c", redirect, "st", down as never)).rejects.toMatchObject({
      data: { reason: "unreachable" },
    });
    await expect(
      exchangeGitHubCode(client, "c", redirect, "st", answer({}, 502) as never),
    ).rejects.toMatchObject({ data: { reason: "unreachable" } });
  });

  it("refuses expiring tokens (a GitHub App) and anything that is not a GitHub token", async () => {
    await expect(
      exchangeGitHubCode(
        client,
        "c",
        redirect,
        "st",
        answer({
          access_token: "ghu_abcdefghijklmnopqrstuvwxyz0123",
          expires_in: 28800,
          refresh_token: "ghr_x",
        }) as never,
      ),
    ).rejects.toMatchObject({ data: { reason: "oauth" } });
    await expect(
      exchangeGitHubCode(client, "c", redirect, "st", answer({ access_token: "not a token" }) as never),
    ).rejects.toMatchObject({ data: { reason: "oauth" } });
  });
});

describe("GitHub OAuth callback", () => {
  const app = new Hono();
  mountGitHubOAuthCallback(app, "https://krypton.bot");

  it("hands code and state to Integrations in the web app", async () => {
    const response = await app.request("/api/v1/krypton/github/callback?code=abc_1&state=p.s");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://krypton.bot/app?integrations&github_code=abc_1&github_state=p.s",
    );
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("reports a cancelled or incomplete sign-in", async () => {
    for (const query of ["?error=access_denied&state=p.s", "?code=abc", "?state=p.s", ""]) {
      const response = await app.request(`/api/v1/krypton/github/callback${query}`);
      expect(response.headers.get("location"), query).toBe(
        "https://krypton.bot/app?integrations&github_error=cancelled",
      );
    }
  });

  it("encodes what GitHub sent, so it cannot add parameters", async () => {
    const response = await app.request(
      `/api/v1/krypton/github/callback?code=${encodeURIComponent("a&github_state=evil")}&state=s`,
    );
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("github_code")).toBe("a&github_state=evil");
    expect(location.searchParams.getAll("github_state")).toEqual(["s"]);
    expect(location.origin).toBe("https://krypton.bot");
  });
});
