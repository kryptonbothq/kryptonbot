// Krypton fork, October 2026: connect Mailbux mailboxes in
// Integrations with a Mailbux app password (JMAP through infra/mailbux/mailbox.mjs). The server opens a JMAP
// session once to check each password before saving it; a password lives only in the masked
// field until it is sent, and is never shown again. A member can add several mailboxes; they are
// that member's own (only their bots use them).
import type { KryptonMailbuxLoginError } from "@krypton/contracts";
import { KRYPTON_MAILBUX_MAX_ACCOUNTS, KRYPTON_MAILBUX_SIGNUP_URL } from "@krypton/contracts";
import { VENDOR_LINK_ATTRS } from "@krypton/core/krypton-catalog-source";
import { Badge, Button } from "@krypton/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import type { FormEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { selectedSpaceId, withSpaceHeaders } from "../lib/query/rpc";
import { PluginLogo } from "./integrations/plugin-marketplace";

/** The app the row and form are for: its id (test ids) and display name. */
type MailbuxApp = { id: string; name: string };
const MAILBUX_LOGO = "/catalog-icons/vendor/mailbux.png";

const WEBMAIL_URL = "https://my.mailbux.com";
/** The server's JMAP session check can take a while. */
const CONNECT_TIMEOUT_MS = 45_000;

/** GET a Mailbux status route in the selected workspace. */
async function getStatus<T>(path: string): Promise<T> {
  const response = await fetch(`/api/v1/krypton${path}`, {
    credentials: "include",
    headers: withSpaceHeaders({}),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Mailbux status ${response.status}`);
  return (await response.json()) as T;
}

const ERRORS: Record<KryptonMailbuxLoginError, MessageDescriptor> = {
  format: msg`Enter the mailbox address and a Mailbux app password (at least 8 characters, no spaces).`,
  auth: msg`Mailbux did not accept this address and app password. Check both, or create a new app password.`,
  no_mail: msg`This Mailbux login has no mailbox.`,
  limit: msg`You already have the most mailboxes you can connect. Remove one first.`,
  rate_limited: msg`Too many tries. Wait a minute and try again.`,
  plan: msg`Mailbux isn't available on this account. Contact support if you need it.`,
  unavailable: msg`Mailbux is unavailable right now. Try again.`,
};

class MailbuxRequestError extends Error {
  constructor(readonly reason: KryptonMailbuxLoginError) {
    super(reason);
  }
}

/** POST to the Mailbux routes, keeping the server's reason so the UI can explain it. */
async function mailbuxPost(path: string, body: unknown = {}, headers: Record<string, string> = {}) {
  const response = await fetch(`/api/v1/krypton/mailbux${path}`, {
    method: "POST",
    credentials: "include",
    headers: withSpaceHeaders({ "content-type": "application/json", ...headers }),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
  });
  const data = (await response.json().catch(() => null)) as { reason?: string } | null;
  if (!response.ok) {
    const reason = data?.reason && data.reason in ERRORS ? data.reason : "unavailable";
    throw new MailbuxRequestError(reason as KryptonMailbuxLoginError);
  }
  return data;
}

type MailbuxStatus = {
  connected: boolean;
  accounts: string[];
  /** Mailboxes on a row the workspace shared before they became personal: they serve no one. */
  legacy?: string[];
  state: "ok" | "not_working" | "off" | "refused" | null;
  max?: number;
};

/** The member's own Mailbux mailboxes: addresses only, never a password. */
export function useKryptonMailbux() {
  return useQuery({
    queryKey: ["krypton", "mailbux", selectedSpaceId()] as const,
    queryFn: () => getStatus<MailbuxStatus>("/mailbux"),
    staleTime: 30_000,
    retry: false,
  });
}

function useRefreshMailbux() {
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: ["krypton", "mailbux"] })]);
}

/** The Mailbux card's button: Connect, or once connected the mailboxes and Manage. */
export function KryptonMailbuxAction({
  app,
  onConnect,
}: {
  app: MailbuxApp;
  onConnect: () => void;
}) {
  const { t } = useLingui();
  const status = useKryptonMailbux();
  const buttonClass = "h-7 w-full";
  const accounts = status.data?.accounts ?? [];

  if (status.data?.connected && accounts.length > 0) {
    const state = status.data.state ?? "ok";
    const first = accounts[0] ?? "";
    const more = accounts.length - 1;
    return (
      <div className="flex w-full min-w-0 flex-col items-center gap-1">
        {state === "ok" ? (
          <Badge variant="secondary" className="h-6" data-testid={`app-${app.id}-connected`}>
            <Trans>Connected</Trans>
          </Badge>
        ) : (
          <Badge variant="outline" className="h-6 text-warning" data-testid="krypton-mailbux-state">
            {state === "off" ? (
              <Trans>Off</Trans>
            ) : state === "refused" ? (
              <Trans>Not available</Trans>
            ) : (
              <Trans>Not working</Trans>
            )}
          </Badge>
        )}
        <span
          className="w-full truncate text-label text-muted-foreground"
          dir="ltr"
          title={accounts.join(", ")}
          data-testid="krypton-mailbux-accounts"
        >
          {more > 0 ? `${first} +${more}` : first}
        </span>
        <Button
          size="sm"
          variant="outline"
          className={buttonClass}
          aria-label={t`Manage ${app.name} mailboxes`}
          onClick={onConnect}
        >
          {state === "not_working" ? <Trans>Reconnect</Trans> : <Trans>Manage</Trans>}
        </Button>
      </div>
    );
  }
  const connectButton = (
    <Button
      size="sm"
      className={buttonClass}
      disabled={status.isPending}
      aria-label={t`Connect ${app.name}`}
      onClick={onConnect}
    >
      <Trans>Connect</Trans>
    </Button>
  );
  if (!status.data?.legacy?.length) return connectButton;
  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-1">
      <Badge variant="outline" className="h-6 text-warning" data-testid="krypton-mailbux-legacy">
        <Trans>Re-add needed</Trans>
      </Badge>
      {connectButton}
    </div>
  );
}

const inputClass =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-body-lg text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive md:text-body";
const linkClass = "font-medium text-foreground underline underline-offset-2 hover:text-primary";

/** The connected mailboxes (or the pooled ones from before), each with Remove. */
function MailboxList({
  accounts,
  onChanged,
  legacy = false,
}: {
  accounts: string[];
  onChanged: () => void;
  legacy?: boolean;
}) {
  const { t } = useLingui();
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className="mb-4" data-testid={legacy ? "krypton-mailbux-legacy-list" : undefined}>
      <p className="mb-1.5 text-label text-muted-foreground">
        {legacy ? (
          <Trans>Added before mailboxes were personal</Trans>
        ) : (
          <Trans>Connected mailboxes</Trans>
        )}
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border bg-background">
        {accounts.map((address) => (
          <li key={address} className="flex items-center gap-2 px-3 py-1.5">
            <span className="min-w-0 flex-1 truncate text-body" dir="ltr" title={address}>
              {address}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-muted-foreground"
              disabled={removing !== null}
              aria-label={t`Remove ${address}`}
              onClick={async () => {
                setRemoving(address);
                setFailed(null);
                try {
                  await mailbuxPost("/disconnect", { address });
                  onChanged();
                } catch {
                  setFailed(address);
                } finally {
                  setRemoving(null);
                }
              }}
            >
              {removing === address ? <Trans>Removing…</Trans> : <Trans>Remove</Trans>}
            </Button>
          </li>
        ))}
      </ul>
      {legacy ? (
        <p className="mt-1 text-label text-muted-foreground">
          <Trans>
            These no longer work for anyone. Re-add yours with its app password to use it again, or
            remove it.
          </Trans>
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="mt-1 text-label text-destructive">
          {t`Could not remove ${failed}. Try again.`}
        </p>
      ) : null}
    </div>
  );
}

/** Mailboxes already connected, then address + app password for another one. */
export function KryptonMailbuxForm({
  app,
  onDone,
  onCancel,
}: {
  app: MailbuxApp;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { i18n } = useLingui();
  const id = useId();
  const status = useKryptonMailbux();
  const addressField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const refresh = useRefreshMailbux();
  const [error, setError] = useState<KryptonMailbuxLoginError | null>(null);
  const [pending, setPending] = useState(false);
  const accounts = status.data?.accounts ?? [];
  const legacy = status.data?.legacy ?? [];
  const max = status.data?.max ?? KRYPTON_MAILBUX_MAX_ACCOUNTS;
  const full = accounts.length >= max;
  useEffect(() => addressField.current?.focus(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = addressField.current?.value.trim() ?? "";
    const appPassword = passwordField.current?.value.trim() ?? "";
    if (!address.includes("@") || appPassword.length < 8 || /\s/.test(appPassword)) {
      setError("format");
      (address.includes("@") ? passwordField : addressField).current?.focus();
      return;
    }
    setPending(true);
    setError(null);
    try {
      await mailbuxPost("/connect", { address, appPassword });
      await refresh();
      // The form stays open on the list, so another mailbox can be added right away.
      if (addressField.current) addressField.current.value = "";
      addressField.current?.focus();
    } catch (failure) {
      setError(failure instanceof MailbuxRequestError ? failure.reason : "unavailable");
      passwordField.current?.focus();
    } finally {
      // The password lives only in the field until it is sent; clear it either way.
      if (passwordField.current) passwordField.current.value = "";
      setPending(false);
    }
  }

  const passwordInvalid = error === "format" || error === "auth";
  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="mb-4 rounded-xl border border-border bg-muted/40 p-4"
      data-testid="krypton-mailbux-form"
      aria-labelledby={`${id}-title`}
      aria-busy={pending || undefined}
      noValidate
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <PluginLogo name={app.name} logo={MAILBUX_LOGO} />
        <p id={`${id}-title`} className="text-body font-medium">
          {accounts.length ? (
            <Trans>Your {app.name} mailboxes</Trans>
          ) : (
            <Trans>Connect {app.name}</Trans>
          )}
        </p>
        <a
          className="ms-auto inline-flex items-center gap-1 text-label font-medium text-primary hover:underline"
          href={KRYPTON_MAILBUX_SIGNUP_URL}
          {...VENDOR_LINK_ATTRS}
          data-testid="mailbux-signup"
        >
          <Trans>Get a free Mailbux account</Trans>
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </div>
      {accounts.length ? (
        <MailboxList accounts={accounts} onChanged={() => void refresh()} />
      ) : null}
      {legacy.length ? (
        <MailboxList accounts={legacy} onChanged={() => void refresh()} legacy />
      ) : null}
      {full ? (
        <p className="mb-3 text-label text-muted-foreground" role="note">
          <Trans>
            You have {max} mailboxes, the most you can connect. Remove one to add another.
          </Trans>
        </p>
      ) : (
        <>
          <ol className="mb-4 list-decimal space-y-1 ps-5 text-label text-muted-foreground">
            <li>
              <Trans>
                Sign in at{" "}
                <a className={linkClass} href={WEBMAIL_URL} {...VENDOR_LINK_ATTRS}>
                  my.mailbux.com
                </a>{" "}
                and create an app password named “Krypton”.
              </Trans>
            </li>
            <li>
              <Trans>Enter the mailbox address and paste the app password here.</Trans>
            </li>
            <li>
              <Trans>Add more mailboxes the same way; only your own bots can use them.</Trans>
            </li>
          </ol>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor={`${id}-address`}
                className="mb-1.5 block text-label text-muted-foreground"
              >
                <Trans>Mailbox address</Trans>
              </label>
              <input
                id={`${id}-address`}
                ref={addressField}
                type="email"
                name="krypton-mailbux-address"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={254}
                dir="ltr"
                disabled={pending}
                aria-invalid={error === "format" || error === "auth" ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                className={inputClass}
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={`${id}-password`}
                className="mb-1.5 block text-label text-muted-foreground"
              >
                <Trans>App password</Trans>
              </label>
              {/* Plain masked field: no reveal button, so the password is never shown on screen. */}
              <input
                id={`${id}-password`}
                ref={passwordField}
                type="password"
                name="krypton-mailbux-app-password"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={256}
                dir="ltr"
                disabled={pending}
                aria-invalid={passwordInvalid ? true : undefined}
                aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
                className={`${inputClass} font-mono`}
              />
            </div>
          </div>
          <p id={`${id}-hint`} className="mt-2 text-label text-muted-foreground">
            <Trans>
              Krypton signs in once to check it, then stores it encrypted for you alone: only your
              own bots can use it. It is never shown again.
            </Trans>
          </p>
        </>
      )}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 text-label text-destructive">
          {i18n._(ERRORS[error])}
        </p>
      ) : null}
      <div className="mt-3 flex gap-2">
        {full ? null : (
          <Button type="submit" size="sm" className="h-9" disabled={pending}>
            {pending ? (
              <Trans>Checking…</Trans>
            ) : accounts.length ? (
              <Trans>Add mailbox</Trans>
            ) : (
              <Trans>Connect</Trans>
            )}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-9"
          onClick={accounts.length ? onDone : onCancel}
        >
          {accounts.length ? <Trans>Done</Trans> : <Trans>Cancel</Trans>}
        </Button>
      </div>
    </form>
  );
}
