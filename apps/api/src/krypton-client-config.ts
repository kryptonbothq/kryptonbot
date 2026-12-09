// Krypton fork, October 2026: public client config (support link, cloud link) read at runtime.
import type { Hono } from "hono";

export const KRYPTON_CLIENT_CONFIG_PATH = "/api/v1/krypton/client-config";
const DEFAULT_CLOUD_URL = "https://krypton.bot";

export type KryptonClientConfig = {
  /** The public build is never the cloud; the cloud repo answers true. */
  cloud: false;
  supportUrl: string | null;
  /** Integrations "Submit a plugin": the Discord #submit-plugin channel; null uses supportUrl. */
  submitPluginUrl: string | null;
  cloudUrl: string;
  /** Marketplace, Apps and Memory steps in onboarding; KRYPTON_ONBOARDING_STEPS=off skips them. */
  onboardingSteps: boolean;
  /** Sign in with GitHub: the server has a GitHub OAuth App (both KRYPTON_GITHUB_MCP_* set). */
  githubSignIn: boolean;
};

function httpsUrl(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export function kryptonClientConfig(env: Record<string, string | undefined>): KryptonClientConfig {
  return {
    cloud: false,
    supportUrl: httpsUrl(env.KRYPTON_SUPPORT_URL),
    submitPluginUrl: httpsUrl(env.KRYPTON_SUBMIT_PLUGIN_URL),
    cloudUrl: (httpsUrl(env.KRYPTON_CLOUD_URL) ?? DEFAULT_CLOUD_URL).replace(/\/$/, ""),
    onboardingSteps: env.KRYPTON_ONBOARDING_STEPS?.trim().toLowerCase() !== "off",
    // Same check as gitHubOAuthClient (github-oauth.ts pulls in the MCP client).
    githubSignIn: Boolean(
      env.KRYPTON_GITHUB_MCP_CLIENT_ID?.trim() && env.KRYPTON_GITHUB_MCP_CLIENT_SECRET?.trim(),
    ),
  };
}

/** Unauthenticated: the menu and onboarding read it before or without a session. */
export function mountKryptonClientConfig(app: Hono, env: Record<string, string | undefined>) {
  const config = kryptonClientConfig(env);
  app.get(KRYPTON_CLIENT_CONFIG_PATH, (c) => {
    c.header("cache-control", "public, max-age=300");
    return c.json(config);
  });
}
