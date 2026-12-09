// Krypton fork, November 2026: the pure rules of an integration sign-in's return link
// (lib/integration-sign-in.ts), kept free of native modules so the router hook can use them.
import { INTEGRATION_RETURN_KEYS, KRYPTON_APP_RETURN_PATH } from "@krypton/contracts";

/** The server's verified HTTPS return for a sign-in started against this server. */
export function httpsReturnUrl(apiBase: string): string {
  return `${new URL(apiBase).origin}${KRYPTON_APP_RETURN_PATH}`;
}

const pathOf = (url: URL) => (url.pathname === "/" ? "" : url.pathname);

/**
 * The return's values when the link is the one the sign-in opened with (`returnUrl`) and carries
 * the state this sign-in started (any of state, github_state, mcp_state); null for anything else,
 * which is ignored. An answer counts only on the verified HTTPS return, never on krypton://.
 * `expectedState` null: a catalog connector, whose result is its poll, never the link.
 */
export function integrationReturnParams(
  url: string,
  expectedState: string | null,
  returnUrl: string,
): URLSearchParams | null {
  let link: URL;
  let expected: URL;
  try {
    link = new URL(url);
    expected = new URL(returnUrl);
  } catch {
    return null;
  }
  if (
    link.protocol !== expected.protocol ||
    link.host !== expected.host ||
    pathOf(link) !== pathOf(expected)
  )
    return null;
  if (expectedState === null) return link.searchParams;
  if (expected.protocol !== "https:") return null;
  const state =
    link.searchParams.get("state") ??
    link.searchParams.get("github_state") ??
    link.searchParams.get("mcp_state");
  return state === expectedState ? link.searchParams : null;
}

/** True for a sign-in's return link, which only the open auth session may consume. */
export function isIntegrationReturnLink(path: string): boolean {
  let link: URL;
  try {
    // A bare path ("/integrations?…") reads as the app's own link.
    link = new URL(
      /^[a-z][a-z0-9+.-]*:/i.test(path) ? path : `krypton://${path.replace(/^\/+/, "")}`,
    );
  } catch {
    return false;
  }
  // The HTTPS return (a Universal Link or App Link that reached the app outside its session).
  if (link.protocol === "https:") return link.pathname === KRYPTON_APP_RETURN_PATH;
  if (link.protocol !== "krypton:") return false;
  const screen = link.host || link.pathname.split("/").filter(Boolean)[0];
  if (screen !== "integrations") return false;
  return [...INTEGRATION_RETURN_KEYS, "state", "relay", "result"].some((key) =>
    link.searchParams.has(key),
  );
}

/** The claims of a GitHub sign-in state: the server marks a mobile one with `a: 1`. */
export function gitHubStateIsMobile(state: string): boolean {
  const payload = state.split(".")[0] ?? "";
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(
      globalThis.atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")),
    );
    return claims?.a === 1;
  } catch {
    return false;
  }
}
