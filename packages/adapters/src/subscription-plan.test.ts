import { describe, expect, it, vi } from "vitest";
import { modelCredentialDto } from "./models/model-connect.js";
import { serializeModelSecret } from "./models/model-secret.js";
import {
  chatgptPlanLabel,
  chatgptPlanTier,
  fetchSubscriptionPlan,
  oauthPlanTier,
  parseClaudePlan,
} from "./subscription-plan.js";

const jwt = (payload: unknown) =>
  `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;
const credential = (access: string) => ({
  type: "oauth" as const,
  access,
  refresh: "r",
  expires: Date.now() + 60_000,
});
const withPlan = (plan: unknown) =>
  credential(jwt({ "https://api.openai.com/auth": { chatgpt_plan_type: plan } }));

describe("ChatGPT plan from the access token claim", () => {
  it.each([
    ["plus", "Plus"],
    ["Pro", "Pro"],
    ["prolite", "Pro Lite"],
    ["team", "Team"],
    ["business", "Business"],
    ["enterprise", "Enterprise"],
    ["free", "Free"],
  ])("maps %s to %s", (claim, label) => {
    expect(chatgptPlanTier(withPlan(claim))).toBe(label);
  });

  it("is null for an unknown plan, a missing claim, a non-string claim or an opaque token", () => {
    expect(chatgptPlanTier(withPlan("mystery_plan"))).toBeNull();
    expect(chatgptPlanTier(withPlan(7))).toBeNull();
    expect(chatgptPlanTier(credential(jwt({ sub: "x" })))).toBeNull();
    expect(chatgptPlanTier(credential("not-a-jwt"))).toBeNull();
    expect(chatgptPlanLabel(undefined)).toBeNull();
  });
});

describe("parseClaudePlan", () => {
  const profile = (organization: unknown, account: unknown = {}) => ({ organization, account });

  it("reads the Max multiplier from the rate limit tier", () => {
    expect(
      parseClaudePlan(
        profile({ organization_type: "claude_max", rate_limit_tier: "default_claude_max_20x" }),
      ),
    ).toBe("Max 20x");
    expect(
      parseClaudePlan(
        profile({ organization_type: "claude_max", rate_limit_tier: "default_claude_max_5x" }),
      ),
    ).toBe("Max 5x");
    expect(parseClaudePlan(profile({ organization_type: "claude_max" }))).toBe("Max");
  });

  it("maps Pro, Team and Enterprise, and falls back to the account flags", () => {
    expect(parseClaudePlan(profile({ organization_type: "claude_pro" }))).toBe("Pro");
    expect(parseClaudePlan(profile({ organization_type: "claude_team" }))).toBe("Team");
    expect(parseClaudePlan(profile({ organization_type: "claude_enterprise" }))).toBe("Enterprise");
    expect(parseClaudePlan(profile({}, { has_claude_max: true }))).toBe("Max");
    expect(parseClaudePlan(profile({}, { has_claude_pro: true }))).toBe("Pro");
  });

  it("is null for unknown organizations and malformed payloads", () => {
    expect(parseClaudePlan(profile({ organization_type: "something_new" }))).toBeNull();
    expect(parseClaudePlan({})).toBeNull();
    expect(parseClaudePlan(null)).toBeNull();
    expect(parseClaudePlan("nope")).toBeNull();
  });
});

describe("fetchSubscriptionPlan", () => {
  const ok = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

  it("reads Claude's profile with the sign-in token and returns only the plan", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      ok({ organization: { organization_type: "claude_pro" }, account: { email: "a@b.c" } }),
    );
    await expect(
      fetchSubscriptionPlan("anthropic", credential("claude-token"), fetchImpl),
    ).resolves.toBe("Pro");
    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://api.anthropic.com/api/oauth/profile");
    expect(fetchImpl.mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: "Bearer claude-token",
    });
  });

  it("is null when the profile read is refused or throws", async () => {
    await expect(
      fetchSubscriptionPlan(
        "anthropic",
        credential("t"),
        vi.fn(async () => new Response("no", { status: 403 })),
      ),
    ).resolves.toBeNull();
    await expect(
      fetchSubscriptionPlan(
        "anthropic",
        credential("t"),
        vi.fn(async () => {
          throw new Error("offline");
        }),
      ),
    ).resolves.toBeNull();
  });

  it("reads ChatGPT's plan from the token without a request, and nothing for other providers", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(fetchSubscriptionPlan("openai-codex", withPlan("pro"), fetchImpl)).resolves.toBe(
      "Pro",
    );
    await expect(
      fetchSubscriptionPlan("github-copilot", credential("t"), fetchImpl),
    ).resolves.toBeNull();
    await expect(fetchSubscriptionPlan("xai", credential("t"), fetchImpl)).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("oauthPlanTier", () => {
  it("prefers ChatGPT's token over the stored value and keeps Claude's stored value", () => {
    expect(oauthPlanTier("openai-codex", "Plus", withPlan("pro"))).toEqual({ planTier: "Pro" });
    expect(oauthPlanTier("openai-codex", "Plus", credential("opaque"))).toEqual({
      planTier: "Plus",
    });
    expect(oauthPlanTier("anthropic", "Max 5x", credential("t"))).toEqual({ planTier: "Max 5x" });
    expect(oauthPlanTier("github-copilot", null, credential("t"))).toEqual({});
  });
});

describe("modelCredentialDto planTier", () => {
  const oauth = (access: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ type: "oauth", access, refresh: "r", expires: Date.now() + 60_000, ...extra });

  it("lists ChatGPT's plan from the token and Claude's from the stored column", () => {
    const gpt = modelCredentialDto(
      { id: "a", provider: "openai-codex", label: "ChatGPT subscription" },
      oauth(jwt({ "https://api.openai.com/auth": { chatgpt_plan_type: "team" } })),
    );
    expect(gpt.planTier).toBe("Team");
    const claude = modelCredentialDto(
      { id: "b", provider: "anthropic", label: "Claude subscription", planTier: "Max 5x" },
      oauth("opaque"),
    );
    expect(claude.planTier).toBe("Max 5x");
    expect(JSON.stringify(claude)).not.toContain("opaque");
  });

  it("omits the plan for sign-ins without one, API keys and a sign-in that must reconnect", () => {
    expect(
      modelCredentialDto({ id: "c", provider: "github-copilot", label: "x" }, oauth("t")),
    ).not.toHaveProperty("planTier");
    expect(
      modelCredentialDto(
        { id: "d", provider: "anthropic", label: "x", planTier: "Pro" },
        "sk-api-key",
      ),
    ).not.toHaveProperty("planTier");
    expect(
      modelCredentialDto(
        { id: "e", provider: "anthropic", label: "x", planTier: "Pro" },
        serializeModelSecret({ kind: "oauth", reconnectRequired: true }),
      ),
    ).not.toHaveProperty("planTier");
  });
});
