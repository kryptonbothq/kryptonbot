// Krypton fork, November 2026: integration sign-ins (MCP OAuth, catalog connectors)
// run in the app's in-app auth session (iOS ASWebAuthenticationSession, Android Custom Tab), even
// when the phone's browser is not signed in to the server. A sign-in with an answer (MCP)
// comes back on the server's HTTPS return, which the auth session itself catches because the
// domain vouches for this app (iOS 17.4+, applinks); the krypton:// scheme, which any app can
// register, never carries one. The app finishes with its own bearer token, bound to the server,
// session and workspace the sign-in started with. Where that return is not available (older iOS,
// Android for now, another server, or a server without the support) the web fallback stays.
import { MOBILE_INTEGRATIONS_CALLBACK_URL } from "@krypton/contracts";
import { Linking, Platform } from "react-native";
import type { ApiRequestContext } from "./api/api";
import { captureApiRequestContext, currentApiBase, rpc } from "./api/api";
import { passwordResetCapabilities } from "./auth/api-auth";
import { t } from "./i18n/i18n";
import { httpsReturnUrl, integrationReturnParams } from "./integration-return";

/** States the server marks as mobile: MCP ("m."+uuid). */
export const MOBILE_STATE_PREFIX = "m.";

/** The server, session and workspace a sign-in started with; it finishes with exactly these. */
export const captureSignIn = (): Promise<ApiRequestContext> => captureApiRequestContext();

/** Throws when the server or the signed-in session changed while the sign-in was open. */
export async function requireSignInCurrent(context: ApiRequestContext): Promise<void> {
  const now = await captureApiRequestContext().catch(() => null);
  if (now?.apiBase !== context.apiBase || now.sessionGeneration !== context.sessionGeneration)
    throw new Error(t("Sign-in expired. Try again."));
}

/** iOS 17.4 is the first where the auth session itself catches an HTTPS return. */
function authSessionCatchesHttps(): boolean {
  if (Platform.OS !== "ios") return false;
  const [major = 0, minor = 0] = String(Platform.Version).split(".").map(Number);
  return major > 17 || (major === 17 && minor >= 4);
}

/**
 * The server's verified HTTPS return when this device's auth session catches it and this binary is
 * associated with the server's domain (app.config.ts, applinks), and the server says it serves the
 * association file for iOS (nativePasskeys.ios, as passkeys check); otherwise null.
 * ponytail: Android Custom Tabs hand App Links to the app only best effort (never for a same-host
 * redirect), so Android keeps the web fallback for answers until that is proven on a device.
 */
export async function verifiedReturnUrl(apiBase: string): Promise<string | null> {
  if (!authSessionCatchesHttps()) return null;
  const server = new URL(apiBase);
  // Deferred like passkey.ts reads it, so screens importing this file load no native module.
  const constants = await import("expo-constants").catch(() => null);
  const domains: unknown = constants?.default.expoConfig?.extra?.passkeyRpIds;
  const host = server.hostname.toLowerCase();
  if (server.protocol !== "https:" || !Array.isArray(domains) || !domains.includes(host))
    return null;
  // Without the server's association file the HTTPS return never fires: keep the web fallback.
  const capabilities = await passwordResetCapabilities(apiBase).catch(() => null);
  const served = capabilities?.nativePasskeys?.ios === true;
  return served && capabilities?.passkeyRpId?.toLowerCase() === host
    ? httpsReturnUrl(apiBase)
    : null;
}

/**
 * Opens the provider's sign-in in the in-app auth session and waits for it to come back. The
 * values of a matching return, or null when the person closed it, anything else came back, or a
 * sign-in with an answer has no verified return here. A catalog connect (`expectedState` null)
 * without one closes on the plain krypton://integrations. On a build without the native module it
 * opens the system browser and answers null.
 */
export async function runInAppSignIn(
  url: string,
  expectedState: string | null,
  apiBase: string = currentApiBase(),
): Promise<URLSearchParams | null> {
  const verified = await verifiedReturnUrl(apiBase);
  const returnUrl = verified ?? (expectedState === null ? MOBILE_INTEGRATIONS_CALLBACK_URL : null);
  if (!returnUrl) return null;
  const browser = await import("expo-web-browser").catch(() => null);
  if (!browser) {
    await Linking.openURL(url);
    return null;
  }
  // Not ephemeral: the person's Google, GitHub or Meta sign-in in the browser is reused.
  const result = await browser.openAuthSessionAsync(url, returnUrl, {
    preferEphemeralSession: false,
    preferUniversalLinks: verified !== null,
  });
  return result.type === "success"
    ? integrationReturnParams(result.url, expectedState, returnUrl)
    : null;
}

/**
 * An MCP server's OAuth sign-in. "connected" once finished in the app, the begin status when no
 * sign-in was needed, null when closed, and "opened" when the server has no mobile return: the
 * sign-in then runs in the system browser as before. With `web`, such a server answers "web"
 * instead and nothing opens, so the caller can send the person to the web Integrations.
 */
export async function signInMcp(
  serverId: string,
  web = false,
): Promise<
  "connected" | "opened" | "web" | "already_connected" | "authorization_not_requested" | null
> {
  const context = await captureSignIn();
  // Without a verified return the server's ordinary sign-in runs, in the system browser.
  const inApp = (await verifiedReturnUrl(context.apiBase)) !== null;
  const started = await rpc(
    "mcp/oauth/begin",
    { serverId, ...(inApp ? { client: "mobile" as const } : {}) },
    { requestContext: context },
  );
  if (started.status !== "authorization_required") return started.status;
  const { sessionId, authorizationUrl } = started;
  if (!sessionId.startsWith(MOBILE_STATE_PREFIX)) {
    if (web) return "web";
    await Linking.openURL(authorizationUrl);
    return "opened";
  }
  const answer = await runInAppSignIn(authorizationUrl, sessionId, context.apiBase);
  const code = answer?.get("mcp_code");
  if (!code) return null;
  await requireSignInCurrent(context);
  await rpc(
    "mcp/oauth/complete",
    { sessionId, code, state: sessionId },
    { requestContext: context },
  );
  return "connected";
}

/**
 * connections/begin and the opener for a catalog connector (Composio, Pipedream). The vendor
 * sends a mobile connect back to the app when the server says so (appReturn); the poll of
 * connections/complete stays the result either way, also when the person just closes the page.
 */
export function inAppConnectionDeps(options: { signal?: AbortSignal } = {}) {
  let appReturn = false;
  return {
    begin: async (input: { connectorId: string; provider: string; displayName: string }) => {
      const started = await rpc("connections/begin", { ...input, client: "mobile" }, options);
      appReturn = started.appReturn === true;
      return started;
    },
    openUrl: (url: string) => (appReturn ? runInAppSignIn(url, null) : Linking.openURL(url)),
  };
}

export { gitHubStateIsMobile, integrationReturnParams } from "./integration-return";
