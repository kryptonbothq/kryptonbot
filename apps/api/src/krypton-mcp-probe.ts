// Modified for the Krypton fork, December 2026: moved out of routes/mcp.ts so the tool listing in
// integrations/mcp-servers.ts shares it without a cycle.
import { GITHUB_CATALOG_ID, LIMRUN_CATALOG_ID } from "@krypton/contracts";
import { gitHubConnectAllowed, gitHubFailure } from "./github-connect.js";
import { limrunConnectAllowed, limrunFailure } from "./limrun-connect.js";
import { wooCommerceConnectAllowed, wooCommerceFailure } from "./woocommerce-connect.js";

/**
 * Krypton fork hook: a check or tool listing reaches out with the stored merchant password or
 * token, so both share the per-minute cap of connecting.
 */
export function kryptonProbeAllowed(server: { slug: string }, spaceId: string): void {
  if (server.slug.startsWith("woocommerce-") && !wooCommerceConnectAllowed(`test:${spaceId}`))
    throw wooCommerceFailure("rate_limited");
  if (server.slug === GITHUB_CATALOG_ID && !gitHubConnectAllowed(`test:${spaceId}`))
    throw gitHubFailure("rate_limited");
  if (server.slug === LIMRUN_CATALOG_ID && !limrunConnectAllowed(`test:${spaceId}`))
    throw limrunFailure("rate_limited");
}
