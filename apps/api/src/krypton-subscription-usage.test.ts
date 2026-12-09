// Krypton fork, October 2026: models.subscriptionUsage reads a sign-in's limits for its owner only.
import type { Actor } from "@krypton/contracts";
import { RPCHandler } from "@orpc/server/fetch";
import { describe, expect, it, vi } from "vitest";
import { withModelRoles } from "../../../packages/adapters/src/models/model-roles.test-support.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

const actor = {
  spaceId: "workspace-1",
  userId: "user-1",
  email: "user@krypton.test",
  isDeploymentOwner: true,
} satisfies Actor;

const oauth = JSON.stringify({
  type: "oauth",
  access: "access-token",
  refresh: "refresh-token",
  expires: Date.now() + 60 * 60_000,
  accountId: "acct-1",
});

function setup(fetchImpl: typeof fetch, provider = "anthropic", plaintext = oauth) {
  const findFirst = vi.fn(async ({ where }: { where: { id: string; userId: string } }) =>
    where.id === "cred-1" && where.userId === actor.userId
      ? {
          id: "cred-1",
          provider,
          secretId: "secret-1",
          planTier: null,
          updatedAt: new Date("2026-10-01T00:00:00Z"),
        }
      : null,
  );
  const updateMany = vi.fn(async () => ({ count: 1 }));
  const deps = {
    prisma: {
      space: { findUnique: async () => ({ id: "space", pausedAt: null }) },
      userModelCredential: { findFirst, updateMany },
      secret: { findFirst: vi.fn(async () => ({ id: "secret-1", ciphertext: "cipher" })) },
    },
    secrets: { load: vi.fn(async () => plaintext), put: vi.fn() },
    env: {
      defaultProvider: "fake",
      defaultModel: "fake-model",
      webOrigin: "http://127.0.0.1:5173",
      screenProxySecret: "fake-test-secret",
      sandboxProvider: "fake",
    },
    modelConnectionFetch: fetchImpl,
  } as unknown as RouterDeps;
  withModelRoles(deps.prisma);
  const handler = new RPCHandler(createRouter(deps));
  const call = async (credentialId: string) => {
    const { response } = await handler.handle(
      new Request("http://127.0.0.1/rpc/models/subscriptionUsage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: { credentialId } }),
      }),
      { prefix: "/rpc", context: { actor } },
    );
    return response!;
  };
  return { call, findFirst, updateMany };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("models.subscriptionUsage", () => {
  it("returns the 5-hour and weekly usage, then answers from its cache", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      json({
        five_hour: { utilization: 37, resets_at: "2026-10-27T14:10:00Z" },
        seven_day: { utilization: 12, resets_at: "2026-10-30T09:00:00Z" },
      }),
    );
    const { call, findFirst } = setup(fetchImpl);
    const response = await call("cred-1");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { json: Record<string, unknown> };
    expect(body.json).toMatchObject({
      state: "ok",
      fiveHour: { usedPercent: 37, resetsAt: "2026-10-27T14:10:00.000Z" },
      weekly: { usedPercent: 12, resetsAt: "2026-10-30T09:00:00.000Z" },
    });
    // The token never leaves the server.
    expect(JSON.stringify(body)).not.toContain("access-token");
    await call("cred-1");
    // One usage read and one profile read; the second answer comes from the cache.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "cred-1", userId: actor.userId } }),
    );
  });

  it("returns the Claude plan from the profile and stores it without touching updatedAt", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith("/profile")
        ? json({
            organization: {
              organization_type: "claude_max",
              rate_limit_tier: "default_claude_max_20x",
            },
          })
        : json({ five_hour: { utilization: 1, resets_at: "2026-10-27T14:10:00Z" } }),
    );
    const { call, updateMany } = setup(fetchImpl);
    const body = (await (await call("cred-1")).json()) as { json: Record<string, unknown> };
    expect(body.json).toMatchObject({ state: "ok", planTier: "Max 20x" });
    expect(updateMany).toHaveBeenCalledWith({
      // Matched on updatedAt too, so a rename or reorder since the read is not written over.
      where: { id: "cred-1", userId: actor.userId, updatedAt: new Date("2026-10-01T00:00:00Z") },
      data: { planTier: "Max 20x", updatedAt: new Date("2026-10-01T00:00:00Z") },
    });
    expect(JSON.stringify(body)).not.toContain("access-token");
  });

  it("returns the ChatGPT plan from the token even when usage is unavailable", async () => {
    const token = `h.${Buffer.from(
      JSON.stringify({
        "https://api.openai.com/auth": { chatgpt_account_id: "acct-1", chatgpt_plan_type: "plus" },
      }),
    ).toString("base64url")}.s`;
    const chatgpt = JSON.stringify({
      type: "oauth",
      access: token,
      refresh: "r",
      expires: Date.now() + 60 * 60_000,
    });
    const { call, updateMany } = setup(
      vi.fn<typeof fetch>(async () => json({}, 500)),
      "openai-codex",
      chatgpt,
    );
    const body = (await (await call("cred-1")).json()) as { json: Record<string, unknown> };
    expect(body.json).toMatchObject({ state: "unavailable", planTier: "Plus" });
    expect(updateMany).toHaveBeenCalledOnce();
  });

  it("has no plan for a provider that exposes none", async () => {
    const { call, updateMany } = setup(
      vi.fn<typeof fetch>(async () => json({})),
      "github-copilot",
    );
    const body = (await (await call("cred-1")).json()) as { json: Record<string, unknown> };
    expect(body.json.planTier ?? null).toBeNull();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("reports a refused sign-in as expired", async () => {
    const { call } = setup(vi.fn<typeof fetch>(async () => json({ error: "nope" }, 401)));
    const body = (await (await call("cred-1")).json()) as { json: Record<string, unknown> };
    expect(body.json).toMatchObject({ state: "expired", fiveHour: null, weekly: null });
  });

  it("keeps a timeout or missing fields quiet", async () => {
    const timeout = setup(
      vi.fn<typeof fetch>(async () => {
        throw new DOMException("timed out", "TimeoutError");
      }),
      "openai-codex",
    );
    expect(((await (await timeout.call("cred-1")).json()) as { json: unknown }).json).toMatchObject(
      { state: "unavailable" },
    );
    const empty = setup(
      vi.fn<typeof fetch>(async () => json({})),
      "openai-codex",
    );
    expect(((await (await empty.call("cred-1")).json()) as { json: unknown }).json).toMatchObject({
      state: "ok",
      fiveHour: null,
      weekly: null,
    });
  });

  it("refuses another member's connection", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const { call } = setup(fetchImpl);
    expect((await call("cred-of-someone-else")).status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
