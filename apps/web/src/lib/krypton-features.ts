// Krypton fork, October 2026: what this deployment offers (public vs cloud), read without blocking.
import { useQuery } from "@tanstack/react-query";
import { queryClient, useQueryUserId } from "./query/query";

export type KryptonFeatureFlags = {
  supermemory: boolean;
  mcpCatalog: boolean;
  higgsfield: boolean;
  computers: boolean;
};

export type KryptonFeatures =
  | { cloud: false }
  | { cloud: true; plan: string; features: KryptonFeatureFlags };

export type KryptonClientConfig = {
  cloud: boolean;
  supportUrl: string | null;
  /** Integrations "Submit a plugin": the Discord #submit-plugin channel; null uses supportUrl. */
  submitPluginUrl: string | null;
  cloudUrl: string;
  onboardingSteps: boolean;
  /** Sign in with GitHub: the server has a GitHub OAuth App. */
  githubSignIn: boolean;
};

const PUBLIC: KryptonFeatures = { cloud: false };
export const DEFAULT_CLIENT_CONFIG: KryptonClientConfig = {
  cloud: false,
  supportUrl: null,
  submitPluginUrl: null,
  cloudUrl: "https://krypton.bot",
  onboardingSteps: true,
  githubSignIn: false,
};
const TIMEOUT_MS = 5_000;

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(path, {
    credentials: "include",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    return new URL(value).protocol === "https:" ? value.replace(/\/$/, "") : null;
  } catch {
    return null;
  }
}

/**
 * The cloud answers /api/v1/krypton/me; the public build has no such route (404). Any failure
 * means public mode, so a cloud outage never blocks onboarding or the app.
 */
export async function fetchKryptonFeatures(): Promise<KryptonFeatures> {
  try {
    const body = record(await getJson("/api/v1/krypton/me"));
    const features = record(body.features);
    return {
      cloud: true,
      plan: typeof body.plan === "string" ? body.plan : "free",
      features: {
        supermemory: features.supermemory === true,
        mcpCatalog: features.mcpCatalog === true,
        higgsfield: features.higgsfield === true,
        computers: features.computers === true,
      },
    };
  } catch {
    return PUBLIC;
  }
}

export async function fetchKryptonClientConfig(): Promise<KryptonClientConfig> {
  try {
    const body = record(await getJson("/api/v1/krypton/client-config"));
    return {
      cloud: body.cloud === true,
      supportUrl: httpsUrl(body.supportUrl),
      submitPluginUrl: httpsUrl(body.submitPluginUrl),
      cloudUrl: httpsUrl(body.cloudUrl) ?? DEFAULT_CLIENT_CONFIG.cloudUrl,
      onboardingSteps: body.onboardingSteps !== false,
      githubSignIn: body.githubSignIn === true,
    };
  } catch {
    return DEFAULT_CLIENT_CONFIG;
  }
}

/** Public mode until the cloud says otherwise; never throws, never suspends. */
export function useKryptonFeatures(): KryptonFeatures {
  const userId = useQueryUserId();
  const { data } = useQuery(
    {
      queryKey: ["krypton-features", userId],
      queryFn: fetchKryptonFeatures,
      staleTime: 5 * 60_000,
      retry: false,
    },
    // Explicit client: the account menu and onboarding also render outside the provider in tests.
    queryClient,
  );
  return data ?? PUBLIC;
}

const CLIENT_CONFIG_QUERY = {
  queryKey: ["krypton-client-config"],
  queryFn: fetchKryptonClientConfig,
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
} as const;

/**
 * The cached client config (one request per page load), for loaders outside React. Never rejects:
 * a user switch clears the cache and cancels the fetch (CancelledError), which reads as unknown.
 */
export function loadKryptonClientConfig(): Promise<KryptonClientConfig> {
  return queryClient.ensureQueryData(CLIENT_CONFIG_QUERY).catch(() => DEFAULT_CLIENT_CONFIG);
}

export function useKryptonClientConfig(): KryptonClientConfig & { loaded: boolean } {
  const { data } = useQuery(CLIENT_CONFIG_QUERY, queryClient);
  return { ...(data ?? DEFAULT_CLIENT_CONFIG), loaded: data !== undefined };
}

/**
 * Krypton Cloud (krypton.bot and the apps that load it), not a self-hosted install. True until
 * client-config answers, so self-host offers never flash on the cloud; a failed fetch still
 * resolves (to self-host), so self-host shows them once it loads.
 */
export function useIsKryptonCloud(): boolean {
  const config = useKryptonClientConfig();
  const features = useKryptonFeatures();
  return !config.loaded || config.cloud || features.cloud;
}

/**
 * Where an upgrade goes: the cloud's billing settings, or sign-up on the cloud from self-host.
 * `plan` opens that plan after sign-up: catalog apps pass "mcp", so a self-hoster signs up free,
 * buys MCP only and uses the premium apps with the key.
 */
export function kryptonUpgradeTarget(
  features: KryptonFeatures,
  config: KryptonClientConfig,
  plan?: "mcp",
): { href: string; external: boolean } {
  if (features.cloud || config.cloud) return { href: "/app?settings=billing", external: false };
  return { href: `${config.cloudUrl}/sign-up${plan ? `?plan=${plan}` : ""}`, external: true };
}
