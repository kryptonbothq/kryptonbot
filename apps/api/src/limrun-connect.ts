// Added for the Krypton fork, November 2026 (both editions): the Limrun connect. The customer's own
// Limrun API key is checked with an MCP initialize and tools/list against Limrun's remote MCP
// server, through the same guarded transport as any remote MCP endpoint, and only then saved as an
// ordinary workspace MCP server whose Authorization header is encrypted like other MCP secrets.
// The key is never logged, returned or put in an error message.
import { listRemoteMcpTools } from "@krypton/adapters";
import type { LimrunConnectError, McpServerConfigInput } from "@krypton/contracts";
import {
  LIMRUN_CATALOG_ID,
  LIMRUN_CONNECT_PER_MINUTE,
  LIMRUN_MCP_ENDPOINT,
} from "@krypton/contracts";
import { ORPCError } from "@orpc/server";
import { gitHubProbeReason } from "./github-connect.js";
import type { RouterDeps } from "./router.js";
import { connectTryAllowed } from "./woocommerce-connect.js";

export const LIMRUN_MESSAGES: Record<LimrunConnectError, string> = {
  key: "That doesn't look like a Limrun API key. Create one in the Limrun console under Settings, API Keys, and paste it here.",
  auth: "Limrun did not accept this API key. It may be mistyped or revoked. Create a new one and try again.",
  unreachable: "Limrun did not answer. Try again in a moment.",
  rate_limited: "Too many tries. Wait a minute and try again.",
  plan: "Limrun isn't available on this account. Contact support if you need it.",
};

/** Connect tries per workspace per minute, apart from the other connect flows. */
export const limrunConnectAllowed = (spaceId: string, now = Date.now()): boolean =>
  connectTryAllowed(`limrun:${spaceId}`, LIMRUN_CONNECT_PER_MINUTE, now);

export function limrunFailure(reason: LimrunConnectError) {
  return new ORPCError(reason === "rate_limited" ? "TOO_MANY_REQUESTS" : "BAD_REQUEST", {
    message: LIMRUN_MESSAGES[reason],
    data: { reason },
  });
}

/** What a failed handshake means; Limrun's own text is never passed on. A 403 is a refused key too. */
export function limrunProbeReason(error: unknown): LimrunConnectError {
  const reason = gitHubProbeReason(error);
  return reason === "auth" || reason === "forbidden" ? "auth" : "unreachable";
}

/** The server config to save for a key. Never logged or returned: it holds the key. */
export function limrunServerConfig(apiKey: string) {
  return {
    transport: "streamable_http" as const,
    slug: LIMRUN_CATALOG_ID,
    name: "Limrun",
    description: "Limrun's cloud Android emulators and iOS simulators, on your own Limrun account.",
    enabled: true,
    endpoint: LIMRUN_MCP_ENDPOINT,
    headers: { Authorization: `Bearer ${apiKey}` },
  } satisfies McpServerConfigInput;
}

/** Probes Limrun with the key; throws the customer-facing failure, else returns the tool count. */
export async function checkLimrunKey(
  deps: Pick<RouterDeps, "remoteConnectors" | "env">,
  config: ReturnType<typeof limrunServerConfig>,
): Promise<number> {
  try {
    const tools = await listRemoteMcpTools({
      endpoint: config.endpoint,
      headers: config.headers,
      fetch: deps.remoteConnectors?.fetch,
      resolveHostname: deps.remoteConnectors?.resolveHostname,
      allowPrivateEndpoint: deps.env.mcpAllowPrivateEndpoint === true,
    });
    return tools.length;
  } catch (error) {
    throw limrunFailure(limrunProbeReason(error));
  }
}
