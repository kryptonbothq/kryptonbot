// Added for the Krypton fork, November 2026 (owner 2026-10-29): Settings > Account ends with a danger
// zone that deletes the account. The modal has three steps: what gets deleted
// (with "export my data first"), a 6-digit code emailed to the account, then typing DELETE. The
// server enforces the code and the word; the final screen signs out.
import {
  Button,
  buttonVariants,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
  Label,
  Spinner,
  Textarea,
} from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  Bot,
  CheckCircle2,
  FileText,
  MessagesSquare,
  Monitor,
  Plug,
  Sparkles,
  TriangleAlert,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  DELETION_REASON_MAX,
  DeletionStepError,
  deleteAccount,
  sendDeletionCode,
  verifyDeletionCode,
} from "../lib/auth/account-security";
import { clearComposerDrafts } from "../lib/composer/composer-draft";
import { forgetSignedIn } from "../lib/auth/returning-user";
import { KryptonResendCode } from "./krypton-resend-code";

export const DELETE_WORD = "DELETE";
/** Quick picks for the optional reason; the server accepts the same values. */
export const DELETION_REASONS = [
  "missing_features",
  "switched_service",
  "unused",
  "too_complex",
  "low_quality",
  "other",
] as const;
export type DeletionReason = (typeof DELETION_REASONS)[number];
type Step = "review" | "code" | "confirm" | "deleting" | "done";
/** What takes focus when a step opens; step 1 keeps the dialog's own initial focus. */
const STEP_FOCUS: Partial<Record<Step, string>> = {
  code: "delete-account-code",
  confirm: "delete-account-word",
  deleting: "delete-account-busy",
  done: "delete-account-done",
};

/** The danger zone card. */
export function KryptonDeleteAccountSection({ email }: { email?: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <section
      data-testid="delete-account-zone"
      aria-labelledby="delete-account-title"
      className="rounded-xl border border-destructive/40 bg-destructive/[0.03] px-4 py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 max-w-prose">
          <h3 id="delete-account-title" className="text-body-lg font-medium text-destructive">
            <Trans>Delete account</Trans>
          </h3>
          <p className="mt-0.5 text-body-sm text-muted-foreground">
            <Trans>Permanently delete your Krypton account and everything in it.</Trans>
          </p>
        </div>
        <Button
          variant="outline"
          className="border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setOpen(true)}
        >
          <Trans>Delete account…</Trans>
        </Button>
      </div>
      {/* Mounted only while open, so each opening starts clean at step 1. */}
      {open ? <KryptonDeleteAccountDialog open onOpenChange={setOpen} email={email} /> : null}
    </section>
  );
}

function useDeletionErrorText() {
  const { t } = useLingui();
  // `deleting`: the failure came from the delete itself, not from sending or checking the code.
  return (error: unknown, deleting = false): string => {
    const code = error instanceof DeletionStepError ? error.code : undefined;
    switch (code) {
      case "INVALID_OTP":
        return t`That code is not right. Check the email and try again.`;
      case "OTP_EXPIRED":
        return t`This code expired or was already used. Send a new code.`;
      case "TOO_MANY_ATTEMPTS":
        return t`Too many wrong codes. Try again in 15 minutes.`;
      case "RESEND_TOO_SOON":
        return t`A code was just sent. Wait a minute before asking for another.`;
      case "REAUTHENTICATION_REQUIRED":
        return t`Your code is no longer valid. Send a new code.`;
      case "CONFIRMATION_REQUIRED":
        return t`Type DELETE to confirm`;
      case "EMAIL_CODE_UNAVAILABLE":
        return t`This server cannot send email codes, so the account cannot be deleted here.`;
      default:
        return deleting
          ? t`Could not delete your account. Try again in a minute.`
          : t`Something went wrong. Check your connection and try again.`;
    }
  };
}

export function KryptonDeleteAccountDialog({
  open,
  onOpenChange,
  email,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  email?: string | null;
}) {
  const { t } = useLingui();
  const errorText = useDeletionErrorText();
  const [step, setStep] = useState<Step>("review");
  const [code, setCode] = useState("");
  const [word, setWord] = useState("");
  const [token, setToken] = useState("");
  const [reasonCode, setReasonCode] = useState<DeletionReason | null>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Each opening is its own attempt; a request still running from a dismissed one is ignored.
  const attempt = useRef(0);
  useEffect(() => {
    attempt.current += 1;
    if (!open) return;
    setStep("review");
    setCode("");
    setWord("");
    setToken("");
    setPending(false);
    setError(null);
  }, [open]);
  useEffect(() => {
    if (step !== "done") return;
    // The account is gone: its saved composer drafts must not outlive it.
    clearComposerDrafts();
    // Nothing left to sign in to: the next visit offers sign up again.
    forgetSignedIn();
    const timer = setTimeout(() => window.location.assign("/sign-in"), 6_000);
    return () => clearTimeout(timer);
  }, [step]);

  // Keyboard and screen-reader users land on each new step's field (or its title once busy).
  useEffect(() => {
    const target = STEP_FOCUS[step];
    if (target) document.getElementById(target)?.focus();
  }, [step]);

  async function run(
    work: () => Promise<void>,
    onError?: (error: unknown) => void,
    deleting = false,
  ) {
    const started = attempt.current;
    setPending(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      if (attempt.current !== started) return;
      setError(errorText(cause, deleting));
      onError?.(cause);
    } finally {
      if (attempt.current === started) setPending(false);
    }
  }

  const sendCode = () =>
    run(
      async () => {
        await sendDeletionCode();
        setCode("");
        setStep("code");
      },
      // A code from a moment ago is still good: let them type it.
      (cause) => {
        if (cause instanceof DeletionStepError && cause.code === "RESEND_TOO_SOON") setStep("code");
      },
    );
  const verify = (value: string) =>
    run(
      async () => {
        setToken(await verifyDeletionCode(value));
        setStep("confirm");
      },
      () => setCode(""),
    );
  const remove = () => {
    setStep("deleting");
    return run(
      async () => {
        await deleteAccount(token, { code: reasonCode, text: reason });
        setStep("done");
      },
      // The token is used up whatever happened, so a retry starts from a new code.
      () => {
        setToken("");
        setWord("");
        setCode("");
        setStep("code");
      },
      true,
    );
  };

  const busy = step === "deleting" || step === "done";
  const stepNumber = step === "review" ? 1 : step === "code" ? 2 : 3;
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
        showCloseButton={!busy}
        data-testid="delete-account-dialog"
      >
        {busy ? null : (
          <p className="text-label font-medium tracking-wide text-muted-foreground uppercase">
            <Trans>Step {stepNumber} of 3</Trans>
          </p>
        )}
        {step === "review" ? (
          <>
            <DialogHeader>
              <DialogTitle>
                <Trans>Delete your Krypton account?</Trans>
              </DialogTitle>
              <DialogDescription>
                <Trans>This can’t be undone. Here is everything that goes with it:</Trans>
              </DialogDescription>
            </DialogHeader>
            <DeletionSummary />
            <LeavingReason
              code={reasonCode}
              onCode={setReasonCode}
              text={reason}
              onText={setReason}
            />
            <ErrorLine error={error} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <Link
                to={{ search: "?settings=data" }}
                onClick={() => onOpenChange(false)}
                className={buttonVariants({ variant: "outline" })}
                data-testid="delete-account-export"
              >
                <Trans>Export my data first</Trans>
              </Link>
              <Button
                variant="destructive"
                disabled={pending}
                onClick={() => void sendCode()}
                data-testid="delete-account-continue"
              >
                {pending ? <Spinner /> : null}
                <Trans>Continue</Trans>
              </Button>
            </div>
          </>
        ) : null}
        {step === "code" ? (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (code.length === 6 && !pending) void verify(code);
            }}
          >
            <DialogHeader>
              <DialogTitle>
                <Trans>Check your email</Trans>
              </DialogTitle>
              <DialogDescription>
                {email ? (
                  <Trans>
                    We sent a 6-digit code to <strong className="text-foreground">{email}</strong>.
                    It expires in 10 minutes.
                  </Trans>
                ) : (
                  <Trans>
                    We sent a 6-digit code to your account email. It expires in 10 minutes.
                  </Trans>
                )}
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-center">
              <InputOTP
                id="delete-account-code"
                aria-label={t`Deletion code`}
                maxLength={6}
                pattern={"^\\d+$"}
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={setCode}
                disabled={pending}
                onComplete={(value: string) => void verify(value)}
              >
                <InputOTPGroup>
                  {[0, 1, 2, 3, 4, 5].map((index) => (
                    <InputOTPSlot
                      key={index}
                      index={index}
                      className="size-11 text-heading3 first:rounded-l-xl last:rounded-r-xl"
                    />
                  ))}
                </InputOTPGroup>
              </InputOTP>
            </div>
            <ErrorLine error={error} />
            <Button
              type="submit"
              variant="destructive"
              className="w-full"
              disabled={pending || code.length !== 6}
            >
              {pending ? <Spinner /> : null}
              <Trans>Verify code</Trans>
            </Button>
            <KryptonResendCode
              disabled={pending}
              onResend={async () => {
                try {
                  await sendDeletionCode();
                  setError(null);
                  return true;
                } catch (cause) {
                  setError(errorText(cause));
                  return false;
                }
              }}
            />
          </form>
        ) : null}
        {step === "confirm" ? (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (word === DELETE_WORD && !pending) void remove();
            }}
          >
            <DialogHeader>
              <DialogTitle>
                <Trans>Last step</Trans>
              </DialogTitle>
              <DialogDescription>
                <Trans>
                  Type <strong className="font-mono text-foreground">DELETE</strong> to permanently
                  delete your account.
                </Trans>
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="delete-account-word">
                <Trans>Type DELETE</Trans>
              </Label>
              <Input
                id="delete-account-word"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="font-mono"
                value={word}
                onChange={(event) => setWord(event.target.value)}
              />
            </div>
            <ErrorLine error={error} />
            <Button
              type="submit"
              className="w-full bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/40"
              disabled={pending || word !== DELETE_WORD}
              data-testid="delete-account-final"
            >
              <Trans>Delete my account forever</Trans>
            </Button>
          </form>
        ) : null}
        {step === "deleting" ? (
          <div role="status" className="flex flex-col items-center gap-3 py-8 text-center">
            <Spinner className="size-6" />
            <DialogTitle id="delete-account-busy" tabIndex={-1} className="outline-none">
              <Trans>Deleting your account…</Trans>
            </DialogTitle>
            <p className="text-body text-muted-foreground">
              <Trans>
                Removing bots, computers and files. This can take up to a minute. Keep this window
                open.
              </Trans>
            </p>
          </div>
        ) : null}
        {step === "done" ? (
          <div role="status" className="flex flex-col items-center gap-3 py-6 text-center">
            <CheckCircle2 className="size-10 text-emerald-600 dark:text-emerald-400" />
            <DialogTitle id="delete-account-done" tabIndex={-1} className="outline-none">
              <Trans>Your account was deleted</Trans>
            </DialogTitle>
            <p className="text-body text-muted-foreground">
              <Trans>
                We emailed you a confirmation. You are signed out. Thank you for trying Krypton.
              </Trans>
            </p>
            <Button className="mt-2" onClick={() => window.location.assign("/sign-in")}>
              <Trans>Done</Trans>
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function useReasonLabels(): Record<DeletionReason, string> {
  const { t } = useLingui();
  return {
    missing_features: t`It's missing features I need`,
    switched_service: t`I switched to another service`,
    unused: t`I don't use it enough`,
    too_complex: t`It's too complicated`,
    low_quality: t`The quality wasn't good enough`,
    other: t`Something else`,
  };
}

/** Optional "why are you leaving": a few quick picks and a short note, kept in the audit log. */
function LeavingReason({
  code,
  onCode,
  text,
  onText,
}: {
  code: DeletionReason | null;
  onCode: (code: DeletionReason | null) => void;
  text: string;
  onText: (text: string) => void;
}) {
  const { t } = useLingui();
  const labels = useReasonLabels();
  return (
    <fieldset className="space-y-2" data-testid="delete-account-reason">
      <legend className="text-body-sm font-medium">
        <Trans>Why are you leaving? (optional)</Trans>
      </legend>
      <div className="flex flex-wrap gap-1.5">
        {DELETION_REASONS.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={code === id}
            onClick={() => onCode(code === id ? null : id)}
            className={`rounded-full border px-3 py-1 text-body-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
              code === id
                ? "border-foreground bg-foreground text-background"
                : "border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground"
            }`}
          >
            {labels[id]}
          </button>
        ))}
      </div>
      <Textarea
        aria-label={t`Anything we could do better?`}
        placeholder={t`Anything we could do better?`}
        maxLength={DELETION_REASON_MAX}
        rows={2}
        value={text}
        onChange={(event) => onText(event.target.value)}
      />
      <p className="text-end text-label text-muted-foreground tabular-nums">
        {text.length}/{DELETION_REASON_MAX}
      </p>
    </fieldset>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="flex items-start gap-2 text-body text-destructive">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      {error}
    </p>
  ) : null;
}

function DeletionSummary() {
  const rows: { icon: ReactNode; text: ReactNode }[] = [
    { icon: <Bot />, text: <Trans>All your bots and their settings</Trans> },
    { icon: <MessagesSquare />, text: <Trans>Every chat and message</Trans> },
    { icon: <FileText />, text: <Trans>Files, uploads and generated documents</Trans> },
    { icon: <Sparkles />, text: <Trans>Memories your bots kept about you</Trans> },
    {
      icon: <Monitor />,
      text: <Trans>Computers wiped and released</Trans>,
    },
    {
      icon: <Plug />,
      text: <Trans>Connected apps, disconnected and access revoked</Trans>,
    },
    {
      icon: <Users />,
      text: (
        <Trans>
          Workspaces you share stay with their other members; your own bots in them are deleted
        </Trans>
      ),
    },
  ];
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-xl border border-border">
        {rows.map((row, index) => (
          <li
            key={index}
            className="flex items-start gap-3 px-3.5 py-2.5 text-body [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
          >
            {row.icon}
            <span>{row.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
