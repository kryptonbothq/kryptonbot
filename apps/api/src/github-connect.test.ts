import {
  GITHUB_MCP_ENDPOINT,
  GITHUB_MCP_READONLY_ENDPOINT,
  gitHubAccount,
} from "@krypton/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  checkGitHubToken,
  fetchGitHubLogin,
  gitHubConnectAllowed,
  gitHubProbeReason,
  gitHubReplacement,
  gitHubServerConfig,
  isGitHubAccountSlug,
} from "./github-connect.js";
import { wooCommerceConnectAllowed } from "./woocommerce-connect.js";

const TOKEN = "github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz0123456789";
const publicResolver = async (): Promise<Array<{ address: string; family: 4 | 6 }>> => [
  { address: "140.82.112.5", family: 4 },
];

type Answer = (method: string, id: number) => Response;

/** GitHub's MCP endpoint: answers each JSON-RPC message the client sends. */
function githubFetch(answer: Answer) {
  const seen: Array<{ url: string; method: string; authorization: string | null }> = [];
  const fetch = (async (target: string | URL | Request, init?: RequestInit) => {
    const request = new Request(target, init);
    const body =
      request.method === "POST" ? ((await request.json()) as { method?: string; id?: number }) : {};
    const method = body.method ?? request.method;
    seen.push({ url: request.url, method, authorization: request.headers.get("authorization") });
    return answer(method, body.id ?? 0);
  }) as typeof globalThis.fetch;
  return { fetch, seen };
}

const json = (result: unknown, id: number) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    headers: { "content-type": "application/json" },
  });

const workingGitHub: Answer = (method, id) => {
  if (method === "initialize")
    return json(
      {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "github", version: "1" },
      },
      id,
    );
  if (method === "tools/list")
    return json(
      {
        tools: [
          { name: "get_file_contents", inputSchema: { type: "object" } },
          { name: "create_issue", inputSchema: { type: "object" } },
          { name: "list_pull_requests", inputSchema: { type: "object" } },
        ],
      },
      id,
    );
  return new Response(null, { status: 202 });
};

const deps = (fetch: typeof globalThis.fetch) => ({
  remoteConnectors: { fetch, resolveHostname: publicResolver },
  env: { mcpAllowPrivateEndpoint: false },
});

describe("GitHub connect: config", () => {
  it("builds one streamable-http row on the all-toolsets endpoint with a Bearer header", () => {
    const row = gitHubServerConfig(TOKEN, false);
    expect(row).toMatchObject({
      transport: "streamable_http",
      slug: "github",
      name: "GitHub",
      enabled: true,
      endpoint: GITHUB_MCP_ENDPOINT,
    });
    expect(row.headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
    // The token is only in the header, which is stored encrypted, never in the URL, name or slug.
    expect(JSON.stringify([row.endpoint, row.name, row.slug, row.description])).not.toContain(
      "github_pat_",
    );
  });

  it("uses the read-only endpoint when asked", () => {
    expect(gitHubServerConfig(TOKEN, true).endpoint).toBe(GITHUB_MCP_READONLY_ENDPOINT);
  });
});

describe("GitHub connect: token check", () => {
  it("runs initialize and tools/list with the Bearer token and returns the tool count", async () => {
    const { fetch, seen } = githubFetch(workingGitHub);
    const count = await checkGitHubToken(deps(fetch) as never, gitHubServerConfig(TOKEN, false));
    expect(count).toBe(3);
    expect(seen.map((entry) => entry.method)).toEqual(
      expect.arrayContaining(["initialize", "tools/list"]),
    );
    expect(seen.every((entry) => entry.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(seen.every((entry) => entry.url.startsWith(GITHUB_MCP_ENDPOINT))).toBe(true);
  });

  it("maps 401 to auth without repeating the token or GitHub's text", async () => {
    const { fetch } = githubFetch(() => new Response(`Bad credentials ${TOKEN}`, { status: 401 }));
    const failure = await checkGitHubToken(
      deps(fetch) as never,
      gitHubServerConfig(TOKEN, false),
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({ data: { reason: "auth" } });
    expect(JSON.stringify(failure)).not.toContain("github_pat_");
    expect((failure as Error).message).not.toContain("Bad credentials");
  });

  it("maps 403 to forbidden (organisation policy or missing permissions)", async () => {
    const { fetch } = githubFetch(() => new Response("no", { status: 403 }));
    await expect(
      checkGitHubToken(deps(fetch) as never, gitHubServerConfig(TOKEN, false)),
    ).rejects.toMatchObject({
      data: { reason: "forbidden" },
      message: expect.stringMatching(/organisation/),
    });
  });

  it("maps a network failure and a server error to unreachable", async () => {
    const down = githubFetch(() => {
      throw new Error("connect ECONNREFUSED");
    });
    await expect(
      checkGitHubToken(deps(down.fetch) as never, gitHubServerConfig(TOKEN, false)),
    ).rejects.toMatchObject({ data: { reason: "unreachable" } });
    const broken = githubFetch(() => new Response("oops", { status: 502 }));
    await expect(
      checkGitHubToken(deps(broken.fetch) as never, gitHubServerConfig(TOKEN, false)),
    ).rejects.toMatchObject({ data: { reason: "unreachable" } });
  });

  it("never connects when the name resolves to a private address", async () => {
    const { fetch, seen } = githubFetch(workingGitHub);
    const resolveHostname = async () => [{ address: "10.0.0.8", family: 4 as const }];
    await expect(
      checkGitHubToken(
        {
          remoteConnectors: { fetch, resolveHostname },
          env: { mcpAllowPrivateEndpoint: false },
        } as never,
        gitHubServerConfig(TOKEN, false),
      ),
    ).rejects.toMatchObject({ data: { reason: "unreachable" } });
    expect(seen).toHaveLength(0);
  });
});

describe("GitHub connect: reasons and rate limit", () => {
  it("reads the HTTP status the MCP client reports, through causes", () => {
    expect(gitHubProbeReason(Object.assign(new Error("x"), { code: 401 }))).toBe("auth");
    expect(gitHubProbeReason(Object.assign(new Error("x"), { code: 403 }))).toBe("forbidden");
    expect(gitHubProbeReason(Object.assign(new Error("x"), { code: 404 }))).toBe("unreachable");
    expect(
      gitHubProbeReason(new Error("o", { cause: Object.assign(new Error("x"), { code: 403 }) })),
    ).toBe("forbidden");
    expect(gitHubProbeReason("nope")).toBe("unreachable");
  });

  it("allows five tries a minute per workspace, apart from WooCommerce's", () => {
    const now = 2_000_000;
    const tries = Array.from({ length: 6 }, () => gitHubConnectAllowed("space-gh", now));
    expect(tries).toEqual([true, true, true, true, true, false]);
    expect(gitHubConnectAllowed("other-gh", now)).toBe(true);
    expect(gitHubConnectAllowed("space-gh", now + 60_001)).toBe(true);
    // The same workspace's WooCommerce window is its own.
    expect(wooCommerceConnectAllowed("space-gh", now)).toBe(true);
  });
});

describe("GitHub connect: which account signed in", () => {
  const userFetch = (answer: () => Response | Promise<Response>) => {
    const seen: Request[] = [];
    const fetch = vi.fn(async (target: string | URL | Request, init?: RequestInit) => {
      seen.push(new Request(target, init));
      return answer();
    }) as unknown as typeof globalThis.fetch;
    return { fetch, seen };
  };

  it("reads the login from GitHub's /user with the token as a Bearer header only", async () => {
    const { fetch, seen } = userFetch(() =>
      Response.json({ login: "octo-cat", id: 1, type: "User" }),
    );
    expect(await fetchGitHubLogin({ remoteConnectors: { fetch } } as never, TOKEN)).toBe(
      "octo-cat",
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("https://api.github.com/user");
    expect(seen[0]!.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(seen[0]!.url).not.toContain("github_pat_");
  });

  it.each([
    ["a refused token", () => new Response("bad credentials", { status: 401 })],
    ["a broken answer", () => new Response("<html>", { status: 200 })],
    ["a login GitHub would never give", () => Response.json({ login: "../../evil<script>" })],
    ["no login", () => Response.json({})],
    [
      "a network failure",
      () => {
        throw new Error(`connect failed for ${TOKEN}`);
      },
    ],
  ])("gives null, never throwing or logging the token, for %s", async (_label, answer) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { fetch } = userFetch(answer);
    expect(await fetchGitHubLogin({ remoteConnectors: { fetch } } as never, TOKEN)).toBeNull();
    const logged = JSON.stringify([log.mock.calls, warn.mock.calls]);
    expect(logged).not.toContain("github_pat_");
    log.mockRestore();
    warn.mockRestore();
  });

  it("keeps only the public login and how it connected in the row, never the token", () => {
    const row = gitHubServerConfig(TOKEN, true, {
      login: "octo-cat",
      kind: "sign-in",
      slug: "github-0123456789ab",
    });
    expect(row).toMatchObject({
      slug: "github-0123456789ab",
      name: "GitHub: @octo-cat",
      description: "Account: @octo-cat (sign-in)",
      endpoint: GITHUB_MCP_READONLY_ENDPOINT,
    });
    expect(gitHubAccount(row.description)).toEqual({ login: "octo-cat", kind: "sign-in" });
    expect(JSON.stringify([row.name, row.slug, row.description])).not.toContain("github_pat_");
    // No login known: the plain row, as before.
    expect(
      gitHubServerConfig(TOKEN, false, { login: null, kind: "token", slug: "github" }),
    ).toMatchObject({ name: "GitHub", slug: "github" });
  });

  const rows = [
    { id: "a", slug: "github", description: "Account: @octo-a (sign-in)" },
    { id: "b", slug: "github-0123456789ab", description: "Account: @octo-b (token)" },
    { id: "old", slug: "github-ba9876543210", description: "GitHub's official MCP server" },
  ];

  it("replaces the connection of the same login, whatever was chosen, never adding it twice", () => {
    expect(gitHubReplacement(rows, "octo-b")?.id).toBe("b");
    expect(gitHubReplacement(rows, "OCTO-A", "b")?.id).toBe("a");
  });

  it("adds a new login beside the others, unless a connection was chosen to sign in again", () => {
    expect(gitHubReplacement(rows, "octo-new")).toBeNull();
    expect(gitHubReplacement(rows, "octo-new", "old")?.id).toBe("old");
    expect(gitHubReplacement(rows, "octo-new", "someone-else's")).toBeNull();
  });

  it("counts only GitHub's own account slugs, never a hand-made look-alike", () => {
    expect(isGitHubAccountSlug("github")).toBe(true);
    expect(isGitHubAccountSlug("github-0123456789ab")).toBe(true);
    expect(isGitHubAccountSlug("githubber")).toBe(false);
    expect(isGitHubAccountSlug("github-tools")).toBe(false);
    expect(isGitHubAccountSlug("github-0123456789AB")).toBe(false);
  });

  it("replaces the first connection when GitHub did not say who signed in", () => {
    expect(gitHubReplacement(rows, null)?.id).toBe("a");
    expect(gitHubReplacement(rows, null, "b")?.id).toBe("b");
    expect(gitHubReplacement([], null)).toBeNull();
  });
});
