// Krypton fork, October 2026: while an app's sign-in window is open, say where to finish it and
// offer Cancel. A closed-looking popup no longer counts as cancelled (lib/mcp-connect.ts).
import { Button, Spinner } from "@krypton/ui-web";
import { Trans } from "@lingui/react/macro";
import { useSyncExternalStore } from "react";
import { mcpSignInWaiting, subscribeMcpSignIn } from "../lib/integrations/mcp-connect";

export function McpSignInWaiting({ className = "" }: { className?: string }) {
  const waiting = useSyncExternalStore(subscribeMcpSignIn, mcpSignInWaiting, () => null);
  if (!waiting) return null;
  return (
    <div
      role="status"
      data-testid="mcp-sign-in-waiting"
      className={`flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-body text-foreground shadow-sm ${className}`}
    >
      <Spinner className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <Trans>Finish signing in in the window that opened.</Trans>
      </span>
      <Button type="button" variant="ghost" size="sm" onClick={waiting.cancel}>
        <Trans>Cancel</Trans>
      </Button>
    </div>
  );
}
