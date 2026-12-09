// Krypton fork, November 2026: an MCP sign-in started in the mobile app (state "m."+uuid) lands on
// the registered web callback inside the app's auth session. This page runs before and without
// the web session: it hands code and state to the server's HTTPS app-return link, which only the
// app's auth session catches (a Universal Link), and the app finishes with its own bearer token.
// Never krypton://, which another app could register. A browser signed in to krypton.bot must
// never finish it here, so this is mounted outside SessionApp; a browser that is not the app's
// session lands on the server's page that says how to finish.
import { mobileIntegrationsReturnUrl } from "@krypton/contracts";
import { Trans } from "@lingui/react/macro";
import { useEffect, useState } from "react";

export const MCP_OAUTH_CALLBACK_PATH = "/mcp/oauth/callback";
const MOBILE_STATE = /^m\.[0-9a-f-]{36}$/;

/** True for the mobile app's MCP sign-in on the callback page. */
export function isMobileMcpReturn(location: Pick<Location, "pathname" | "search">): boolean {
  if (location.pathname !== MCP_OAUTH_CALLBACK_PATH) return false;
  return MOBILE_STATE.test(new URLSearchParams(location.search).get("state") ?? "");
}

/** The app link for this callback: the code and state, or the cancellation. */
export function mcpAppReturnLink(search: string, origin: string): string {
  const params = new URLSearchParams(search);
  const state = params.get("state") ?? "";
  const code = params.get("code") ?? "";
  return mobileIntegrationsReturnUrl(
    origin,
    code && !params.get("error")
      ? { mcp_code: code, mcp_state: state }
      : { mcp_error: "cancelled", mcp_state: state },
  );
}

export function McpOAuthAppReturnPage() {
  // Read once; the address bar and history then drop the code.
  const [link] = useState(() => mcpAppReturnLink(window.location.search, window.location.origin));
  useEffect(() => {
    window.history.replaceState(null, "", MCP_OAUTH_CALLBACK_PATH);
    window.location.replace(link);
  }, [link]);
  return (
    <div className="grid min-h-screen place-items-center bg-background p-6 text-center">
      <div className="grid gap-4">
        <p className="text-heading3 text-foreground">
          <Trans>Signed in. Return to the Krypton app to finish.</Trans>
        </p>
        <a
          href={link}
          className="mx-auto rounded-full bg-primary px-5 py-2.5 font-medium text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Trans>Return to Krypton</Trans>
        </a>
      </div>
    </div>
  );
}
