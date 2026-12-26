// Modified for the Krypton fork, October 2026: every row numbered by priority; each connection shows its status; subscriptions show their usage; each row is one hover and click target; its own Settings tab hides the duplicate title; connections keep the member's priority order, with Refresh and when the list last updated. November 2026: every row has an on/off switch; an off row is muted and skipped.

import { useListSearch } from "@krypton/chat-ui/hooks";
import { canonicalPiProviderId, MAX_MODEL_CONNECTION_LABEL } from "@krypton/contracts";
import { daysUntilSignInExpiry, PROVIDER_LOGO_VIEWBOX, providerLogoPath } from "@krypton/core";
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  ListSearchInput,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SectionHeading,
} from "@krypton/ui-web";
import { ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { Query } from "@tanstack/react-query";
import { hashKey, useIsFetching, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, MoreHorizontal, Plus, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ConnectionTitle,
  FOCUS_STYLE,
  PROVIDER_ROW,
  ROW_ACTION,
  ROW_OFF,
  ROW_TARGET,
  RowSwitch,
  RowTile,
  SubscriptionUsageMeters,
  subscriptionLimitReached,
  useSubscriptionUsage,
} from "../../components/krypton-subscription-usage"; // Krypton fork hook
import { SortHandle, useSortableList } from "../../components/sortable-list";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import type { ModelCredential } from "../../lib/models/model-auth";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { useSpaceRpc } from "../../lib/query/space-rpc";
import { errorText } from "../../lib/query/user-error";
import type { ConnectableProvider } from "./role-model-picker";

/** `ids` with the item at `from` moved to `to`. */
export function moveConnection(ids: readonly string[], from: number, to: number): string[] {
  if (from === to || from < 0 || to < 0 || from >= ids.length || to >= ids.length) return [...ids];
  const next = [...ids];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/**
 * Connections that share one order: the same provider, of any kind. Runs start on the first one,
 * whether it is a sign-in or an API key, and fail over only to connections of the same kind.
 */
export function sameProviderGroup(a: ModelCredential, b: ModelCredential) {
  return a.provider === b.provider;
}

/** Whether a connection is switched on; the API leaves the flag out for one that is. */
export function connectionOn(credential: Pick<ModelCredential, "enabled">) {
  return credential.enabled !== false;
}

/** Whether a connection is the first of its provider that is on, so runs start on it. */
export function isPrimaryConnection(credentials: readonly ModelCredential[], index: number) {
  const credential = credentials[index];
  return Boolean(
    credential &&
      credentials.findIndex(
        (entry) => sameProviderGroup(entry, credential) && connectionOn(entry),
      ) === index,
  );
}

/** Moves a connection ahead of the other connections of its provider. */
export function makePrimaryOrder(credentials: readonly ModelCredential[], index: number) {
  const credential = credentials[index];
  const ids = credentials.map((entry) => entry.id);
  if (!credential) return ids;
  const first = credentials.findIndex((entry) => sameProviderGroup(entry, credential));
  return moveConnection(ids, index, first);
}

/** Saves a new connection order at once on screen, and puts the old one back if it fails. */
function useConnectionOrder(credentials: readonly ModelCredential[]) {
  const rpc = useSpaceRpc();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const { t } = useLingui();
  const [error, setError] = useState<string | null>(null);
  const key = queries.models.credentials.queryKey();
  async function reorder(input: { credentialIds: string[] }) {
    const ids = input.credentialIds;
    if (ids.length === 0) return;
    const previous = queryClient.getQueryData<ModelCredential[]>(key);
    const byId = new Map(credentials.map((entry) => [entry.id, entry]));
    queryClient.setQueryData<ModelCredential[]>(
      key,
      ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])),
    );
    setError(null);
    try {
      await rpc.models.reorder(input);
    } catch (err) {
      queryClient.setQueryData(key, previous);
      setError(errorText(err, t`Could not change the order`));
    } finally {
      void queryClient.invalidateQueries({ queryKey: key });
      // A new primary takes over the models that ran on the old one.
      void queryClient.invalidateQueries({ queryKey: queries.models.role.key() });
    }
  }
  /** Pickers list only what can run, so they reload after a switch. */
  const refreshPickers = () => {
    void queryClient.invalidateQueries({ queryKey: queries.models.list.key() });
    void queryClient.invalidateQueries({ queryKey: queries.models.forRole.key() });
  };
  /** Switches a connection on or off at once on screen, and back if it fails. */
  async function setEnabled(credentialId: string, enabled: boolean) {
    const previous = queryClient.getQueryData<ModelCredential[]>(key);
    queryClient.setQueryData<ModelCredential[]>(key, (list) =>
      list?.map((entry) => (entry.id === credentialId ? { ...entry, enabled } : entry)),
    );
    setError(null);
    try {
      await rpc.models.setEnabled({ credentialId, enabled });
    } catch (err) {
      queryClient.setQueryData(key, previous);
      setError(errorText(err, t`Could not change the connection`));
    } finally {
      void queryClient.invalidateQueries({ queryKey: key });
      refreshPickers();
    }
  }
  return { reorder, setEnabled, error };
}

/** Krypton fork: a row's place in the order, 1 first: the order bots try connections in. */
function PriorityNumber({ value }: { value: number }) {
  const { t } = useLingui();
  return (
    <span
      data-testid="provider-priority"
      className="grid h-5 min-w-5 shrink-0 place-items-center rounded-md bg-muted px-1 text-label font-medium tabular-nums text-muted-foreground"
    >
      <span aria-hidden>{value}</span>
      <span className="sr-only">{t`Priority ${value}`}</span>
    </span>
  );
}

/**
 * The connection list and its subscription meters: whether they are loading, when they last
 * updated (their own refresh included), and a way to reload them now.
 */
function useProvidersFreshness() {
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const credentialsKey = hashKey(queries.models.credentials.queryKey());
  const matches = (query: Query) =>
    query.queryHash === credentialsKey ||
    (query.queryKey[0] === "models" && query.queryKey[1] === "subscriptionUsage");
  const fetching = useIsFetching({ predicate: matches }) > 0;
  const updatedAt = useSyncExternalStore(
    (onChange) => queryClient.getQueryCache().subscribe(onChange),
    () =>
      Math.max(
        0,
        ...queryClient
          .getQueryCache()
          .findAll({ predicate: matches })
          .map((query) => query.state.dataUpdatedAt),
      ),
  );
  const refresh = () => queryClient.invalidateQueries({ predicate: matches });
  return { fetching, updatedAt, refresh };
}

const RELATIVE_TIME_TICK_MS = 30_000;

/** Refresh, and "Updated 2m ago" that keeps itself current and follows automatic refreshes. */
function ProvidersFreshness() {
  const { t } = useLingui();
  const { fetching, updatedAt, refresh } = useProvidersFreshness();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), RELATIVE_TIME_TICK_MS);
    return () => clearInterval(timer);
  }, [updatedAt]);
  const when = updatedAt ? formatRelativeTime(new Date(updatedAt).toISOString(), now) : "";
  // Only a manual refresh is announced; the automatic one every minute stays quiet.
  const [manual, setManual] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const refreshNow = async () => {
    setManual(true);
    setAnnouncement(t`Updating…`);
    try {
      await refresh();
    } finally {
      setManual(false);
      setAnnouncement(t`Updated`);
    }
  };
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-body-sm text-muted-foreground" data-testid="model-providers-updated">
        {manual && fetching ? (
          <Trans>Updating…</Trans>
        ) : when ? (
          <Trans>Updated {when}</Trans>
        ) : null}
      </span>
      <span className="sr-only" aria-live="polite" data-testid="model-providers-announcement">
        {announcement}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground"
        aria-label={t`Refresh`}
        disabled={fetching}
        onClick={() => void refreshNow()}
      >
        <RefreshCw
          aria-hidden
          className={fetching ? "animate-spin motion-reduce:animate-none" : undefined}
        />
      </Button>
    </div>
  );
}

/** Every connection the member has, with the way to add another, even for a connected provider. */
export function ProvidersSection({
  credentials,
  providers,
  name: nameOf,
  disabled,
  onAdd,
  onOpen,
  panel,
  titleHidden = false,
  focusId,
}: {
  /** The member's connections in their priority order. */
  credentials: ModelCredential[];
  /** Every provider that can be connected, connected ones included. */
  providers: ConnectableProvider[];
  /** A connection's name, such as "OpenAI" or "OpenAI (Work)". */
  name: (credential: ModelCredential) => string;
  disabled?: boolean;
  onAdd: (provider: ConnectableProvider) => void;
  /** Opens a connection's page. */
  onOpen: (credential: ModelCredential) => void;
  /** The form for a new connection, shown after the list. */
  panel?: ReactNode;
  /** Krypton fork hook: on its own Settings tab the page title already says Providers. */
  titleHidden?: boolean;
  /** A connection to scroll to and highlight, such as the one a bot's model runs on. */
  focusId?: string | null;
}) {
  const { t } = useLingui();
  const { reorder, setEnabled, error } = useConnectionOrder(credentials);
  const ids = credentials.map((entry) => entry.id);
  const order = ids;
  const sharedProvider = (credential: ModelCredential) =>
    credentials.filter((entry) => sameProviderGroup(entry, credential)).length > 1;
  const ordered = order.length > 1;
  const focusRow = useRef<HTMLLIElement>(null);
  const focusShown = credentials.some((entry) => entry.id === focusId);
  useEffect(() => {
    if (focusShown) focusRow.current?.scrollIntoView?.({ block: "center" });
  }, [focusId, focusShown]);
  const save = (next: string[]) => {
    if (next.join() === order.join()) return;
    void reorder({ credentialIds: next });
  };
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= order.length) return;
    save(moveConnection(order, from, to));
  };
  const rowName = (id: string) => {
    const credential = credentials.find((entry) => entry.id === id);
    return credential ? nameOf(credential) : id;
  };
  const sortable = useSortableList({
    ids: order,
    disabled,
    label: rowName,
    onMove: move,
  });
  /** One row's sorting props; the numbers follow the drag live. */
  const dragProps = (id: string) => {
    const props = sortable.itemProps(id);
    return {
      ...props,
      className: `${sortable.draggingId === id ? "bg-background shadow-lg ring-1 ring-border" : ""} ${FOCUS_STYLE}`,
    };
  };
  const leading = (id: string) => (
    <>
      <SortHandle {...sortable.handleProps(id)} hidden={!ordered} />
      <PriorityNumber value={sortable.previewOrder.indexOf(id) + 1} />
    </>
  );
  // The whole row opens the connection; its ::after covers the meters too.
  const rowTarget = (credential: ModelCredential, name: string, primary: boolean) => (
    <button
      type="button"
      data-row-target
      disabled={disabled}
      onClick={() => onOpen(credential)}
      className={`${ROW_TARGET} ${connectionOn(credential) ? "" : ROW_OFF}`}
    >
      <ProviderTile provider={credential.provider} name={name} />
      <ConnectionStatus credential={credential} name={name} primary={primary} />
      <ChevronRight
        className={`size-4 shrink-0 text-muted-foreground transition-transform max-sm:hidden group-hover/row:text-foreground motion-reduce:transition-none rtl:-scale-x-100`}
        aria-hidden
      />
    </button>
  );
  return (
    <section className="mb-8" data-testid="model-providers">
      <div className="mb-2.5 flex min-h-8 items-center justify-between gap-3">
        <SectionHeading className={titleHidden ? "sr-only" : undefined}>
          <Trans>Providers</Trans>
        </SectionHeading>
        <ProvidersFreshness />
      </div>
      <p
        className="mb-2.5 text-body-sm text-muted-foreground"
        data-testid="model-providers-order-help"
      >
        <Trans>
          Bots use the first connection in this list that can run their model, unless you set one
          for a bot. When a connection hits its limit or fails, the bot moves to the next connection
          below it that can run its model. Drag to change the order.
        </Trans>{" "}
        <Trans>Switch a connection off to skip it without removing it.</Trans>
      </p>
      {error ? (
        <p className="mb-2.5 text-body text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {sortable.liveRegion}
      <ul
        ref={(element) => {
          sortable.listRef.current = element;
        }}
        className="divide-y divide-border rounded-xl border border-border [&>li:first-child]:rounded-t-xl [&>li:last-child]:rounded-b-xl"
      >
        {order.map((id, position) => {
          const menu = (name: string, credential?: ModelCredential, primary = false) =>
            ordered ? (
              <ConnectionOrderMenu
                name={name}
                disabled={disabled}
                canMakePrimary={credential ? sharedProvider(credential) : false}
                primary={primary}
                first={position === 0}
                last={position === order.length - 1}
                onMakePrimary={() =>
                  void reorder({
                    credentialIds: makePrimaryOrder(credentials, ids.indexOf(id)),
                  })
                }
                onMove={(step) => move(position, position + step)}
              />
            ) : null;
          const index = ids.indexOf(id);
          const credential = credentials[index];
          if (!credential) return null;
          const name = nameOf(credential);
          const primary = sharedProvider(credential) && isPrimaryConnection(credentials, index);
          return (
            <li
              key={id}
              data-testid={`model-provider-${id}`}
              ref={id === focusId ? focusRow : undefined}
              data-focus={id === focusId ? "true" : undefined}
              {...dragProps(id)}
            >
              <div className={PROVIDER_ROW}>
                <div className="flex items-center gap-2">
                  {leading(id)}
                  {rowTarget(credential, name, primary)}
                  <RowSwitch
                    label={t`Use ${name}`}
                    checked={connectionOn(credential)}
                    disabled={disabled}
                    onCheckedChange={(next) => void setEnabled(id, next)}
                    testId={`provider-switch-${id}`}
                  />
                  {menu(name, credential, primary)}
                </div>
                <div className={connectionOn(credential) ? undefined : ROW_OFF}>
                  <SubscriptionUsageMeters credential={credential} />
                </div>
              </div>
            </li>
          );
        })}
        <li>
          <AddProvider providers={providers} disabled={disabled} onPick={onAdd} />
        </li>
      </ul>
      {panel}
    </section>
  );
}

/** A row's order actions, the keyboard way to do what dragging does. */
function ConnectionOrderMenu({
  name,
  disabled,
  canMakePrimary,
  primary,
  first,
  last,
  onMakePrimary,
  onMove,
}: {
  name: string;
  disabled?: boolean;
  /** Another connection of the provider exists. */
  canMakePrimary: boolean;
  primary: boolean;
  first: boolean;
  last: boolean;
  onMakePrimary: () => void;
  onMove: (step: -1 | 1) => void;
}) {
  const { t } = useLingui();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className={`${ROW_ACTION} shrink-0 text-muted-foreground max-sm:size-11`}
            aria-label={t`${name} options`}
            disabled={disabled}
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[200px]">
        {canMakePrimary ? (
          <DropdownMenuItem disabled={primary} onClick={onMakePrimary}>
            <Trans>Make primary</Trans>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem disabled={first} onClick={() => onMove(-1)}>
          <Trans>Move up</Trans>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={last} onClick={() => onMove(1)}>
          <Trans>Move down</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Krypton fork: the provider's own mark, or the name's first letter when the app has none. */
export function ProviderTile({ provider, name }: { provider: string; name: string }) {
  const path = providerLogoPath(canonicalPiProviderId(provider));
  return (
    <RowTile>
      {path ? (
        <svg
          viewBox={`0 0 ${PROVIDER_LOGO_VIEWBOX} ${PROVIDER_LOGO_VIEWBOX}`}
          className="size-[18px] text-foreground"
          fill="currentColor"
          fillRule="evenodd"
          aria-hidden
          data-testid="provider-logo"
        >
          <path d={path} />
        </svg>
      ) : (
        name.trim().charAt(0)
      )}
    </RowTile>
  );
}

/** Krypton fork: the row's name, status chip and how it connects. */
function ConnectionStatus({
  credential,
  name,
  primary,
}: {
  credential: ModelCredential;
  name: string;
  /** First of a provider connected more than once: runs use it before the others. */
  primary: boolean;
}) {
  const { data } = useSubscriptionUsage(credential);
  // The plan the provider reported; the fresh poll wins over what the list stored.
  const plan = data?.planTier ?? credential.planTier;
  const { t } = useLingui();
  const expiryStatus = (expiresAt: string) => {
    const days = daysUntilSignInExpiry(expiresAt);
    if (days <= 0) return t`Ends today`;
    if (days === 1) return t`Ends tomorrow`;
    return t`Ends in ${ph({ days })} days`;
  };
  if (!connectionOn(credential))
    return (
      <ConnectionTitle
        name={name}
        state="off"
        detail={<Trans>Bots skip it until you turn it on</Trans>}
      />
    );
  const withPrimary = (detail: ReactNode) =>
    primary ? (
      <>
        {detail} · <Trans>Primary</Trans>
      </>
    ) : (
      detail
    );
  if (data?.state === "expired")
    return (
      <ConnectionTitle
        name={name}
        state="signin"
        detail={withPrimary(<Trans>Expired · Reconnect</Trans>)}
      />
    );
  if (credential.reconnectRequired)
    return <ConnectionTitle name={name} state="signin" detail={<Trans>Sign in again</Trans>} />;
  // The API omits authKind only when the connection's secret could not be read.
  if (!credential.authKind)
    return (
      <ConnectionTitle
        name={name}
        state="signin"
        detail={withPrimary(<Trans>Reconnect needed</Trans>)}
      />
    );
  return (
    <ConnectionTitle
      name={name}
      state={subscriptionLimitReached(data) ? "limit" : "connected"}
      detail={withPrimary(
        <>
          {credential.authKind === "oauth" ? (
            <>
              <Trans>Signed in</Trans>
              {plan ? ` · ${plan}` : null}
            </>
          ) : credential.authKind === "api_key" ? (
            <Trans>API key</Trans>
          ) : (
            <Trans>Custom server</Trans>
          )}
          {credential.signInExpiresAt ? (
            <>
              {" · "}
              <span className="text-warning">{expiryStatus(credential.signInExpiresAt)}</span>
            </>
          ) : null}
        </>,
      )}
    />
  );
}

/** Renames a connection: a button that opens its name field, saved on its own. */
export function ConnectionNameField({
  credential,
  disabled,
}: {
  credential: ModelCredential;
  /** Another save on the connection is in flight. */
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [name, setName] = useState<string | null>(null);
  const rename = useSave({
    failed: t`Could not rename connection`,
    save: (label: string, rpc) => rpc.models.rename({ credentialId: credential.id, label }),
    stale: [queries.models.credentials.key()],
    onSaved: () => setName(null),
  });
  const saving = rename.pending;
  if (name === null)
    return (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => setName(credential.label)}
      >
        <Trans>Rename</Trans>
      </Button>
    );
  const trimmed = name.trim();
  return (
    <form
      className="w-80 max-w-full"
      onSubmit={(event) => {
        event.preventDefault();
        if (!trimmed || trimmed === credential.label) return setName(null);
        rename.run(trimmed);
      }}
    >
      <div className="flex gap-2">
        <Input
          aria-label={t`Name`}
          autoFocus
          maxLength={MAX_MODEL_CONNECTION_LABEL}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            setName(null);
          }}
          size="sm"
          className="text-foreground"
        />
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          disabled={saving || disabled || !trimmed}
        >
          {saving ? <Trans>Saving…</Trans> : <Trans>Save</Trans>}
        </Button>
      </div>
    </form>
  );
}

function AddProvider({
  providers,
  disabled,
  onPick,
}: {
  providers: ConnectableProvider[];
  disabled?: boolean;
  onPick: (provider: ConnectableProvider) => void;
}) {
  const { t } = useLingui();
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const {
    query,
    setQuery,
    showSearch,
    visible: matching,
  } = useListSearch(providers, { text: (provider) => provider.name });
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setQuery("");
        setOpen(next);
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        render={
          <button
            type="button"
            className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-start text-body text-muted-foreground outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none"
          >
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-lg border border-dashed border-border"
            >
              <Plus className="size-4" />
            </span>
            <Trans>Add provider</Trans>
          </button>
        }
      />
      <PopoverContent
        align="start"
        sideOffset={6}
        initialFocus={showSearch ? searchRef : undefined}
        className="w-[min(360px,var(--available-width))] gap-0 overflow-hidden p-0 motion-reduce:animate-none"
      >
        <Command
          tabIndex={showSearch ? undefined : 0}
          label={t`Add provider`}
          shouldFilter={false}
          loop
        >
          {showSearch ? (
            <ListSearchInput
              command
              inputRef={searchRef}
              query={query}
              setQuery={setQuery}
              label={t`Add provider`}
              placeholder={t`Search`}
            />
          ) : null}
          <CommandList className="rk-scroll max-h-80">
            <CommandEmpty>
              <Trans>No results</Trans>
            </CommandEmpty>
            <CommandGroup>
              {matching.map((provider) => (
                <CommandItem
                  key={`${provider.id}:${provider.baseUrl ?? ""}`}
                  value={`${provider.id}:${provider.baseUrl ?? ""}`}
                  onSelect={() => {
                    setOpen(false);
                    onPick(provider);
                  }}
                >
                  <span className="min-w-0 truncate">{provider.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
