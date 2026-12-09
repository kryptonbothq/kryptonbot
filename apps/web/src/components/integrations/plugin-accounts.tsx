// Krypton fork, 2026-11-03: more than one account of an installed app (a second Stripe, a second
// Notion). Each account is its own sign-in or key with its own bots; removing one leaves the rest.
import type { McpServer } from "@krypton/contracts";
import { Button, Input } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { Check, Pencil, Plus } from "lucide-react";
import type { FormEvent } from "react";
import { useId, useState } from "react";
import { useMcpServerBots } from "../../lib/mcp-server-bots";
import { BotMultiSelect } from "../BotMultiSelect";

/** What an account is called in the list: its own name, else the part after "app: ". */
export function accountName(server: McpServer, appName: string): string {
  if (server.accountLabel) return server.accountLabel;
  const prefix = `${appName}: `;
  return server.name.startsWith(prefix) ? server.name.slice(prefix.length) : server.name;
}

/** Remote connectors can take another account; stdio and the app's own managed rows cannot. */
export function canAddAccount(server: McpServer | undefined): boolean {
  return Boolean(
    server &&
      !server.managed &&
      server.endpoint &&
      (server.transport === "streamable_http" || server.transport === "sse"),
  );
}

/** The next free "Account N" name, so the form starts filled in. */
export function nextAccountLabel(names: string[]): string {
  const taken = new Set(names.map((name) => name.toLowerCase()));
  for (let n = names.length + 1; n < names.length + 20; n++)
    if (!taken.has(`account ${n}`)) return `Account ${n}`;
  return `Account ${names.length + 1}`;
}

export function AddAccountForm({
  initialLabel,
  keyNames,
  busy,
  onSubmit,
  onCancel,
}: {
  initialLabel: string;
  /** Header names the connector takes a key in; empty when the account signs in instead. */
  keyNames: string[];
  busy: boolean;
  onSubmit: (label: string, headers: Record<string, string> | undefined) => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const [label, setLabel] = useState(initialLabel);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const ready = label.trim().length > 0 && keyNames.every((name) => keys[name]?.trim());
  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready && !busy) onSubmit(label.trim(), keyNames.length ? keys : undefined);
  }
  return (
    <form
      data-testid="add-account-form"
      onSubmit={submit}
      className="space-y-3 rounded-xl border border-border/70 px-4 py-3"
    >
      <div className="space-y-1">
        <label htmlFor={`${id}-label`} className="text-body font-medium text-foreground">
          <Trans>Name this account</Trans>
        </label>
        <Input
          id={`${id}-label`}
          value={label}
          maxLength={60}
          autoFocus
          onChange={(event) => setLabel(event.target.value)}
          placeholder={t`For example: Shop EU`}
        />
      </div>
      {keyNames.map((name) => (
        <div key={name} className="space-y-1">
          <label htmlFor={`${id}-${name}`} className="text-body font-medium text-foreground">
            {name}
          </label>
          <Input
            id={`${id}-${name}`}
            type="password"
            autoComplete="off"
            value={keys[name] ?? ""}
            onChange={(event) => setKeys({ ...keys, [name]: event.target.value })}
          />
        </div>
      ))}
      <p className="text-body-sm text-muted-foreground">
        {keyNames.length ? (
          <Trans>This account uses its own key. Your other accounts keep working.</Trans>
        ) : (
          <Trans>Next you sign in with the account to add. Your other accounts keep working.</Trans>
        )}
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type="submit" disabled={!ready || busy}>
          {busy ? (
            <Trans>Adding…</Trans>
          ) : keyNames.length ? (
            <Trans>Add account</Trans>
          ) : (
            <Trans>Continue</Trans>
          )}
        </Button>
      </div>
    </form>
  );
}

/** The bots that use one account, and renaming or removing it. Shown when an app has several. */
export function AccountControls({
  server,
  appName,
  busy,
  onRename,
  onRemove,
  onNarrow,
}: {
  server: McpServer;
  appName: string;
  busy: boolean;
  /** Resolves false when the rename failed, so the typed name stays. */
  onRename: (label: string) => Promise<boolean>;
  onRemove: () => Promise<unknown>;
  /** A server every bot uses is narrowed to the chosen bots, starting from all of them. */
  onNarrow: (botIds: string[]) => Promise<unknown>;
}) {
  const { t } = useLingui();
  const bots = useMcpServerBots(server.id);
  const name = accountName(server, appName);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(name);
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="space-y-2 border-t border-border/60 bg-muted/20 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body-sm text-muted-foreground">
          <Trans>Used by</Trans>
        </span>
        <div className="min-w-0 flex-1 sm:max-w-xs">
          {bots.loading ? (
            <span className="text-body-sm text-muted-foreground">
              <Trans>Loading bots…</Trans>
            </span>
          ) : bots.error ? (
            <span className="text-body-sm text-destructive">
              <Trans>Could not load your bots.</Trans>{" "}
              <Button size="sm" variant="link" className="h-auto p-0" onClick={bots.retry}>
                <Trans>Try again</Trans>
              </Button>
            </span>
          ) : bots.bots.length === 0 ? (
            <span className="text-body-sm text-muted-foreground">
              <Trans>No bots yet.</Trans>
            </span>
          ) : server.allBots ? (
            <span className="flex flex-wrap items-center gap-2 text-body-sm">
              <Trans>All your bots</Trans>
              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground"
                disabled={busy}
                onClick={() => void onNarrow(bots.bots.map((bot) => bot.id))}
              >
                <Trans>Choose bots</Trans>
              </Button>
            </span>
          ) : (
            <BotMultiSelect
              bots={bots.bots}
              value={bots.assigned}
              onChange={(next) => void bots.setBots(next)}
              disabled={!bots.ready || busy}
              label={t`Bots that use ${name}`}
            />
          )}
        </div>
      </div>
      {bots.failed ? (
        <p role="alert" className="text-label text-destructive">
          <Trans>Could not change which bots can use it. Try again.</Trans>
        </p>
      ) : null}
      {renaming ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!draft.trim()) return;
            void onRename(draft.trim()).then((ok) => ok && setRenaming(false));
          }}
        >
          <Input
            value={draft}
            maxLength={60}
            autoFocus
            aria-label={t`Name this account`}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={busy || !draft.trim()}>
            <Check size={14} aria-hidden="true" />
            <Trans>Save</Trans>
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(false)}>
            <Trans>Cancel</Trans>
          </Button>
        </form>
      ) : confirm ? (
        <div className="flex flex-wrap items-center gap-2 text-body-sm">
          <span className="text-muted-foreground">
            <Trans>Remove {name}? Your other accounts stay.</Trans>
          </span>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(false)}>
            <Trans>Cancel</Trans>
          </Button>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void onRemove()}>
            <Trans>Remove account</Trans>
          </Button>
        </div>
      ) : (
        <div className="flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            disabled={busy}
            onClick={() => {
              setDraft(name);
              setRenaming(true);
            }}
          >
            <Pencil size={14} aria-hidden="true" />
            <Trans>Rename</Trans>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            disabled={busy}
            onClick={() => setConfirm(true)}
          >
            <Trans>Remove account</Trans>
          </Button>
        </div>
      )}
    </div>
  );
}

export function AddAccountButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <Button size="sm" variant="secondary" disabled={busy} onClick={onClick}>
      <Plus size={14} aria-hidden="true" />
      <Trans>Add account</Trans>
    </Button>
  );
}
