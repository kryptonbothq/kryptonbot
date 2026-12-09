// Krypton fork, October 2026: resend the emailed sign-in code after a short wait.
import { Button } from "@krypton/ui-web";
import { Trans } from "@lingui/react/macro";
import { useEffect, useState } from "react";

// The server allows 10 sends per 15 minutes, so a minute between sends never hits that limit.
export const RESEND_WAIT_SECONDS = 60;

/** Seconds left until `until` (epoch ms), ticking once a second. */
function useSecondsLeft(until: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** Mounts when a code was just sent; `onResend` returns true once a new code is on its way. */
export function KryptonResendCode({
  disabled,
  onResend,
}: {
  disabled: boolean;
  onResend: () => Promise<boolean>;
}) {
  const [until, setUntil] = useState(() => Date.now() + RESEND_WAIT_SECONDS * 1000);
  const [sending, setSending] = useState(false);
  const [resent, setResent] = useState(false);
  const seconds = useSecondsLeft(until);

  async function resend() {
    setSending(true);
    setResent(false);
    try {
      if (await onResend()) {
        setResent(true);
        setUntil(Date.now() + RESEND_WAIT_SECONDS * 1000);
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mt-3 flex flex-col items-center text-body">
      {resent ? (
        <p role="status" className="text-muted-foreground">
          <Trans>New code sent</Trans>
        </p>
      ) : null}
      <Button
        type="button"
        variant="link"
        size="sm"
        disabled={disabled || sending || seconds > 0}
        className="text-muted-foreground tabular-nums"
        onClick={() => void resend()}
      >
        {seconds > 0 ? <Trans>Resend code in {seconds}s</Trans> : <Trans>Resend code</Trans>}
      </Button>
    </div>
  );
}
