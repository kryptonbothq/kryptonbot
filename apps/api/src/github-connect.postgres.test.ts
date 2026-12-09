// Krypton fork, November 2026: GitHub connections stay with the user who made them (owner
// 2026-11-02: no leak if one user signs in). Token connect and Sign in with GitHub for user A never
// reach user B, B's workspace, or a sign-in started elsewhere.
import { randomUUID } from "node:crypto";
import { EncryptedSecretStore, withSecretPersistence } from "@krypton/adapters";
import type { Actor } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { createDb, runAsSystem, runAsTenant } from "@krypton/db";
import { createRouterClient } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

const enabled = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const PAT = "github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz0123456789";
const OAUTH_TOKEN = "gho_abcdefghijklmnopqrstuvwxyz0123456789AB";
/** A second GitHub account's token (another login). */
const PAT_B = "github_pat_22ZYXWVUT0abcdefghijkl_mnopqrstuvwxyz0123456789";
/** Who each token signs in as on GitHub's /user. */
const LOGINS: Record<string, string> = {
  [PAT]: "octo-a",
  [OAUTH_TOKEN]: "octo-a",
  [PAT_B]: "octo-b",
};

/** GitHub: the token endpoint and the MCP server, counting what reaches each. */
function fakeGitHub() {
  const calls = { exchange: 0, mcp: [] as string[] };
  const json = (body: unknown, id?: number) =>
    new Response(JSON.stringify(id === undefined ? body : { jsonrpc: "2.0", id, result: body }), {
      headers: { "content-type": "application/json" },
    });
  const fetch = (async (target: string | URL | Request, init?: RequestInit) => {
    const request = new Request(target, init);
    if (request.url === "https://github.com/login/oauth/access_token") {
      calls.exchange += 1;
      const body = (await request.json()) as { code?: string };
      return body.code === "good-code"
        ? json({ access_token: OAUTH_TOKEN, token_type: "bearer", scope: "repo" })
        : json({ error: "bad_verification_code" });
    }
    if (request.url === "https://api.github.com/user") {
      const token = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
      return LOGINS[token]
        ? json({ login: LOGINS[token], type: "User" })
        : new Response("", { status: 401 });
    }
    calls.mcp.push(request.headers.get("authorization") ?? "");
    const message =
      request.method === "POST" ? ((await request.json()) as { method?: string; id?: number }) : {};
    if (message.method === "initialize")
      return json(
        {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "github", version: "1" },
        },
        message.id,
      );
    if (message.method === "tools/list")
      return json(
        { tools: [{ name: "list_issues", inputSchema: { type: "object" } }] },
        message.id,
      );
    return new Response(null, { status: 202 });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

describe.skipIf(!enabled)("GitHub connections per user (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  const suffix = randomUUID();
  const secrets = new EncryptedSecretStore("fake-github-isolation-test-encryption-key");
  const github = fakeGitHub();
  const ids = {
    orgA: `gh-org-a-${suffix}`,
    orgB: `gh-org-b-${suffix}`,
    userA: `gh-user-a-${suffix}`,
    userB: `gh-user-b-${suffix}`,
    spaceA: `gh-space-a-${suffix}`,
    spaceA2: `gh-space-a2-${suffix}`,
    spaceB: `gh-space-b-${suffix}`,
  };
  const actor = (userId: string, spaceId: string): Actor => ({
    userId,
    spaceId,
    email: `${userId}@example.test`,
    isDeploymentOwner: false,
  });
  const A = actor(ids.userA, ids.spaceA);
  const A2 = actor(ids.userA, ids.spaceA2);
  const B = actor(ids.userB, ids.spaceB);
  // B as a member of A's workspace.
  const BinA = actor(ids.userB, ids.spaceA);
  const as = <T>(who: Actor, fn: (client: ReturnType<typeof clientFor>) => Promise<T>) =>
    runAsTenant(who, () => fn(clientFor(who)));
  const clientFor = (who: Actor) =>
    createRouterClient(
      createRouter({
        prisma,
        secrets,
        remoteConnectors: {
          fetch: github.fetch,
          resolveHostname: async () => [{ address: "140.82.112.5", family: 4 }],
        },
        events: { notify: vi.fn() },
        env: { webOrigin: "https://krypton.test", defaultProvider: "fake", defaultModel: "fake" },
        dataDir: "/tmp/github-isolation-db-test",
      } as unknown as RouterDeps),
      { context: { actor: who } },
    );
  const githubRows = (who: Actor) =>
    as(who, async (client) =>
      (await client.mcp.servers.list()).filter(
        (row) => row.slug === "github" || row.slug.startsWith("github-"),
      ),
    );

  beforeAll(async () => {
    vi.stubEnv("KRYPTON_GITHUB_MCP_CLIENT_ID", "Ov23liIsolationTest");
    vi.stubEnv("KRYPTON_GITHUB_MCP_CLIENT_SECRET", "isolation-test-client-secret");
    await runAsSystem("github isolation fixture", async () => {
      db = createDb(process.env.DATABASE_URL!);
      prisma = withSecretPersistence(db.prisma, secrets);
      for (const userId of [ids.userA, ids.userB])
        await prisma.user.create({
          data: { id: userId, name: userId, email: `${userId}@example.test` },
        });
      for (const [orgId, slug] of [
        [ids.orgA, ids.orgA],
        [ids.orgB, ids.orgB],
      ] as const)
        await prisma.organization.create({
          data: { id: orgId, name: orgId, slug, createdAt: new Date() },
        });
      for (const [id, organizationId, createdByUserId, isDefault] of [
        [ids.spaceA, ids.orgA, ids.userA, true],
        [ids.spaceA2, ids.orgA, ids.userA, false],
        [ids.spaceB, ids.orgB, ids.userB, true],
      ] as const)
        await prisma.space.create({
          data: { id, organizationId, name: id, isDefault, createdByUserId },
        });
    });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await runAsSystem("github isolation fixture", async () => {
      if (prisma) {
        await prisma.mcpServer.deleteMany({ where: { userId: { in: [ids.userA, ids.userB] } } });
        await prisma.secret.deleteMany({ where: { userId: { in: [ids.userA, ids.userB] } } });
        await prisma.organization.deleteMany({ where: { id: { in: [ids.orgA, ids.orgB] } } });
        await prisma.user.deleteMany({ where: { id: { in: [ids.userA, ids.userB] } } });
        await prisma.$disconnect();
        await db.pool.end();
      }
    });
    await secrets.close();
  });

  it("keeps A's token connection away from B, in B's workspace and in A's", async () => {
    const saved = await as(A, (client) =>
      client.mcp.github.connect({ token: PAT, readOnly: false }),
    );
    expect(saved.slug).toBe("github");
    expect(await githubRows(A)).toHaveLength(1);
    expect(await githubRows(B)).toEqual([]);
    expect(await githubRows(BinA)).toEqual([]);
    // Nor can B reach it by id: check, change or remove.
    for (const who of [B, BinA]) {
      await expect(
        as(who, (client) => client.mcp.servers.test({ id: saved.id })),
      ).rejects.toThrow();
      await expect(
        as(who, (client) => client.mcp.servers.remove({ id: saved.id })),
      ).rejects.toThrow();
    }
    expect(await githubRows(A)).toHaveLength(1);
  });

  it("stores the token encrypted where only A's own session reads the secret", async () => {
    const row = await runAsSystem("github isolation check", () =>
      prisma.mcpServer.findFirstOrThrow({ where: { userId: ids.userA, slug: "github" } }),
    );
    const secret = await runAsSystem("github isolation check", () =>
      prisma.secret.findFirstOrThrow({ where: { id: row.secretId! } }),
    );
    expect(secret.ciphertext).not.toContain("github_pat_");
    expect(secret.userId).toBe(ids.userA);
    // Row-level security: B's sessions (own workspace or A's) never see A's secret row.
    for (const who of [B, BinA])
      expect(await runAsTenant(who, () => prisma.secret.count({ where: { id: secret.id } }))).toBe(
        0,
      );
    expect(await runAsTenant(A, () => prisma.secret.count({ where: { id: secret.id } }))).toBe(1);
  });

  it("finishes Sign in with GitHub only for the user and workspace that started it", async () => {
    const { url } = await as(A, (client) => client.mcp.github.oauthStart({ readOnly: true }));
    const start = new URL(url);
    expect(start.searchParams.get("redirect_uri")).toBe(
      "https://krypton.test/api/v1/krypton/github/callback",
    );
    const state = start.searchParams.get("state") ?? "";
    const before = github.calls.exchange;
    // Another user (own workspace or A's), and A in another workspace, are all refused before
    // the code ever reaches GitHub.
    for (const who of [B, BinA, A2])
      await expect(
        as(who, (client) => client.mcp.github.oauthComplete({ code: "good-code", state })),
      ).rejects.toMatchObject({ data: { reason: "expired" } });
    expect(github.calls.exchange).toBe(before);
    expect(await githubRows(B)).toEqual([]);

    // A, where it started: the token is checked and replaces A's connection (one row).
    const saved = await as(A, (client) =>
      client.mcp.github.oauthComplete({ code: "good-code", state }),
    );
    expect(github.calls.exchange).toBe(before + 1);
    expect(github.calls.mcp.at(-1)).toBe(`Bearer ${OAUTH_TOKEN}`);
    expect(saved.endpoint).toBe("https://api.githubcopilot.com/mcp/x/all/readonly");
    const rows = await githubRows(A);
    expect(rows.map((row) => row.id)).toEqual([saved.id]);
    expect(await githubRows(B)).toEqual([]);
    expect(await githubRows(BinA)).toEqual([]);
    expect(JSON.stringify(saved)).not.toContain(OAUTH_TOKEN);
  });

  it("refuses a code GitHub rejects, keeping the working connection", async () => {
    const { url } = await as(A, (client) => client.mcp.github.oauthStart({ readOnly: false }));
    const state = new URL(url).searchParams.get("state") ?? "";
    const before = (await githubRows(A)).map((row) => row.id);
    await expect(
      as(A, (client) => client.mcp.github.oauthComplete({ code: "bad-code", state })),
    ).rejects.toMatchObject({ data: { reason: "oauth" } });
    expect((await githubRows(A)).map((row) => row.id)).toEqual(before);
  });

  it("lets B connect their own GitHub without touching A's", async () => {
    const mine = await as(B, (client) =>
      client.mcp.github.connect({ token: PAT, readOnly: false }),
    );
    expect((await githubRows(B)).map((row) => row.id)).toEqual([mine.id]);
    expect((await githubRows(A)).map((row) => row.id)).not.toContain(mine.id);
    expect(await githubRows(A)).toHaveLength(1);
  });

  it("adds another login as its own account and replaces the same login, never doubling it", async () => {
    const first = (await githubRows(A))[0]!;
    expect(first.description).toBe("Account: @octo-a (sign-in)");
    const second = await as(A, (client) =>
      client.mcp.github.connect({ token: PAT_B, readOnly: true }),
    );
    expect(second.slug).toMatch(/^github-[0-9a-f]{12}$/);
    expect(second.name).toBe("GitHub: @octo-b");
    expect(second.description).toBe("Account: @octo-b (token)");
    expect((await githubRows(A)).map((row) => row.id).sort()).toEqual([first.id, second.id].sort());
    // The same login again replaces that account only, even when another was chosen.
    const again = await as(A, (client) =>
      client.mcp.github.connect({ token: PAT_B, readOnly: false, replaceId: first.id }),
    );
    const rows = await githubRows(A);
    expect(rows.map((row) => row.id).sort()).toEqual([first.id, again.id].sort());
    expect(rows.find((row) => row.id === again.id)?.slug).toBe(second.slug);
    expect(JSON.stringify(rows)).not.toContain("github_pat_");
    // Disconnecting one account leaves the other.
    await as(A, (client) => client.mcp.servers.remove({ id: again.id }));
    expect((await githubRows(A)).map((row) => row.id)).toEqual([first.id]);
  });
});
