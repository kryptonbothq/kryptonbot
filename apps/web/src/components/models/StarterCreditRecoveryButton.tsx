// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { Trans } from "@lingui/react/macro";
import { useStarterCreditRecovery } from "@krypton/chat-ui/hooks";
import { Button } from "@krypton/ui-web";
import { analyticsSurface } from "../../lib/platform/desktop";
import { useSpaceRpc } from "../../lib/query/space-rpc";

export function StarterCreditRecoveryButton({
  onClick,
  className,
}: {
  onClick: () => void;
  className?: string;
}) {
  const rpc = useSpaceRpc();
  const clicked = useStarterCreditRecovery(analyticsSurface(), async (input) =>
    rpc.analytics.starterCreditRecovery(input),
  );
  return (
    <Button
      variant="text"
      className={className}
      onClick={() => {
        clicked();
        onClick();
      }}
    >
      <Trans>Try with Krypton credits</Trans>
    </Button>
  );
}
