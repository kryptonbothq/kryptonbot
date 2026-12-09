// Krypton fork, October 2026: which plan a subscription sign-in is on ("Max 20x", "Plus"), read from
// what the provider already sent at sign-in: the ChatGPT access token's plan claim and Claude's
// OAuth profile (the `user:profile` scope pi-ai's sign-in already asks for). Nothing is guessed:
// an unknown value is null and the row shows no plan.

import type { OAuthCredential } from "@earendil-works/pi-ai";
import {
  ANTHROPIC_OAUTH_PROVIDER,
  CHATGPT_OAUTH_PROVIDER,
  oauthCredentialPlanType,
} from "./runtime/pi/models/pi-oauth.js";

/** What Claude Code reads for the signed-in account's organization and rate limit tier. */
export const CLAUDE_PROFILE_ENDPOINT = "https://api.anthropic.com/api/oauth/profile";
const PROFILE_TIMEOUT_MS = 5_000;
const CLAUDE_PROFILE_USER_AGENT = "claude-code/2.1.280";

const CHATGPT_PLANS: Record<string, string> = {
  free: "Free",
  go: "Go",
  plus: "Plus",
  pro: "Pro",
  prolite: "Pro Lite",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu",
  education: "Edu",
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** `chatgpt_plan_type` ("plus", "pro", "team"...) as shown; unknown plans are null. */
export function chatgptPlanLabel(planType: unknown): string | null {
  return typeof planType === "string"
    ? (CHATGPT_PLANS[planType.trim().toLowerCase()] ?? null)
    : null;
}

/** The ChatGPT sign-in's plan, from its stored access token. No network. */
export function chatgptPlanTier(credential: OAuthCredential): string | null {
  return chatgptPlanLabel(oauthCredentialPlanType(credential));
}

/**
 * Claude's /api/oauth/profile: `organization.organization_type` ("claude_max", "claude_pro",
 * "claude_team", "claude_enterprise") and, for Max, `organization.rate_limit_tier`
 * ("default_claude_max_20x"). The account's `has_claude_max` / `has_claude_pro` flags back it up.
 */
export function parseClaudePlan(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  const organization = isRecord(payload.organization) ? payload.organization : {};
  const account = isRecord(payload.account) ? payload.account : {};
  const type =
    typeof organization.organization_type === "string" ? organization.organization_type : "";
  const tier = typeof organization.rate_limit_tier === "string" ? organization.rate_limit_tier : "";
  if (type === "claude_max" || (!type && account.has_claude_max === true)) {
    const multiplier = /max_(\d+)x/i.exec(tier)?.[1];
    return multiplier ? `Max ${multiplier}x` : "Max";
  }
  if (type === "claude_pro" || (!type && account.has_claude_pro === true)) return "Pro";
  if (type === "claude_team") return "Team";
  if (type === "claude_enterprise") return "Enterprise";
  return null;
}

/**
 * The plan of one sign-in, or null when the provider gives none (Copilot and Grok sign-ins carry
 * no plan claim) or the read failed. Never throws, and never returns or logs the token.
 */
export async function fetchSubscriptionPlan(
  provider: string,
  credential: OAuthCredential,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  if (provider === CHATGPT_OAUTH_PROVIDER) return chatgptPlanTier(credential);
  if (provider !== ANTHROPIC_OAUTH_PROVIDER) return null;
  try {
    const response = await fetchImpl(CLAUDE_PROFILE_ENDPOINT, {
      headers: {
        authorization: `Bearer ${credential.access}`,
        accept: "application/json",
        "anthropic-beta": "oauth-2025-04-20",
        "user-agent": CLAUDE_PROFILE_USER_AGENT,
      },
      redirect: "error",
      signal: AbortSignal.timeout(PROFILE_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    return parseClaudePlan(await response.json());
  } catch {
    return null;
  }
}

/** The `planTier` a credential row lists: ChatGPT's from its token, otherwise the stored poll result. */
export function oauthPlanTier(
  provider: string,
  stored: string | null | undefined,
  credential: OAuthCredential,
): { planTier?: string } {
  const tier = (provider === CHATGPT_OAUTH_PROVIDER ? chatgptPlanTier(credential) : null) ?? stored;
  return tier ? { planTier: tier } : {};
}
