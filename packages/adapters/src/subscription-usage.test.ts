// Krypton fork, October 2026: subscription usage reads for Claude and ChatGPT sign-ins.
import { describe, expect, it, vi } from "vitest";
import {
  CLAUDE_USAGE_ENDPOINT,
  CODEX_USAGE_ENDPOINT,
  fetchSubscriptionUsage,
  parseClaudeUsage,
  parseCodexUsage,
  readStoredSubscriptionUsage,
  SubscriptionUsageCache,
} from "./subscription-usage.js";

const NOW = Date.parse("2026-10-27T12:00:00.000Z");
const credential = (overrides: Record<string, unknown> = {}) => ({
  type: "oauth" as const,
  access: "access-token",
  refresh: "refresh-token",
  expires: NOW + 60 * 60_000,
  accountId: "acct-1",
  ...overrides,
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("parseClaudeUsage", () => {
  it("reads the 5-hour and 7-day windows", () => {
    expect(
      parseClaudeUsage({
        five_hour: { utilization: 37, resets_at: "2026-10-27T14:10:00.000+00:00" },
        seven_day: { utilization: 12.5, resets_at: "2026-10-30T09:00:00Z" },
        seven_day_opus: null,
        extra_usage: { is_enabled: false },
      }),
    ).toEqual({
      fiveHour: { usedPercent: 37, resetsAt: "2026-10-27T14:10:00.000Z" },
      weekly: { usedPercent: 12.5, resetsAt: "2026-10-30T09:00:00.000Z" },
    });
  });

  it("hides a 5-hour window stuck at 0%, since Claude has no 5-hour limit any more", () => {
    const payload = {
      five_hour: { utilization: 0, resets_at: "2026-10-31T14:10:00Z" },
      seven_day: { utilization: 98, resets_at: "2026-11-01T09:00:00Z" },
    };
    expect(parseClaudeUsage(payload)).toEqual({
      fiveHour: null,
      weekly: { usedPercent: 98, resetsAt: "2026-11-01T09:00:00.000Z" },
    });
  });

  it("stops showing a window the provider stops reporting", async () => {
    const reports = [
      { five_hour: { utilization: 20, resets_at: null }, seven_day: null },
      { five_hour: null, seven_day: { utilization: 40, resets_at: null } },
    ];
    const fetchImpl = vi.fn<typeof fetch>(async () => json(reports.shift()));
    const first = await fetchSubscriptionUsage("anthropic", credential(), fetchImpl, NOW);
    const next = await fetchSubscriptionUsage("anthropic", credential(), fetchImpl, NOW + 61_000);
    expect(first.fiveHour).toEqual({ usedPercent: 20, resetsAt: null });
    expect(next).toMatchObject({ fiveHour: null, weekly: { usedPercent: 40 } });
  });

  it("keeps a window missing, null or malformed as null and clamps percentages", () => {
    expect(
      parseClaudeUsage({ five_hour: null, seven_day: { utilization: 140, resets_at: null } }),
    ).toEqual({ fiveHour: null, weekly: { usedPercent: 100, resetsAt: null } });
    expect(parseClaudeUsage({ five_hour: { utilization: "37" } })).toEqual({
      fiveHour: null,
      weekly: null,
    });
    expect(parseClaudeUsage("nope")).toBeUndefined();
  });
});

describe("parseCodexUsage", () => {
  it("places each window by its length", () => {
    expect(
      parseCodexUsage({
        plan_type: "plus",
        rate_limit: {
          allowed: true,
          primary_window: {
            used_percent: 42,
            limit_window_seconds: 18_000,
            reset_after_seconds: 1_800,
            reset_at: 1_793_102_400,
          },
          secondary_window: {
            used_percent: 5,
            limit_window_seconds: 604_800,
            reset_after_seconds: 43_200,
            reset_at: 0,
          },
        },
      }),
    ).toEqual({
      fiveHour: { usedPercent: 42, resetsAt: new Date(1_793_102_400_000).toISOString() },
      weekly: { usedPercent: 5, resetsAt: expect.any(String) },
    });
    // A plan with only a weekly window shows it as weekly, not as 5-hour.
    expect(
      parseCodexUsage(
        {
          rate_limit: {
            primary_window: {
              used_percent: 9,
              limit_window_seconds: 604_800,
              reset_after_seconds: 60,
            },
          },
        },
        NOW,
      ),
    ).toEqual({
      fiveHour: null,
      weekly: { usedPercent: 9, resetsAt: new Date(NOW + 60_000).toISOString() },
    });
  });

  it("handles a missing rate_limit or windows", () => {
    expect(parseCodexUsage({ rate_limit: null })).toEqual({ fiveHour: null, weekly: null });
    expect(parseCodexUsage({ rate_limit: { primary_window: null } })).toEqual({
      fiveHour: null,
      weekly: null,
    });
    expect(parseCodexUsage(null)).toBeUndefined();
  });
});

describe("fetchSubscriptionUsage", () => {
  it("calls Anthropic with the OAuth beta header", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      json({ five_hour: { utilization: 1, resets_at: null }, seven_day: null }),
    );
    const usage = await fetchSubscriptionUsage("anthropic", credential(), fetchImpl, NOW);
    expect(usage).toEqual({
      fiveHour: { usedPercent: 1, resetsAt: null },
      weekly: null,
      state: "ok",
      checkedAt: new Date(NOW).toISOString(),
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(CLAUDE_USAGE_ENDPOINT);
    expect(init?.headers).toMatchObject({
      authorization: "Bearer access-token",
      "anthropic-beta": "oauth-2025-04-20",
      // Without a Claude Code user agent the endpoint rate-limits server callers.
      "user-agent": expect.stringMatching(/^claude-code\/\d+\.\d+\.\d+$/),
    });
  });

  it("calls ChatGPT with the account header", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json({ rate_limit: {} }));
    const usage = await fetchSubscriptionUsage("openai-codex", credential(), fetchImpl, NOW);
    expect(usage.state).toBe("ok");
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(CODEX_USAGE_ENDPOINT);
    expect(init?.headers).toMatchObject({ "chatgpt-account-id": "acct-1" });
  });

  it("reports a refused sign-in as expired", async () => {
    const unauthorized = vi.fn<typeof fetch>(async () => json({ error: "invalid token" }, 401));
    expect((await fetchSubscriptionUsage("anthropic", credential(), unauthorized)).state).toBe(
      "expired",
    );
    const forbidden = vi.fn<typeof fetch>(async () => json({ error: "revoked" }, 403));
    expect((await fetchSubscriptionUsage("anthropic", credential(), forbidden)).state).toBe(
      "expired",
    );
  });

  it("keeps a challenge page, a scope error, a 5xx or a timeout quietly unavailable", async () => {
    const page = vi.fn<typeof fetch>(
      async () =>
        new Response("<html>challenge</html>", {
          status: 403,
          headers: { "content-type": "text/html" },
        }),
    );
    const scope = vi.fn<typeof fetch>(async () =>
      json({ error: "missing scope user:profile" }, 403),
    );
    const down = vi.fn<typeof fetch>(async () => json({}, 503));
    const timeout = vi.fn<typeof fetch>(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });
    for (const fetchImpl of [page, scope, down, timeout]) {
      const usage = await fetchSubscriptionUsage("openai-codex", credential(), fetchImpl);
      expect(usage).toMatchObject({ state: "unavailable", fiveHour: null, weekly: null });
    }
  });

  it("never calls another provider, or ChatGPT without an account id", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect((await fetchSubscriptionUsage("github-copilot", credential(), fetchImpl)).state).toBe(
      "unavailable",
    );
    expect(
      (
        await fetchSubscriptionUsage(
          "openai-codex",
          credential({ accountId: undefined, access: "not-a-jwt" }),
          fetchImpl,
        )
      ).state,
    ).toBe("unavailable");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("readStoredSubscriptionUsage", () => {
  const scope = { userId: "user-1", spaceId: "space-1" };
  const stored = (value: Record<string, unknown>) => {
    let plaintext = JSON.stringify({ type: "oauth", ...value });
    const prisma = {
      $executeRaw: vi.fn(async () => 0),
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
      secret: {
        findFirst: vi.fn(async () => ({ id: "secret-1", ciphertext: "cipher" })),
        findUnique: vi.fn(async () => ({ ciphertext: "cipher" })),
        update: vi.fn(async () => ({})),
      },
    };
    const secrets = {
      load: vi.fn(async () => plaintext),
      put: vi.fn(async (next: string) => {
        plaintext = next;
        return { ciphertext: "cipher-2" };
      }),
    };
    return { prisma, secrets };
  };

  it("refreshes an expired token through the locked refresh before reading", async () => {
    const { prisma, secrets } = stored(credential({ expires: Date.now() - 1_000 }));
    const refresh = vi.fn(async () => credential({ access: "fresh", expires: Date.now() + 3e6 }));
    const fetchImpl = vi.fn<typeof fetch>(async () => json({ five_hour: { utilization: 3 } }));
    const usage = await readStoredSubscriptionUsage(
      prisma as never,
      secrets as never,
      scope,
      { provider: "anthropic", secretId: "secret-1" },
      {
        fetch: fetchImpl,
        oauth: { refresh, toAuth: vi.fn(async () => ({ apiKey: "fresh" })) } as never,
      },
    );
    expect(refresh).toHaveBeenCalledOnce();
    expect(usage.state).toBe("ok");
    expect(fetchImpl.mock.calls[0]![1]?.headers).toMatchObject({ authorization: "Bearer fresh" });
  });

  it("reports a refresh the provider refuses as expired", async () => {
    const { prisma, secrets } = stored(credential({ expires: Date.now() - 1_000 }));
    const refresh = vi.fn(async () => {
      throw new Error('Token refresh failed (400): {"error":"invalid_grant"}');
    });
    const fetchImpl = vi.fn<typeof fetch>();
    const usage = await readStoredSubscriptionUsage(
      prisma as never,
      secrets as never,
      scope,
      { provider: "anthropic", secretId: "secret-1" },
      { fetch: fetchImpl, oauth: { refresh, toAuth: vi.fn() } as never },
    );
    expect(usage.state).toBe("expired");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("is unavailable for an API key or an unreadable secret", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const apiKey = {
      prisma: { secret: { findFirst: vi.fn(async () => ({ id: "s", ciphertext: "c" })) } },
      secrets: { load: vi.fn(async () => "sk-ant-key"), put: vi.fn() },
    };
    const broken = {
      prisma: apiKey.prisma,
      secrets: {
        load: vi.fn(async () => {
          throw new Error("bad key");
        }),
        put: vi.fn(),
      },
    };
    for (const { prisma, secrets } of [apiKey, broken]) {
      const usage = await readStoredSubscriptionUsage(
        prisma as never,
        secrets as never,
        scope,
        { provider: "anthropic", secretId: "s" },
        { fetch: fetchImpl },
      );
      expect(usage.state).toBe("unavailable");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("SubscriptionUsageCache", () => {
  it("answers from memory for a minute per connection", async () => {
    let now = NOW;
    const cache = new SubscriptionUsageCache(() => now);
    const load = vi.fn(async () => ({
      fiveHour: null,
      weekly: null,
      state: "ok" as const,
      checkedAt: "",
    }));
    await cache.read("a", load);
    await cache.read("a", load);
    expect(load).toHaveBeenCalledTimes(1);
    await cache.read("b", load);
    expect(load).toHaveBeenCalledTimes(2);
    now += 60_000;
    await cache.read("a", load);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("does not keep a refused sign-in, so signing in again shows at once", async () => {
    const cache = new SubscriptionUsageCache(() => NOW);
    const load = vi.fn(async () => ({
      fiveHour: null,
      weekly: null,
      state: "expired" as const,
      checkedAt: "",
    }));
    await cache.read("a", load);
    await cache.read("a", load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
