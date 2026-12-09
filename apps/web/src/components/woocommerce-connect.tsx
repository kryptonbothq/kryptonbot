// Added for the Krypton fork, November 2026: connect a WooCommerce store from Integrations. The
// merchant enters the store address, a WordPress username and an Application Password; the server
// checks the store's own MCP server once, then saves an ordinary workspace MCP server whose
// password stays in its encrypted secret. The password lives only in the masked field until it is
// sent. A workspace can connect several stores. Free for everyone: the store is the merchant's own.
import type { McpServer, WooCommerceConnectError } from "@krypton/contracts";
import { isWooCommerceEndpoint } from "@krypton/contracts";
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
import { wooCommerceListed } from "./woocommerce-search";

const APP_NAME = "WooCommerce";
const SITE = "https://woocommerce.com";

const ERRORS: Record<WooCommerceConnectError, MessageDescriptor> = {
  url: msg`Enter your store's web address, for example https://shop.example.com. It must start with https.`,
  redirect: msg`This address redirects somewhere else. Enter the store's final address, for example with or without www.`,
  auth: msg`The store did not accept this username and Application Password. Check both, or create a new Application Password for a Shop Manager user.`,
  not_found: msg`This store has no WooCommerce MCP server. Install the MCP Adapter plugin and update WooCommerce to 11.3 or later.`,
  blocked: msg`This address points to a private or internal network, so it can't be connected.`,
  unreachable: msg`The store did not answer. Check the address and try again.`,
  rate_limited: msg`Too many tries. Wait a minute and try again.`,
  plan: msg`WooCommerce isn't available on this account. Contact support if you need it.`,
};

/** The server's reason for a refused connect, when it gave one this card knows. */
function failureReason(error: unknown): WooCommerceConnectError | null {
  const reason = (error as { data?: { reason?: unknown } } | null)?.data?.reason;
  return typeof reason === "string" && reason in ERRORS
    ? (reason as WooCommerceConnectError)
    : null;
}

const isWoo = (server: McpServer) => {
  try {
    return Boolean(server.endpoint) && isWooCommerceEndpoint(new URL(server.endpoint ?? ""));
  } catch {
    return false;
  }
};

/** The workspace's connected WooCommerce stores (MCP rows on the store's MCP path). */
function useWooCommerceStores() {
  const queries = useSpaceQueries();
  const options = queries.mcp.servers.list.queryOptions();
  const query = useQuery({ ...options, retry: false });
  const queryClient = useQueryClient();
  return {
    stores: (query.data ?? []).filter(isWoo),
    pending: query.isPending,
    refresh: () => queryClient.invalidateQueries({ queryKey: options.queryKey }),
  };
}

const storeHost = (endpoint: string | null) => {
  try {
    return new URL(endpoint ?? "").hostname;
  } catch {
    return endpoint ?? "";
  }
};

/** The WooCommerce row in Integrations: Connect, or once connected the stores and Manage. */
export function WooCommerceRow({ onOpen }: { onOpen: () => void }) {
  const { t } = useLingui();
  const name = APP_NAME;
  const { stores, pending } = useWooCommerceStores();
  const hosts = stores.map((store) => storeHost(store.endpoint));
  return (
    <div
      data-testid="app-woocommerce"
      className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 ${ROW_HOVER}`}
    >
      <PluginLogo name={APP_NAME} site={SITE} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-lg font-medium text-foreground" dir="ltr">
          {APP_NAME}
        </span>
        <span
          className="block truncate text-body-sm text-muted-foreground"
          dir="auto"
          title={hosts.join(", ")}
        >
          {hosts.length ? (
            hosts.length > 1 ? (
              `${hosts[0]} +${hosts.length - 1}`
            ) : (
              hosts[0]
            )
          ) : (
            <Trans>Connect your own store: orders, products and customers.</Trans>
          )}
        </span>
      </span>
      {hosts.length ? (
        <Badge variant="secondary" className="h-6" data-testid="app-woocommerce-connected">
          <Trans>Connected</Trans>
        </Badge>
      ) : null}
      <Button
        type="button"
        size="sm"
        // Krypton fork: Connect is filled so it reads as the action; Manage stays quiet.
        variant={hosts.length ? "secondary" : "default"}
        disabled={pending}
        aria-label={hosts.length ? t`Manage ${name} stores` : t`Connect ${name}`}
        onClick={onOpen}
      >
        {hosts.length ? <Trans>Manage</Trans> : <Trans>Connect</Trans>}
      </Button>
    </div>
  );
}

/** The row, and under it the connect form once opened. */
export function WooCommerceSection({
  query,
  category,
}: {
  query: string;
  category: string | null;
}) {
  const [open, setOpen] = useState(false);
  if (!wooCommerceListed(query, category)) return null;
  return (
    <section data-testid="woocommerce-section" className="mt-2">
      <WooCommerceRow onOpen={() => setOpen(true)} />
      {open ? (
        <WooCommerceForm onDone={() => setOpen(false)} onCancel={() => setOpen(false)} />
      ) : null}
    </section>
  );
}

const inputClass =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-body-lg text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive md:text-body";

/** The connected stores, each with Remove. */
function StoreList({
  stores,
  onChanged,
}: {
  stores: Array<{ id: string; endpoint: string | null }>;
  onChanged: () => void;
}) {
  const { t } = useLingui();
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className="mb-4">
      <p className="mb-1.5 text-label text-muted-foreground">
        <Trans>Connected stores</Trans>
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border bg-background">
        {stores.map((store) => {
          const host = storeHost(store.endpoint);
          return (
            <li key={store.id} className="flex items-center gap-2 px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate text-body" dir="ltr" title={host}>
                {host}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-muted-foreground"
                disabled={removing !== null}
                aria-label={t`Remove ${host}`}
                onClick={async () => {
                  setRemoving(store.id);
                  setFailed(null);
                  try {
                    await rpc.mcp.servers.remove({ id: store.id });
                    onChanged();
                  } catch {
                    setFailed(host);
                  } finally {
                    setRemoving(null);
                  }
                }}
              >
                {removing === store.id ? <Trans>Removing…</Trans> : <Trans>Remove</Trans>}
              </Button>
            </li>
          );
        })}
      </ul>
      {failed ? (
        <p role="alert" className="mt-1 text-label text-destructive">
          {t`Could not remove ${failed}. Try again.`}
        </p>
      ) : null}
    </div>
  );
}

/** Stores already connected, then address, username and Application Password for another one. */
export function WooCommerceForm({
  onDone,
  onCancel,
}: {
  onDone: () => void;
  onCancel: () => void;
}) {
  const { i18n } = useLingui();
  const name = APP_NAME;
  const id = useId();
  const { stores, refresh } = useWooCommerceStores();
  const storeField = useRef<HTMLInputElement>(null);
  const userField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<"url" | "auth" | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => storeField.current?.focus(), []);
  // A disabled input cannot take focus: after a request the field is picked here and focused once
  // the inputs are enabled again.
  const focusAfter = useRef<typeof storeField | null>(null);
  useEffect(() => {
    if (pending || !focusAfter.current) return;
    focusAfter.current.current?.focus();
    focusAfter.current = null;
  }, [pending]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const storeUrl = storeField.current?.value.trim() ?? "";
    const username = userField.current?.value.trim() ?? "";
    const appPassword = passwordField.current?.value.trim() ?? "";
    if (!storeUrl || !username || !appPassword) {
      setInvalid(storeUrl ? "auth" : "url");
      setError(
        i18n._(msg`Enter the store address, the WordPress username and the Application Password.`),
      );
      (storeUrl ? (username ? passwordField : userField) : storeField).current?.focus();
      return;
    }
    setPending(true);
    setError(null);
    setInvalid(null);
    try {
      await rpc.mcp.woocommerce.connect({ storeUrl, username, appPassword });
      await refresh();
      // The form stays open on the list, so another store can be added right away.
      for (const field of [storeField, userField]) if (field.current) field.current.value = "";
      focusAfter.current = storeField;
    } catch (failure) {
      const reason = failureReason(failure);
      setError(reason ? i18n._(ERRORS[reason]) : errorText(failure));
      setInvalid(reason === "auth" ? "auth" : reason === "url" ? "url" : null);
      focusAfter.current = reason === "auth" ? passwordField : storeField;
    } finally {
      // The password lives only in the field until it is sent; clear it either way.
      if (passwordField.current) passwordField.current.value = "";
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="mb-4 rounded-xl border border-border bg-muted/40 p-4"
      data-testid="woocommerce-form"
      aria-labelledby={`${id}-title`}
      aria-busy={pending || undefined}
      noValidate
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <PluginLogo name={APP_NAME} site={SITE} />
        <p id={`${id}-title`} className="text-body font-medium">
          {stores.length ? <Trans>Your {name} stores</Trans> : <Trans>Connect {name}</Trans>}
        </p>
        <a
          className="ms-auto inline-flex items-center gap-1 text-label font-medium text-primary hover:underline"
          href="https://developer.woocommerce.com/docs/features/mcp/"
          target="_blank"
          rel="noopener noreferrer"
        >
          <Trans>How it works</Trans>
        </a>
      </div>
      {stores.length ? <StoreList stores={stores} onChanged={() => void refresh()} /> : null}
      <ol className="mb-4 list-decimal space-y-1 ps-5 text-label text-muted-foreground">
        <li>
          <Trans>
            In your WordPress admin, add a separate user with the Shop Manager role. Never use an
            administrator: the Application Password carries all of that user's rights.
          </Trans>
        </li>
        <li>
          <Trans>
            Open that user's profile, name a new Application Password “Krypton”, and copy it.
          </Trans>
        </li>
        <li>
          <Trans>Needs WooCommerce 11.3 or later with the MCP Adapter plugin.</Trans>
        </li>
      </ol>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="min-w-0">
          <label htmlFor={`${id}-store`} className="mb-1.5 block text-label text-muted-foreground">
            <Trans>Store address</Trans>
          </label>
          <input
            id={`${id}-store`}
            ref={storeField}
            type="text"
            name="woocommerce-store-url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="https://shop.example.com"
            maxLength={2048}
            dir="ltr"
            disabled={pending}
            aria-invalid={invalid === "url" ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            className={inputClass}
          />
        </div>
        <div className="min-w-0">
          <label htmlFor={`${id}-user`} className="mb-1.5 block text-label text-muted-foreground">
            <Trans>WordPress username</Trans>
          </label>
          <input
            id={`${id}-user`}
            ref={userField}
            type="text"
            name="woocommerce-username"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={256}
            dir="ltr"
            disabled={pending}
            aria-invalid={invalid === "auth" ? true : undefined}
            className={inputClass}
          />
        </div>
        <div className="min-w-0">
          <label
            htmlFor={`${id}-password`}
            className="mb-1.5 block text-label text-muted-foreground"
          >
            <Trans>Application Password</Trans>
          </label>
          {/* Plain masked field: no reveal button, so the password is never shown on screen. */}
          <input
            id={`${id}-password`}
            ref={passwordField}
            type="password"
            name="woocommerce-app-password"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={256}
            dir="ltr"
            disabled={pending}
            aria-invalid={invalid === "auth" ? true : undefined}
            aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
            className={`${inputClass} font-mono`}
          />
        </div>
      </div>
      <p id={`${id}-hint`} className="mt-2 text-label text-muted-foreground">
        <Trans>
          Krypton connects to your store once to check it, then stores the password encrypted for
          this workspace. It is never shown again.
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
          ) : stores.length ? (
            <Trans>Add store</Trans>
          ) : (
            <Trans>Connect</Trans>
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-9"
          onClick={stores.length ? onDone : onCancel}
        >
          {stores.length ? <Trans>Done</Trans> : <Trans>Cancel</Trans>}
        </Button>
      </div>
    </form>
  );
}
