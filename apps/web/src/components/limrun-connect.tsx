// Krypton fork, November 2026 (both editions): connect Limrun's remote MCP server (cloud Android
// emulators and iOS simulators) in Integrations with the customer's own Limrun API key. The server
// checks the key once against Limrun, then saves an ordinary workspace MCP server whose key stays
// in its encrypted Authorization header. The key lives only in the masked field until it is sent.
// One connection per workspace; a new key replaces it.
import type { LimrunConnectError, McpServer } from "@krypton/contracts";
import {
  isLimrunMcpEndpoint,
  LIMRUN_CONSOLE_URL,
  LIMRUN_DOCS_URL,
  LIMRUN_KEY_SHAPE,
} from "@krypton/contracts";
import { Badge, Button } from "@krypton/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { useSpaceQueries } from "../lib/query/query";
import { rpc } from "../lib/query/rpc";
import { errorText } from "../lib/query/user-error";
import { PluginLogo, ROW_HOVER } from "./integrations/plugin-marketplace";

const APP_NAME = "Limrun";
const SITE = "https://limrun.com";
/** For the form's titles, worded as the other catalog forms ("Connect {0}"). */
const app = { name: APP_NAME };
/** Vendor links: a new tab, no referrer, no ranking credit. */
const VENDOR_LINK_ATTRS = { target: "_blank", rel: "nofollow noopener noreferrer" } as const;
const LIMRUN_TERMS = ["limrun", "emulator", "simulator", "android", "ios", "mobile", "device"];

/** Does an Integrations search or category chip list the Limrun row? */
export const limrunListed = (query: string, category: string | null) => {
  const needle = query.trim().toLowerCase();
  return (
    (!category || category === "code") &&
    (!needle || LIMRUN_TERMS.some((term) => term.startsWith(needle) || needle.startsWith(term)))
  );
};

const ERRORS: Record<LimrunConnectError, MessageDescriptor> = {
  key: msg`That doesn't look like a Limrun API key. Create one in the Limrun console under Settings, API Keys, and paste it here.`,
  auth: msg`Limrun did not accept this API key. It may be mistyped or revoked. Create a new one and try again.`,
  unreachable: msg`Limrun did not answer. Try again in a moment.`,
  rate_limited: msg`Too many tries. Wait a minute and try again.`,
  plan: msg`Limrun isn't available on this account. Contact support if you need it.`,
};

/** The server's reason for a refused connect, when it gave one this card knows. */
function failureReason(error: unknown): LimrunConnectError | null {
  const reason = (error as { data?: { reason?: unknown } } | null)?.data?.reason;
  return typeof reason === "string" && reason in ERRORS ? (reason as LimrunConnectError) : null;
}

const isLimrun = (server: McpServer) => {
  try {
    return Boolean(server.endpoint) && isLimrunMcpEndpoint(new URL(server.endpoint ?? ""));
  } catch {
    return false;
  }
};

/** The workspace's connected Limrun rows (MCP rows on Limrun's hosted server). */
function useLimrunRows() {
  const queries = useSpaceQueries();
  const options = queries.mcp.servers.list.queryOptions();
  const query = useQuery({
    ...options,
    retry: false,
    // The first tool check runs after saving: follow it until it has answered.
    refetchInterval: (state) =>
      (state.state.data ?? [])
        .filter(isLimrun)
        .some(
          (row) =>
            row.enabled && (row.health.status === "installing" || row.health.status === "unknown"),
        )
        ? 2000
        : false,
  });
  const queryClient = useQueryClient();
  return {
    rows: (query.data ?? []).filter(isLimrun),
    pending: query.isPending,
    refresh: () => queryClient.invalidateQueries({ queryKey: options.queryKey }),
  };
}

/** The Limrun row in Integrations: Connect, or once connected the badge and Manage. */
export function LimrunRow({ onOpen }: { onOpen: () => void }) {
  const { t } = useLingui();
  const name = APP_NAME;
  const { rows, pending } = useLimrunRows();
  const connected = rows.length > 0;
  return (
    <div
      data-testid="app-limrun"
      className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 ${ROW_HOVER}`}
    >
      <PluginLogo name={APP_NAME} site={SITE} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-lg font-medium text-foreground" dir="ltr">
          {APP_NAME}
        </span>
        <span className="block truncate text-body-sm text-muted-foreground" dir="auto">
          <Trans>
            Cloud Android emulators and iOS simulators for bots, on your own Limrun key.
          </Trans>
        </span>
      </span>
      {connected ? (
        <Badge variant="secondary" className="h-6" data-testid="app-limrun-connected">
          <Trans>Connected</Trans>
        </Badge>
      ) : null}
      <Button
        type="button"
        size="sm"
        // Krypton fork: Connect is filled so it reads as the action; Manage stays quiet.
        variant={connected ? "secondary" : "default"}
        disabled={pending}
        aria-label={connected ? t`Manage ${name}` : t`Connect ${name}`}
        onClick={onOpen}
      >
        {connected ? <Trans>Manage</Trans> : <Trans>Connect</Trans>}
      </Button>
    </div>
  );
}

/** The row, and under it the key form once opened. */
export function LimrunSection({ query, category }: { query: string; category: string | null }) {
  const [open, setOpen] = useState(false);
  if (!limrunListed(query, category)) return null;
  return (
    <section data-testid="limrun-section" className="mt-2">
      <LimrunRow onOpen={() => setOpen(true)} />
      {open ? <LimrunForm onDone={() => setOpen(false)} onCancel={() => setOpen(false)} /> : null}
    </section>
  );
}

const inputClass =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-body-lg text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive md:text-body";

type Row = {
  id: string;
  enabled: boolean;
  health: { status: string; toolCount: number | null };
};

/** What the saved connection says: checking, its tool count, or why it is not working. */
function Status({ row }: { row: Row }) {
  if (!row.enabled) return <Trans>Turned off</Trans>;
  if (row.health.status === "ok")
    return row.health.toolCount === null ? (
      <Trans>Connected</Trans>
    ) : (
      <Trans>Connected, {row.health.toolCount} tools</Trans>
    );
  if (row.health.status === "error") return <Trans>Not working. Paste a new API key below.</Trans>;
  return <Trans>Checking…</Trans>;
}

/** The connection, its status and Disconnect; the form below replaces the key. */
function Connection({ rows, onChanged }: { rows: Row[]; onChanged: () => void }) {
  const { t } = useLingui();
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <div className="mb-4">
      <ul className="divide-y divide-border rounded-lg border border-border bg-background">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center gap-2 px-3 py-1.5">
            <span className="min-w-0 flex-1 truncate text-body" data-testid="limrun-status">
              <Status row={row} />
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-muted-foreground"
              disabled={removing !== null}
              aria-label={t`Disconnect Limrun`}
              onClick={async () => {
                setRemoving(row.id);
                setFailed(false);
                try {
                  await rpc.mcp.servers.remove({ id: row.id });
                  onChanged();
                } catch {
                  setFailed(true);
                } finally {
                  setRemoving(null);
                }
              }}
            >
              {removing === row.id ? <Trans>Removing…</Trans> : <Trans>Disconnect</Trans>}
            </Button>
          </li>
        ))}
      </ul>
      {failed ? (
        <p role="alert" className="mt-1 text-label text-destructive">
          <Trans>Could not disconnect Limrun. Try again.</Trans>
        </p>
      ) : null}
    </div>
  );
}

/** The key form: where to create one, what it costs and who pays, and the check. */
export function LimrunForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { i18n } = useLingui();
  const id = useId();
  const { rows, refresh } = useLimrunRows();
  const keyField = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [pending, setPending] = useState(false);
  const connected = rows.length > 0;
  useEffect(() => keyField.current?.focus(), []);
  // A disabled input cannot take focus: after a request focus returns once it is enabled again.
  const refocus = useRef(false);
  useEffect(() => {
    if (pending || !refocus.current) return;
    keyField.current?.focus();
    refocus.current = false;
  }, [pending]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const apiKey = keyField.current?.value.trim() ?? "";
    if (!LIMRUN_KEY_SHAPE.test(apiKey)) {
      setInvalid(true);
      setError(i18n._(ERRORS.key));
      keyField.current?.focus();
      return;
    }
    setPending(true);
    setError(null);
    setInvalid(false);
    try {
      await rpc.mcp.limrun.connect({ apiKey });
      await refresh();
    } catch (failure) {
      const reason = failureReason(failure);
      setError(reason ? i18n._(ERRORS[reason]) : errorText(failure));
      setInvalid(reason === "key" || reason === "auth");
      refocus.current = true;
    } finally {
      // The key lives only in the field until it is sent; clear it either way.
      if (keyField.current) keyField.current.value = "";
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="mb-4 rounded-xl border border-border bg-muted/40 p-4"
      data-testid="limrun-form"
      aria-labelledby={`${id}-title`}
      aria-busy={pending || undefined}
      noValidate
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <PluginLogo name={APP_NAME} site={SITE} />
        <p id={`${id}-title`} className="text-body font-medium">
          {connected ? (
            <Trans>Your {app.name} connection</Trans>
          ) : (
            <Trans>Connect {app.name}</Trans>
          )}
        </p>
        <span className="ms-auto flex flex-wrap items-center gap-x-4 gap-y-1">
          <a
            className="inline-flex items-center gap-1 text-label font-medium text-primary hover:underline"
            href={LIMRUN_CONSOLE_URL}
            {...VENDOR_LINK_ATTRS}
          >
            <Trans>Open the Limrun console</Trans>
          </a>
          <a
            className="inline-flex items-center gap-1 text-label font-medium text-primary hover:underline"
            href={LIMRUN_DOCS_URL}
            {...VENDOR_LINK_ATTRS}
          >
            <Trans>How it works</Trans>
          </a>
        </span>
      </div>
      {connected ? <Connection rows={rows} onChanged={() => void refresh()} /> : null}
      <ol className="mb-4 list-decimal space-y-1 ps-5 text-label text-muted-foreground">
        <li>
          <Trans>Sign in to the Limrun console and open Settings, then API Keys.</Trans>
        </li>
        <li>
          <Trans>Create a key named “Krypton” and paste it below.</Trans>
        </li>
        <li>
          <Trans>
            Emulators and simulators run in Limrun's cloud and use your Limrun credits. Krypton
            never counts them. Bots ask you before they start or delete one.
          </Trans>
        </li>
      </ol>
      <div className="max-w-md min-w-0">
        <label htmlFor={`${id}-key`} className="mb-1.5 block text-label text-muted-foreground">
          <Trans>Limrun API key</Trans>
        </label>
        {/* Plain masked field: no reveal button, so the key is never shown on screen. */}
        <input
          id={`${id}-key`}
          ref={keyField}
          type="password"
          name="limrun-api-key"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={256}
          dir="ltr"
          disabled={pending}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
          className={`${inputClass} font-mono`}
        />
      </div>
      <p id={`${id}-hint`} className="mt-2 text-label text-muted-foreground">
        <Trans>
          Krypton connects to Limrun once to check the key, then stores it encrypted for this
          workspace. It is never shown again.
        </Trans>
      </p>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 text-label text-destructive">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex gap-2">
        <Button type="submit" size="sm" className="h-9" disabled={pending}>
          {pending ? (
            <Trans>Checking…</Trans>
          ) : connected ? (
            <Trans>Replace key</Trans>
          ) : (
            <Trans>Connect</Trans>
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-9"
          onClick={connected ? onDone : onCancel}
        >
          {connected ? <Trans>Done</Trans> : <Trans>Cancel</Trans>}
        </Button>
      </div>
    </form>
  );
}
