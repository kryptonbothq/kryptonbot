// Krypton fork, October 2026: resend the verification email from the "Check your email" page.
import { Button, Input, Label } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { authClient } from "../lib/auth/auth";
import { authErrorText } from "../lib/query/user-error";

const VERIFY_EMAIL_KEY = "krypton:verify-email";
// The server allows 3 verification emails per 10 minutes.
export const RESEND_EMAIL_WAIT_SECONDS = 60;

/** Kept for this tab only, so the "Check your email" page can resend without asking again. */
export function rememberVerifyEmail(email: string) {
  try {
    window.sessionStorage.setItem(VERIFY_EMAIL_KEY, email);
  } catch {
    // Storage blocked: the resend form asks for the address instead.
  }
}

function rememberedVerifyEmail(): string {
  try {
    return window.sessionStorage.getItem(VERIFY_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

export function KryptonResendVerification({ immediate }: { immediate?: boolean } = {}) {
  const { t } = useLingui();
  const [email, setEmail] = useState(rememberedVerifyEmail);
  const [until, setUntil] = useState(
    () => Date.now() + (immediate ? 0 : RESEND_EMAIL_WAIT_SECONDS) * 1000,
  );
  const [now, setNow] = useState(() => Date.now());
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const known = Boolean(rememberedVerifyEmail());
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));

  useEffect(() => {
    if (Date.now() >= until) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);

  async function resend() {
    const address = email.trim();
    if (!address) return;
    setSending(true);
    setSent(false);
    setError(null);
    try {
      const result = await authClient.sendVerificationEmail({
        email: address,
        callbackURL: "/sign-in?verified=1",
      });
      if (result.error) {
        setError(authErrorText(result.error, t`Could not continue`));
        return;
      }
      rememberVerifyEmail(address);
      setSent(true);
      setUntil(Date.now() + RESEND_EMAIL_WAIT_SECONDS * 1000);
      setNow(Date.now());
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mb-6 flex w-full flex-col items-center text-body">
      {known ? null : (
        <div className="mb-2 w-full text-start">
          <Label htmlFor="verify-email" className="text-muted-foreground">
            <Trans>Email</Trans>
          </Label>
          <Input
            id="verify-email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            onKeyDown={(event) => {
              // The page's own form would otherwise submit the sign-up again.
              if (event.key !== "Enter") return;
              event.preventDefault();
              if (seconds === 0) void resend();
            }}
            placeholder={t`Your email address`}
            className="mt-2 h-12 rounded-xl px-4 text-body-lg md:text-body-lg"
          />
        </div>
      )}
      {sent ? (
        <p role="status" className="text-muted-foreground">
          <Trans>Email sent again</Trans>
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        variant="link"
        size="sm"
        disabled={sending || seconds > 0 || !email.trim()}
        className="text-muted-foreground tabular-nums"
        onClick={() => void resend()}
      >
        {seconds > 0 ? <Trans>Resend email in {seconds}s</Trans> : <Trans>Resend email</Trans>}
      </Button>
    </div>
  );
}
