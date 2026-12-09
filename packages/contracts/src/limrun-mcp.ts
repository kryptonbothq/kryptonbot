// Added for the Krypton fork, November 2026 (both editions): Limrun's remote MCP server, cloud
// Android emulators and iOS simulators for bots (owner 2026-11-03: Krypton never hosts emulators,
// it connects a ready service). The customer pastes their own Limrun API key; it is checked with an
// MCP handshake and saved as an ordinary MCP row whose Authorization header is encrypted. Limrun
// bills the customer's own account: never gated by plan or metered here.
import * as z from "zod";

export const LIMRUN_CATALOG_ID = "limrun";
export const LIMRUN_MCP_HOST = "mcp.limrun.com";
export const LIMRUN_MCP_ENDPOINT = `https://${LIMRUN_MCP_HOST}/mcp`;
/** Connect and verify tries per workspace per minute. */
export const LIMRUN_CONNECT_PER_MINUTE = 5;
/** Where the customer creates a key: Settings, API Keys. */
export const LIMRUN_CONSOLE_URL = "https://console.limrun.com";
export const LIMRUN_DOCS_URL = "https://docs.limrun.com/docs/agents/remote-mcp";

export const LIMRUN_CONNECT_ERRORS = [
  "key",
  "auth",
  "unreachable",
  "rate_limited",
  "plan",
] as const;
export type LimrunConnectError = (typeof LIMRUN_CONNECT_ERRORS)[number];

/** Limrun documents no key prefix, so only the shape of a header-safe token is checked here. */
export const LIMRUN_KEY_SHAPE = /^[A-Za-z0-9_.-]{20,256}$/;

export const LimrunConnectInput = z.object({
  apiKey: z.string().trim().regex(LIMRUN_KEY_SHAPE),
});
export type LimrunConnectInput = z.infer<typeof LimrunConnectInput>;

/** True for an endpoint on Limrun's hosted MCP server; the catalog counts it as the Limrun app. */
export function isLimrunMcpEndpoint(url: Pick<URL, "hostname">): boolean {
  return url.hostname.replace(/\.$/, "").toLowerCase() === LIMRUN_MCP_HOST;
}
