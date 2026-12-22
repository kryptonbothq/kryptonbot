// Krypton fork, October 2026: the composer's context ring (web and mobile). Maps the chat's latest
// recorded prompt size onto the model's context window, and says which limits apply to the
// connection that served it. Never guesses: an unknown window or size means no ring.
import type { ThreadContextUsage } from "@krypton/contracts";

export type ChatContextTone = "normal" | "warning" | "critical";

/** The ring turns amber above 80% and red above 95%. */
export function chatContextTone(percent: number): ChatContextTone {
  if (percent > 95) return "critical";
  return percent > 80 ? "warning" : "normal";
}

type CatalogEntry = { provider: string; id: string; contextWindow?: number | undefined };
type Credential = {
  id: string;
  provider: string;
  authKind?: "api_key" | "oauth" | "openai_compatible" | "cli" | undefined;
  contextWindow?: number | undefined;
};

export type ChatLimits =
  /** The deployment's own model (no member connection served the call). */
  | { kind: "included" }
  /** A Claude or ChatGPT sign-in whose 5-hour and weekly windows the server can read. */
  | { kind: "subscription"; credentialId: string; provider: string }
  /** Any other connection: the provider keeps the limits; `url` is its usage page when known. */
  | { kind: "provider"; provider: string; url: string | null };

export interface ChatContextView {
  usedTokens: number;
  contextWindow: number;
  /** 0..100, rounded; may read 100 when the last call filled the window. */
  percent: number;
  tone: ChatContextTone;
  limits: ChatLimits;
}

/** The sign-ins whose plan windows `models.subscriptionUsage` reads. */
const SUBSCRIPTION_PROVIDERS = new Set(["anthropic", "openai-codex"]);

/** Public usage pages; providers missing here get only the app's own Usage link. */
const PROVIDER_USAGE_URLS: Record<string, { api?: string; oauth?: string }> = {
  anthropic: {
    api: "https://console.anthropic.com/settings/usage",
    oauth: "https://claude.ai/settings/usage",
  },
  openai: { api: "https://platform.openai.com/usage" },
  "openai-codex": { oauth: "https://chatgpt.com/codex/settings/usage" },
  openrouter: { api: "https://openrouter.ai/activity" },
  google: { api: "https://aistudio.google.com/usage" },
  mistral: { api: "https://console.mistral.ai/usage" },
  groq: { api: "https://console.groq.com/dashboard/usage" },
  deepseek: { api: "https://platform.deepseek.com/usage" },
  xai: { api: "https://console.x.ai" },
};

export function providerUsageUrl(provider: string, oauth = false): string | null {
  const urls = PROVIDER_USAGE_URLS[provider];
  if (!urls) return null;
  return (oauth ? (urls.oauth ?? urls.api) : (urls.api ?? urls.oauth)) ?? null;
}

export function chatLimits(credential: Credential | undefined, provider: string): ChatLimits {
  if (!credential) return { kind: "included" };
  const oauth = credential.authKind === "oauth";
  if (oauth && SUBSCRIPTION_PROVIDERS.has(credential.provider))
    return { kind: "subscription", credentialId: credential.id, provider: credential.provider };
  return {
    kind: "provider",
    provider: credential.provider || provider,
    url:
      credential.authKind === "openai_compatible"
        ? null
        : providerUsageUrl(credential.provider, oauth),
  };
}

/**
 * The ring's view, or null when it should stay hidden: nothing recorded yet, a connection that
 * was removed, or no known context window for the model. The connection's own window (custom
 * servers) wins over the catalog's.
 */
export function chatContextView(
  usage: ThreadContextUsage | undefined,
  catalog: readonly CatalogEntry[] | undefined,
  credentials: readonly Credential[] | undefined,
): ChatContextView | null {
  if (!usage) return null;
  const credential = usage.modelCredentialId
    ? credentials?.find((entry) => entry.id === usage.modelCredentialId)
    : undefined;
  if (usage.modelCredentialId && !credential) return null;
  const find = (provider: string | null, model: string | null) =>
    provider && model
      ? catalog?.find((entry) => entry.provider === provider && entry.id === model)?.contextWindow
      : undefined;
  const contextWindow =
    credential?.contextWindow ??
    find(usage.provider, usage.model) ??
    find(usage.runProvider, usage.runModel);
  if (!contextWindow || contextWindow <= 0) return null;
  const percent = Math.min(100, Math.max(0, Math.round((usage.usedTokens / contextWindow) * 100)));
  return {
    usedTokens: usage.usedTokens,
    contextWindow,
    percent,
    tone: chatContextTone(percent),
    limits: chatLimits(credential, usage.provider),
  };
}

/** "12.3K", "1.05M": compact token counts in the member's language. */
export function formatTokenCount(tokens: number, locale = "en"): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(
    tokens,
  );
}
