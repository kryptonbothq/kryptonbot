// Krypton fork, November 2026: connect the Mailbux Management API in Integrations.
// The member pastes a Mailbux management token once; the server checks it with one call to Mailbux,
// stores it encrypted for that member alone and never returns it: this screen only ever learns
// "connected" and since when. The token lives in the masked field until it is sent.
import type { KryptonMailbuxManagementError } from "@krypton/contracts";
import { KRYPTON_MAILBUX_MANAGEMENT_DOCS_URL } from "@krypton/contracts";
import { VENDOR_LINK_ATTRS } from "@krypton/core/krypton-catalog-source";
import { Badge, Button } from "@krypton/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import type { FormEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { selectedSpaceId, withSpaceHeaders } from "../lib/query/rpc";
import { PluginLogo } from "./integrations/plugin-marketplace";

/** The app the row and form are for: its id (test ids) and display name. */
type MailbuxApp = { id: string; name: string };
const MAILBUX_LOGO = "/catalog-icons/vendor/mailbux.png";

/** The server's token check can take a while. */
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

const ERRORS: Record<KryptonMailbuxManagementError, MessageDescriptor> = {
  format: msg`Paste the management token from your Mailbux dashboard (16 or more characters, no spaces).`,
  auth: msg`Mailbux did not accept this token. Check it, or create a new one.`,
  mailbux_plan: msg`Your Mailbux plan has no API access. The management API needs a paid or lifetime-deal Mailbux plan.`,
  rate_limited: msg`Too many tries. Wait a minute and try again.`,
  plan: msg`The Mailbux Management API isn't available on this account. Contact support if you need it.`,
  unavailable: msg`Mailbux is unavailable right now. Try again.`,
};

class RequestError extends Error {
  constructor(readonly reason: KryptonMailbuxManagementError) {
    super(reason);
  }
}

async function post(path: string, body: unknown = {}) {
  const response = await fetch(`/api/v1/krypton/mailbux-management${path}`, {
    method: "POST",
    credentials: "include",
    headers: withSpaceHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
  });
  const data = (await response.json().catch(() => null)) as { reason?: string } | null;
  if (!response.ok) {
    const reason = data?.reason && data.reason in ERRORS ? data.reason : "unavailable";
    throw new RequestError(reason as KryptonMailbuxManagementError);
  }
  return data;
}

type Status = {
  connected: boolean;
  state: "ok" | "not_working" | "off" | "refused" | null;
  connectedAt: string | null;
};

/** Whether the member has a token connected. Never the token. */
export function useKryptonMailbuxManagement() {
  return useQuery({
    queryKey: ["krypton", "mailbux-management", selectedSpaceId()] as const,
    queryFn: () => getStatus<Status>("/mailbux-management"),
    staleTime: 30_000,
    retry: false,
  });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([queryClient.invalidateQueries({ queryKey: ["krypton", "mailbux-management"] })]);
}

/** The card's button: Connect, or once connected the state and Manage. */
export function MailboxManagementAction({
  app,
  onConnect,
}: {
  app: MailbuxApp;
  onConnect: () => void;
}) {
  const { t } = useLingui();
  const status = useKryptonMailbuxManagement();
  if (status.data?.connected) {
    const state = status.data.state ?? "ok";
    return (
      <div className="flex w-full min-w-0 flex-col items-center gap-1">
        {state === "ok" ? (
          <Badge variant="secondary" className="h-6" data-testid={`app-${app.id}-connected`}>
            <Trans>Connected</Trans>
          </Badge>
        ) : (
          <Badge
            variant="outline"
            className="h-6 text-warning"
            data-testid="mailbux-management-state"
          >
            {state === "off" ? (
              <Trans>Off</Trans>
            ) : state === "refused" ? (
              <Trans>Not available</Trans>
            ) : (
              <Trans>Not working</Trans>
            )}
          </Badge>
        )}
        <Button
          size="sm"
          variant="outline"
          className="h-7 w-full"
          aria-label={t`Manage ${app.name}`}
          onClick={onConnect}
        >
          {state === "not_working" ? <Trans>Reconnect</Trans> : <Trans>Manage</Trans>}
        </Button>
      </div>
    );
  }
  return (
    <Button
      size="sm"
      className="h-7 w-full"
      disabled={status.isPending}
      aria-label={t`Connect ${app.name}`}
      onClick={onConnect}
    >
      <Trans>Connect</Trans>
    </Button>
  );
}

const inputClass =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-body-lg text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive md:text-body";

/** Paste the token (connect or replace); once connected, disconnect. */
export function MailboxManagementForm({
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
  const status = useKryptonMailbuxManagement();
  const tokenField = useRef<HTMLInputElement>(null);
  const refresh = useRefresh();
  const [error, setError] = useState<KryptonMailbuxManagementError | null>(null);
  const [pending, setPending] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeFailed, setRemoveFailed] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const connected = status.data?.connected === true;
  useEffect(() => tokenField.current?.focus(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = tokenField.current?.value.trim() ?? "";
    if (token.length < 16 || /\s/.test(token)) {
      setError("format");
      tokenField.current?.focus();
      return;
    }
    setPending(true);
    setError(null);
    try {
      await post("/connect", { token });
      await refresh();
      onDone();
    } catch (failure) {
      setError(failure instanceof RequestError ? failure.reason : "unavailable");
      tokenField.current?.focus();
    } finally {
      // The token lives only in the field until it is sent; clear it either way.
      if (tokenField.current) tokenField.current.value = "";
      setPending(false);
    }
  }

  async function disconnect() {
    setRemoving(true);
    setRemoveFailed(false);
    try {
      await post("/disconnect");
      await refresh();
      onDone();
    } catch {
      setRemoveFailed(true);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="mb-4 rounded-xl border border-border bg-muted/40 p-4"
      data-testid="mailbux-management-form"
      aria-labelledby={`${id}-title`}
      aria-busy={pending || undefined}
      noValidate
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <PluginLogo name={app.name} logo={MAILBUX_LOGO} />
        <p id={`${id}-title`} className="text-body font-medium">
          {connected ? <Trans>Your {app.name} token</Trans> : <Trans>Connect {app.name}</Trans>}
        </p>
        <a
          className="ms-auto inline-flex items-center gap-1 text-label font-medium text-primary hover:underline"
          href={KRYPTON_MAILBUX_MANAGEMENT_DOCS_URL}
          {...VENDOR_LINK_ATTRS}
          data-testid="mailbux-management-docs"
        >
          <Trans>How to create a token</Trans>
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </div>
      {connected ? (
        <p
          className="mb-3 flex items-center gap-1.5 text-body text-foreground"
          data-testid="mailbux-management-connected"
        >
          <ShieldCheck size={15} aria-hidden="true" className="text-success" />
          <Trans>A token is connected. It is stored encrypted and cannot be shown again.</Trans>
        </p>
      ) : (
        <ol className="mb-4 list-decimal space-y-1 ps-5 text-label text-muted-foreground">
          <li>
            <Trans>
              In your Mailbux dashboard open your service, Manage, API, and create a key with the
              scope mail:native, plus forwarders:read and forwarders:write if your bots should
              manage forwarding.
            </Trans>
          </li>
          <li>
            <Trans>Mailbux shows the key only once. Copy it, then paste it here.</Trans>
          </li>
          <li>
            <Trans>
              Your bots can then create, list, change and delete mailboxes, domains, aliases and
              forwarding. Deletes, forwarding and anything that hands over a mailbox always ask you
              first.
            </Trans>
          </li>
        </ol>
      )}
      <div className="min-w-0">
        <label htmlFor={`${id}-token`} className="mb-1.5 block text-label text-muted-foreground">
          {connected ? <Trans>Replace with a new token</Trans> : <Trans>Management token</Trans>}
        </label>
        {/* Plain masked field: no reveal button, so the token is never shown on screen. */}
        <input
          id={`${id}-token`}
          ref={tokenField}
          type="password"
          name="krypton-mailbux-management-token"
          autoComplete="new-password"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={512}
          dir="ltr"
          disabled={pending}
          aria-invalid={error === "format" || error === "auth" ? true : undefined}
          aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
          className={`${inputClass} font-mono`}
        />
      </div>
      <p id={`${id}-hint`} className="mt-2 text-label text-muted-foreground">
        {connected || error === "mailbux_plan" ? (
          <Trans>Stored encrypted, never shown again.</Trans>
        ) : (
          <Trans>
            Stored encrypted, never shown again. Needs a paid or lifetime-deal Mailbux plan:
            Mailbux's Free plan has no API keys.
          </Trans>
        )}
      </p>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 text-label text-destructive">
          {i18n._(ERRORS[error])}
        </p>
      ) : null}
      {confirmRemove && !removing ? (
        <p
          role="status"
          className="mt-2 text-label text-muted-foreground"
          data-testid="mailbux-management-confirm"
        >
          <Trans>
            This removes the token. You cannot get it back from here, so you would paste a key again
            to reconnect. Mailboxes your bots already use stay connected.
          </Trans>
        </p>
      ) : null}
      {removeFailed ? (
        <p role="alert" className="mt-2 text-label text-destructive">
          <Trans>Could not disconnect. Try again.</Trans>
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="submit" size="sm" className="h-9" disabled={pending || removing}>
          {pending ? (
            <Trans>Checking…</Trans>
          ) : connected ? (
            <Trans>Replace token</Trans>
          ) : (
            <Trans>Connect</Trans>
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-9"
          disabled={pending || removing}
          onClick={connected ? onDone : onCancel}
        >
          {connected ? <Trans>Done</Trans> : <Trans>Cancel</Trans>}
        </Button>
        {connected ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ms-auto h-9 text-destructive"
            disabled={pending || removing}
            onClick={() => (confirmRemove ? void disconnect() : setConfirmRemove(true))}
          >
            {removing ? (
              <Trans>Disconnecting…</Trans>
            ) : confirmRemove ? (
              <Trans>Yes, disconnect</Trans>
            ) : (
              <Trans>Disconnect</Trans>
            )}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
