// Added for the Krypton fork, October 2026 (both editions): the one-click WooCommerce connect.
// The store address is normalised and checked like any remote MCP endpoint (https only, no private
// or loopback addresses before or after DNS, no redirects), the store is asked for an MCP
// initialize and tools/list with the merchant's Application Password, and only then is it saved as
// an ordinary workspace MCP server whose Authorization header is encrypted like other MCP secrets.
import { listRemoteMcpTools } from "@krypton/adapters";
import type { McpServerConfigInput, WooCommerceConnectError } from "@krypton/contracts";
import {
  WOOCOMMERCE_CONNECT_PER_MINUTE,
  wooCommerceEndpoint,
  wooCommerceSlug,
} from "@krypton/contracts";
import { ORPCError } from "@orpc/server";
import type { RouterDeps } from "./router.js";

export const WOOCOMMERCE_MESSAGES: Record<WooCommerceConnectError, string> = {
  url: "Enter your store's web address, for example https://shop.example.com. It must start with https.",
  redirect:
    "This address redirects somewhere else. Enter the store's final address, for example with or without www.",
  auth: "The store did not accept this username and Application Password. Check both, or create a new Application Password for a Shop Manager user.",
  not_found:
    "This store has no WooCommerce MCP server. Install the MCP Adapter plugin and update WooCommerce to 11.3 or later.",
  blocked: "This address points to a private or internal network, so it can't be connected.",
  unreachable: "The store did not answer. Check the address and try again.",
  rate_limited: "Too many tries. Wait a minute and try again.",
  plan: "WooCommerce isn't available on this account. Contact support if you need it.",
};

const WINDOW_MS = 60_000;
const MAX_KEYS = 10_000;
const attempts = new Map<string, { start: number; count: number }>();

/**
 * One tries-per-minute window per key (a workspace, prefixed per connect flow).
 * ponytail: per process, a shared store if replicas multiply.
 */
export function connectTryAllowed(
  key: string,
  limit = WOOCOMMERCE_CONNECT_PER_MINUTE,
  now = Date.now(),
): boolean {
  if (attempts.size >= MAX_KEYS) {
    for (const [stale, hit] of attempts) if (now - hit.start >= WINDOW_MS) attempts.delete(stale);
    if (attempts.size >= MAX_KEYS) attempts.clear();
  }
  const hit = attempts.get(key);
  if (!hit || now - hit.start >= WINDOW_MS) {
    attempts.set(key, { start: now, count: 1 });
    return true;
  }
  hit.count += 1;
  return hit.count <= limit;
}

/** Connect tries per workspace per minute. */
export const wooCommerceConnectAllowed = (spaceId: string, now = Date.now()): boolean =>
  connectTryAllowed(spaceId, WOOCOMMERCE_CONNECT_PER_MINUTE, now);

export function wooCommerceFailure(reason: WooCommerceConnectError) {
  return new ORPCError(reason === "rate_limited" ? "TOO_MANY_REQUESTS" : "BAD_REQUEST", {
    message: WOOCOMMERCE_MESSAGES[reason],
    data: { reason },
  });
}

const EGRESS_REFUSALS = new Set([
  "Connector URL targets a private host",
  "Connector URL resolves to a private address",
]);

/** What a failed handshake means for the merchant; the store's own text is never passed on. */
export function wooCommerceProbeReason(error: unknown, depth = 0): WooCommerceConnectError {
  if (depth > 5 || !(error instanceof Error)) return "unreachable";
  // The MCP client reports an HTTP answer as an error whose `code` is the status.
  const { code } = error as { code?: unknown };
  if (code === 401 || code === 403) return "auth";
  if (code === 404 || code === 410) return "not_found";
  if (error.name === "ConnectorRedirectError") return "redirect";
  // The egress guard's own messages, matched whole: a store's HTTP 500 text must not read as blocked.
  if (EGRESS_REFUSALS.has(error.message)) return "blocked";
  return error.cause ? wooCommerceProbeReason(error.cause, depth + 1) : "unreachable";
}

/** The server config to save for a checked store. Never logged or returned: it holds the password. */
export function wooCommerceServerConfig(
  store: { endpoint: string; host: string },
  username: string,
  appPassword: string,
) {
  return {
    transport: "streamable_http" as const,
    slug: wooCommerceSlug(store.host),
    name: `WooCommerce (${store.host})`,
    description: "WooCommerce store, connected with an Application Password.",
    enabled: true,
    endpoint: store.endpoint,
    headers: {
      Authorization: `Basic ${Buffer.from(`${username}:${appPassword}`).toString("base64")}`,
    },
  } satisfies McpServerConfigInput;
}

/** Normalises and probes the store; throws the merchant-facing failure. Returns the config to save. */
export async function checkWooCommerceStore(
  deps: Pick<RouterDeps, "remoteConnectors" | "env">,
  input: { storeUrl: string; username: string; appPassword: string },
) {
  const store = wooCommerceEndpoint(input.storeUrl);
  if (!store) throw wooCommerceFailure("url");
  const config = wooCommerceServerConfig(store, input.username, input.appPassword);
  try {
    // Initialize, then tools/list, through the guarded transport: DNS is checked on every
    // connection and a redirect is refused, so a public name cannot lead to a private address.
    await listRemoteMcpTools({
      endpoint: config.endpoint,
      headers: config.headers,
      fetch: deps.remoteConnectors?.fetch,
      resolveHostname: deps.remoteConnectors?.resolveHostname,
      allowPrivateEndpoint: deps.env.mcpAllowPrivateEndpoint === true,
    });
  } catch (error) {
    throw wooCommerceFailure(wooCommerceProbeReason(error));
  }
  return config;
}
