// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// November 2026 (owner): the new-space dialog says which step and space it is on, what checking an
// item does and that Cancel removes the space, marks each item's kind, and spins while it works.

import type { AccountItem, Bot, BotSection } from "@krypton/contracts";
import { botRemovalWarning } from "@krypton/i18n/bot-removal";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  RadioGroup,
  RadioGroupItem,
  Spinner,
} from "@krypton/ui-web";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert, FolderPlus } from "lucide-react";
import { useId, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";

/** The new-space dialog sits near the top from 640px, so a new error line never makes it jump. */
const ANCHORED = "sm:top-[15vh] sm:translate-y-0";
/** Phones: the dialog's buttons at the 44px touch size. */
const TOUCH = "max-sm:h-11";

function closeUnlessBusy(busy: boolean, onCancel: () => void) {
  return (open: boolean) => {
    if (!open && !busy) onCancel();
  };
}

export function NewSpaceDialog({
  onCancel,
  onCreate,
  loadItems,
  chooseItems,
  onDone,
  onRemove,
}: {
  onCancel: () => void;
  onCreate: (name: string, client: RpcClient) => Promise<string>;
  /** Deletes the space this dialog just created, when the user cancels after creating it. */
  onRemove: (spaceId: string, client: RpcClient) => Promise<void>;
  /** The user's own skills, servers, plugins and tool sources, across their spaces. */
  loadItems: () => Promise<AccountItem[]>;
  chooseItems: (spaceId: string, items: AccountItem[], client: RpcClient) => Promise<void>;
  onDone: (spaceId: string) => void;
}) {
  const { t } = useLingui();
  const nameId = useId();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<{ id: string; items: AccountItem[] } | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const key = (item: AccountItem) => `${item.kind}:${item.id}`;
  const kindLabel: Record<AccountItem["kind"], string> = {
    skill: t`Skill`,
    mcpServer: t`MCP server`,
    install: t`Plugin`,
  };
  const title = (
    <DialogTitle className="flex items-center gap-2.5">
      <FolderPlus
        size={17}
        strokeWidth={1.8}
        className="text-muted-foreground"
        aria-hidden="true"
      />
      {created ? <Trans>What can this space use?</Trans> : <Trans>New space</Trans>}
    </DialogTitle>
  );

  // Both steps end by leaving the name step, so a success keeps it held.
  const creation = useSave({
    save: async (trimmed: string, client) => {
      const spaceId = await onCreate(trimmed, client);
      return { spaceId, items: await loadItems().catch(() => []) };
    },
    onSaved: ({ spaceId, items }) => {
      // Without items of their own there is nothing to choose, so the space is ready.
      if (!items.length) return onDone(spaceId);
      setChosen(new Set(items.filter((item) => item.availability.allSpaces).map(key)));
      setCreated({ id: spaceId, items });
    },
    closesScreen: true,
  });
  const choice = useSave({
    save: ({ id, items }: { id: string; items: AccountItem[] }, client) =>
      chooseItems(id, items, client),
    onSaved: (_, { id }) => onDone(id),
    closesScreen: true,
  });
  // The space already exists here, so Cancel (and Esc or a click outside) deletes it again.
  // If that fails the space still exists, and the next Cancel tries again.
  const removal = useSave({
    save: (spaceId: string, client) => onRemove(spaceId, client),
    onSaved: () => onCancel(),
    closesScreen: true,
  });
  const removing = removal.pending;
  const removeFailed = removal.error !== null;
  const saving = created ? choice.pending || removing : creation.pending;
  const error = created
    ? choice.error && errorText(choice.error, t`Could not save`)
    : creation.error && errorText(creation.error, t`Could not create space`);

  const create = () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    creation.run(trimmed);
  };

  const finish = () => {
    if (!created || saving) return;
    choice.run({ id: created.id, items: created.items.filter((item) => chosen.has(key(item))) });
  };

  const discard = () => {
    if (!created || saving) return;
    removal.run(created.id);
  };

  if (created)
    return (
      <Dialog open onOpenChange={closeUnlessBusy(saving, discard)}>
        <DialogContent showCloseButton={false} className={ANCHORED}>
          <DialogHeader className="min-w-0">
            {title}
            <DialogDescription>
              <span className="block truncate text-body-sm font-medium" title={name.trim()}>
                {t`Step 2 of 2 · ${name.trim()}`}
              </span>
              <Trans>
                Checked items work in this space. You can change this later. Cancel removes the
                space.
              </Trans>
            </DialogDescription>
          </DialogHeader>
          <div data-testid="new-space-items" className="max-h-80 min-w-0 space-y-1 overflow-y-auto">
            {created.items.map((item) => (
              <div
                key={key(item)}
                className="flex items-center gap-3 rounded-lg px-1 py-1.5 text-body text-foreground"
              >
                <Checkbox
                  id={`new-space-item-${key(item)}`}
                  checked={chosen.has(key(item))}
                  onCheckedChange={(checked) =>
                    setChosen((current) => {
                      const next = new Set(current);
                      if (checked) next.add(key(item));
                      else next.delete(key(item));
                      return next;
                    })
                  }
                />
                <label
                  htmlFor={`new-space-item-${key(item)}`}
                  className="min-w-0 flex-1 truncate"
                  title={item.name}
                >
                  {item.name}
                </label>
                <span className="shrink-0 rounded border border-border bg-muted px-1.5 py-px text-caption text-muted-foreground">
                  {kindLabel[item.kind]}
                </span>
              </div>
            ))}
          </div>
          {error ? (
            <p role="alert" className="text-body text-destructive">
              {error}
            </p>
          ) : null}
          {removeFailed ? (
            <p
              role="alert"
              data-testid="new-space-remove-failed"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-body text-foreground"
            >
              <CircleAlert
                size={16}
                className="mt-0.5 shrink-0 text-destructive"
                aria-hidden="true"
              />
              <Trans>
                Couldn't remove the space. It's still in your list. Try again, or Continue to keep
                it.
              </Trans>
            </p>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={saving}
              aria-busy={removing || undefined}
              onClick={discard}
              // As wide as "Removing…", so the footer does not shift when it starts.
              className={`min-w-28 ${TOUCH} ${removing ? "disabled:opacity-100" : ""}`}
            >
              {removing ? <Spinner aria-hidden="true" role="presentation" /> : null}
              {removing ? (
                <Trans>Removing…</Trans>
              ) : removeFailed ? (
                <Trans>Try removing again</Trans>
              ) : (
                <Trans>Cancel</Trans>
              )}
            </Button>
            <Button
              disabled={saving}
              aria-busy={(saving && !removing) || undefined}
              onClick={finish}
              className={TOUCH}
            >
              {saving && !removing ? <Spinner aria-hidden="true" role="presentation" /> : null}
              {saving && !removing ? <Trans>Saving…</Trans> : <Trans>Continue</Trans>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );

  return (
    <Dialog open onOpenChange={closeUnlessBusy(saving, onCancel)}>
      <DialogContent showCloseButton={false} className={ANCHORED}>
        <DialogHeader className="min-w-0">
          {title}
          <DialogDescription className="text-body-sm font-medium">
            <Trans>Step 1 of 2</Trans>
          </DialogDescription>
        </DialogHeader>
        <label htmlFor={nameId} className="block text-body text-foreground/75">
          <Trans>Name</Trans>
          <Input
            id={nameId}
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) {
                if (event.key === "Escape") event.stopPropagation();
                return;
              }
              if (event.key === "Enter") create();
            }}
            placeholder={t`Customer support`}
            className="mt-2"
          />
        </label>
        {error ? (
          <p role="alert" className="text-body text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onCancel} className={TOUCH}>
            <Trans>Cancel</Trans>
          </Button>
          <Button disabled={saving || !name.trim()} onClick={create} className={TOUCH}>
            {saving ? <Spinner aria-hidden="true" role="presentation" /> : null}
            {saving ? <Trans>Creating…</Trans> : <Trans>Create space</Trans>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function NewBotSectionDialog({
  bot,
  onCancel,
  onConfirm,
}: {
  bot: Pick<Bot, "name">;
  onCancel: () => void;
  onConfirm: (name: string, client: RpcClient) => Promise<void>;
}) {
  const { t } = useLingui();
  const nameId = useId();
  const [name, setName] = useState("");
  // The parent closes this dialog once the section exists, so a success keeps it held.
  const save = useSave({ save: onConfirm, closesScreen: true });
  const saving = save.pending;
  const error = save.error && errorText(save.error, t`Could not create section`);

  return (
    <Dialog open onOpenChange={closeUnlessBusy(saving, onCancel)}>
      <DialogContent showCloseButton={false}>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = name.trim();
            if (!trimmed || saving) return;
            save.run(trimmed);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <Trans>New section</Trans>
            </DialogTitle>
            <DialogDescription>
              <Trans>Create a section and move {bot.name} into it.</Trans>
            </DialogDescription>
          </DialogHeader>
          <label htmlFor={nameId} className="block text-body text-foreground/75">
            <Trans>Name</Trans>
            <Input
              id={nameId}
              maxLength={60}
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="mt-2"
            />
          </label>
          {error ? (
            <p role="alert" className="text-body text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving ? <Trans>Creating…</Trans> : <Trans>Create</Trans>}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RenameBotSectionDialog({
  section,
  onCancel,
  onConfirm,
}: {
  section: Pick<BotSection, "name">;
  onCancel: () => void;
  onConfirm: (name: string, client: RpcClient) => Promise<void>;
}) {
  const { t } = useLingui();
  const nameId = useId();
  const [name, setName] = useState(section.name);
  const save = useSave({ save: onConfirm, closesScreen: true });
  const saving = save.pending;
  const error = save.error && errorText(save.error, t`Could not rename section`);
  const trimmed = name.trim();
  const unchanged = trimmed === section.name;

  return (
    <Dialog open onOpenChange={closeUnlessBusy(saving, onCancel)}>
      <DialogContent showCloseButton={false} aria-describedby={undefined}>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!trimmed || saving || unchanged) return;
            save.run(trimmed);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <Trans>Rename section</Trans>
            </DialogTitle>
          </DialogHeader>
          <label htmlFor={nameId} className="block text-body text-foreground/75">
            <Trans>Name</Trans>
            <Input
              id={nameId}
              maxLength={60}
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="mt-2"
              autoFocus
            />
          </label>
          {error ? (
            <p role="alert" className="text-body text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" disabled={saving || !trimmed || unchanged}>
              {saving ? <Trans>Saving…</Trans> : <Trans>Save</Trans>}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ClearConversationDialog({
  bot,
  onCancel,
  onConfirm,
}: {
  bot: Pick<Bot, "name">;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { t } = useLingui();
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <ConfirmDialog
      onCancel={onCancel}
      title={<Trans>Clear {bot.name}’s conversation?</Trans>}
      description={
        <Trans>
          This permanently removes every message and stops current work. The chat remains available.
        </Trans>
      }
      error={error}
      busy={clearing}
      onConfirm={() => {
        setClearing(true);
        setError(null);
        void onConfirm().catch((err: unknown) => {
          setError(errorText(err, t`Could not clear conversation`));
          setClearing(false);
        });
      }}
      confirmLabel={clearing ? <Trans>Clearing…</Trans> : <Trans>Clear</Trans>}
    />
  );
}

/** The groups a failed preview cannot name, so Delete stays available. */
function removedGroupsWarning(input: { failed: boolean; groups: readonly { name: string }[] }) {
  const warning = botRemovalWarning(input.failed ? null : input.groups);
  return warning ? <> {warning}</> : null;
}

export function DeleteBotDialog({
  bot,
  onCancel,
  onConfirm,
}: {
  bot: Pick<Bot, "id" | "name">;
  onCancel: () => void;
  onConfirm: (deleteMemories: boolean) => Promise<void>;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [deleting, setDeleting] = useState(false);
  const [deleteMemories, setDeleteMemories] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const memoriesLabelId = useId();
  // A failed read must not keep Delete disabled.
  const preview = useQuery({
    ...queries.bots.removePreview.queryOptions({ input: { botId: bot.id } }),
    retry: false,
  });
  const groupWarning = removedGroupsWarning({
    failed: preview.isError && !preview.isFetching,
    groups: preview.data ?? [],
  });

  return (
    <ConfirmDialog
      onCancel={onCancel}
      title={<Trans>Delete {bot.name}?</Trans>}
      description={
        <>
          <Trans>
            Its conversation, files, and routines will be permanently deleted. Bots it created stay
            in your list.
          </Trans>
          {groupWarning}
        </>
      }
      error={error}
      busy={deleting}
      confirmDisabled={preview.isPending || preview.isFetching}
      onConfirm={() => {
        setDeleting(true);
        setError(null);
        void onConfirm(deleteMemories).catch((err: unknown) => {
          setError(errorText(err, t`Could not delete bot`));
          setDeleting(false);
        });
      }}
      confirmLabel={deleting ? <Trans>Deleting…</Trans> : <Trans>Delete</Trans>}
    >
      <div className="space-y-2">
        <p id={memoriesLabelId} className="mb-2 text-body text-foreground/75">
          <Trans>What about its memories?</Trans>
        </p>
        <RadioGroup
          aria-labelledby={memoriesLabelId}
          value={deleteMemories ? "delete" : "keep"}
          onValueChange={(value) => setDeleteMemories(value === "delete")}
        >
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the wrapped RadioGroupItem is the control. */}
          <label className="flex cursor-pointer gap-3 rounded-lg border border-border p-3">
            <RadioGroupItem value="keep" className="mt-0.5" />
            <span>
              <span className="block text-body text-foreground">
                <Trans>Keep memories</Trans>
              </span>
              <span className="mt-0.5 block text-body-sm text-muted-foreground">
                <Trans>Move them to your shared memory.</Trans>
              </span>
            </span>
          </label>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the wrapped RadioGroupItem is the control. */}
          <label className="flex cursor-pointer gap-3 rounded-lg border border-border p-3">
            <RadioGroupItem value="delete" className="mt-0.5" />
            <span>
              <span className="block text-body text-foreground">
                <Trans>Delete memories too</Trans>
              </span>
              <span className="mt-0.5 block text-body-sm text-muted-foreground">
                <Trans>This cannot be undone.</Trans>
              </span>
            </span>
          </label>
        </RadioGroup>
      </div>
    </ConfirmDialog>
  );
}

/** The space the Space settings section acts on. */
export type SettingsSpace = {
  id: string;
  name: string;
  canRename?: boolean;
  canDelete?: boolean;
  /** Every bot deleting the space removes, from the server. */
  botCount?: number;
};
/** Names what goes with the space: its bots, and with them their chats and groups. */
export function DeleteSpaceDialog({
  space,
  onCancel,
  onConfirm,
}: {
  space: SettingsSpace;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const botCount = space.botCount ?? 0;
  const name = space.name;
  return (
    <DeleteItemDialog
      item={space}
      noun="space"
      title={
        botCount > 0 ? (
          <Plural
            value={botCount}
            one={`Delete ${name} and its # bot?`}
            other={`Delete ${name} and its # bots?`}
          />
        ) : undefined
      }
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

export function DeleteItemDialog({
  item,
  noun,
  title,
  description,
  onCancel,
  onConfirm,
}: {
  item: { name: string };
  noun: "group" | "page" | "routine" | "section" | "space";
  title?: React.ReactNode;
  description?: React.ReactNode;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { t } = useLingui();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <ConfirmDialog
      onCancel={onCancel}
      title={title ?? <Trans>Delete {item.name}?</Trans>}
      description={description ?? <Trans>This cannot be undone.</Trans>}
      error={error}
      busy={deleting}
      onConfirm={() => {
        setDeleting(true);
        setError(null);
        void onConfirm().catch((err: unknown) => {
          setError(
            errorText(
              err,
              noun === "group"
                ? t`Could not delete group`
                : noun === "space"
                  ? t`Could not delete space`
                  : noun === "section"
                    ? t`Could not delete section`
                    : noun === "page"
                      ? t`Could not delete page`
                      : t`Could not delete routine`,
            ),
          );
          setDeleting(false);
        });
      }}
      confirmLabel={deleting ? <Trans>Deleting…</Trans> : <Trans>Delete</Trans>}
    />
  );
}
