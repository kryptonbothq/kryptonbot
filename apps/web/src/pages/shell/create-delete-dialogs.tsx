// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// November 2026 (owner): the new-space dialog says which step and space it is on, what checking an
// item does and that Cancel removes the space, marks each item's kind, and spins while it works.

import type { AccountItem, AvailabilityKind, Bot, BotSection, Space } from "@krypton/contracts";
import { chooseSpaceId } from "@krypton/core";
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
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
  Input,
  OptionSelect,
  RadioGroup,
  RadioGroupItem,
  SectionHeading,
  Spinner,
} from "@krypton/ui-web";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert, FolderPlus } from "lucide-react";
import { useEffect, useId, useState } from "react";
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

  const itemGroups: { kind: AvailabilityKind; title: string }[] = [
    { kind: "skill", title: t`Skills` },
    { kind: "install", title: t`Plugins` },
    { kind: "mcpServer", title: t`MCP servers` },
  ];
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
          <div data-testid="new-space-items" className="max-h-80 min-w-0 space-y-4 overflow-y-auto">
            {itemGroups.map(({ kind, title }) => {
              const items = created.items.filter((item) => item.kind === kind);
              if (!items.length) return null;
              return (
                <section key={kind} aria-label={title} className="space-y-1">
                  <SectionHeading variant="label" className="px-1">
                    {title}
                  </SectionHeading>
                  {items.map((item) => (
                    <Field
                      key={key(item)}
                      orientation="horizontal"
                      className="gap-3 rounded-lg px-1 py-1.5"
                    >
                      <Checkbox
                        id={`new-space-item-${key(item)}`}
                        checked={chosen.has(key(item))}
                        disabled={saving}
                        onCheckedChange={(checked) =>
                          setChosen((current) => {
                            const next = new Set(current);
                            if (checked) next.add(key(item));
                            else next.delete(key(item));
                            return next;
                          })
                        }
                      />
                      <FieldLabel
                        htmlFor={`new-space-item-${key(item)}`}
                        className="min-w-0 flex-1 truncate font-normal text-foreground"
                        title={item.name}
                      >
                        {item.name}
                      </FieldLabel>
                    </Field>
                  ))}
                </section>
              );
            })}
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
        <Field>
          <FieldLabel htmlFor={nameId} className="font-normal text-foreground/75">
            <Trans>Name</Trans>
          </FieldLabel>
          <Input
            id={nameId}
            maxLength={60}
            disabled={saving}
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
          />
        </Field>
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
  spaces,
  currentSpaceId = null,
  onCancel,
  onConfirm,
}: {
  bot?: Pick<Bot, "name">;
  spaces?: readonly Space[];
  currentSpaceId?: string | null;
  onCancel: () => void;
  onConfirm: (name: string, client: RpcClient, spaceId?: string) => Promise<void>;
}) {
  const { t } = useLingui();
  const nameId = useId();
  const spaceSelectId = useId();
  const [name, setName] = useState("");
  const pickSpace = !bot && Boolean(spaces && spaces.length > 1);
  const [spaceId, setSpaceId] = useState(() =>
    spaces ? chooseSpaceId(null, spaces, currentSpaceId) : "",
  );
  useEffect(() => {
    if (!spaces || spaces.length === 0) return;
    setSpaceId((current) => chooseSpaceId(current, spaces, currentSpaceId));
  }, [spaces, currentSpaceId]);
  // The parent closes this dialog once the section exists, so a success keeps it held.
  const save = useSave({
    save: (input: { name: string; spaceId?: string }, client) =>
      onConfirm(input.name, client, input.spaceId),
    closesScreen: true,
  });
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
            save.run({ name: trimmed, ...(pickSpace && spaceId ? { spaceId } : {}) });
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <Trans>New section</Trans>
            </DialogTitle>
            {bot ? (
              <DialogDescription>
                <Trans>Create a section and move {bot.name} into it.</Trans>
              </DialogDescription>
            ) : null}
          </DialogHeader>
          {pickSpace && spaces ? (
            <Field>
              <FieldLabel htmlFor={spaceSelectId} className="font-normal text-foreground/75">
                <Trans>Space</Trans>
              </FieldLabel>
              <OptionSelect
                id={spaceSelectId}
                value={spaceId}
                onValueChange={setSpaceId}
                disabled={saving}
                options={spaces.map((space) => ({ value: space.id, label: space.name }))}
                data-testid="new-section-space"
              />
            </Field>
          ) : null}
          <Field>
            <FieldLabel htmlFor={nameId} className="font-normal text-foreground/75">
              <Trans>Name</Trans>
            </FieldLabel>
            <Input
              id={nameId}
              maxLength={60}
              disabled={saving}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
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
          <Field>
            <FieldLabel htmlFor={nameId} className="font-normal text-foreground/75">
              <Trans>Name</Trans>
            </FieldLabel>
            <Input
              id={nameId}
              maxLength={60}
              disabled={saving}
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
            />
          </Field>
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
          <FieldLabel htmlFor={`${memoriesLabelId}-keep`} className="cursor-pointer">
            <Field orientation="horizontal" className="gap-3 p-3">
              <RadioGroupItem id={`${memoriesLabelId}-keep`} value="keep" className="mt-0.5" />
              <FieldContent>
                <FieldTitle className="font-normal text-foreground">
                  <Trans>Keep memories</Trans>
                </FieldTitle>
                <FieldDescription className="text-body-sm">
                  <Trans>Move them to your shared memory.</Trans>
                </FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
          <FieldLabel htmlFor={`${memoriesLabelId}-delete`} className="cursor-pointer">
            <Field orientation="horizontal" className="gap-3 p-3">
              <RadioGroupItem id={`${memoriesLabelId}-delete`} value="delete" className="mt-0.5" />
              <FieldContent>
                <FieldTitle className="font-normal text-foreground">
                  <Trans>Delete memories too</Trans>
                </FieldTitle>
                <FieldDescription className="text-body-sm">
                  <Trans>This cannot be undone.</Trans>
                </FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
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
