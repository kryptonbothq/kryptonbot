// Added for the Krypton fork, October 2026 (both editions): WooCommerce's official MCP server.
// A store serves it at /wp-json/mcp/mcp-adapter-default-server (the WordPress MCP Adapter, with
// WooCommerce 11.3 or later) and takes a WordPress username plus an Application Password. The
// Connect card checks the store with an MCP handshake, then saves an ordinary workspace MCP row.
import * as z from "zod";

export const WOOCOMMERCE_CATALOG_ID = "woocommerce";
export const WOOCOMMERCE_MCP_PATH = "/wp-json/mcp/mcp-adapter-default-server";
/** Connect and verify tries per workspace per minute. */
export const WOOCOMMERCE_CONNECT_PER_MINUTE = 5;

export const WOOCOMMERCE_CONNECT_ERRORS = [
  "url",
  "redirect",
  "auth",
  "not_found",
  "blocked",
  "unreachable",
  "rate_limited",
  "plan",
] as const;
export type WooCommerceConnectError = (typeof WOOCOMMERCE_CONNECT_ERRORS)[number];

export const WooCommerceConnectInput = z.object({
  storeUrl: z.string().trim().min(1).max(2048),
  username: z.string().trim().min(1).max(256),
  appPassword: z.string().trim().min(1).max(256),
});
export type WooCommerceConnectInput = z.infer<typeof WooCommerceConnectInput>;

/**
 * The MCP endpoint of a store address, or null when the address is no usable store: https only
 * (a bare domain gets https), a real domain name rather than an IP address or single label, no
 * credentials, port, query or fragment. A pasted wp-json or full endpoint address is trimmed to
 * the store; a store in a sub-folder keeps its folder. DNS and redirects are checked on the server.
 */
export function wooCommerceEndpoint(input: string): { endpoint: string; host: string } | null {
  const text = input.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/\.$/, "");
  // An IPv6 literal keeps its brackets in hostname; an IPv4 one is all digits and dots.
  if (!host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host)) return null;
  const folder = url.pathname.replace(/\/wp-json(\/.*)?$/i, "").replace(/\/+$/, "");
  return { endpoint: `https://${host}${folder}${WOOCOMMERCE_MCP_PATH}`, host };
}

/** True for an endpoint on the WooCommerce MCP path of any store; the catalog meters them as one. */
export function isWooCommerceEndpoint(url: Pick<URL, "pathname">): boolean {
  return url.pathname.replace(/\/+$/, "").toLowerCase().endsWith(WOOCOMMERCE_MCP_PATH);
}

/** Row slug of a store: one row per store address, so a workspace can connect several. */
export function wooCommerceSlug(host: string): string {
  return `woocommerce-${host.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
    .slice(0, 64)
    .replace(/-+$/, "");
}
