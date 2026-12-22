// Modified for the Krypton fork, October 2026: Bot Marketplace presets in the New bot dialog.

import { Trans, useLingui } from "@lingui/react/macro";
import type { BotAvatarSet, Space } from "@krypton/contracts";
import { BOT_NAME_MAX_LENGTH } from "@krypton/contracts";
import type { ExistingBotLook } from "@krypton/core";
import {
  chooseSpaceId,
  existingBotsForSpace,
  newBotLook,
  newBotLookInput,
  newBotPreviewIdentity,
  ORGANIC_PREVIEW_IDENTITIES,
  reseedBotLook,
} from "@krypton/core";
import {
  BotAvatar,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldLabel,
  Input,
  OptionSelect,
} from "@krypton/ui-web";
import { useEffect, useId, useRef, useState } from "react";
import { useKryptonCreatePreset } from "../../../components/krypton-create-preset"; // Krypton fork hook
import { useSave } from "../../../lib/query/query";
import type { RpcClient } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import { useMemberLimits } from "../../../lib/spaces/space-policy";
import { AvatarDownloadMenu } from "./avatar-download-menu";
import { BotLookPicker } from "./avatar-studio-popover";

export interface CreateBotDialogInput {
  name: string;
  color: string;
  /** Reserve the logo preview's persistent seed through creation and retries. */
  id?: string;
  /** The organic family the preview drew; omitted when a studio shape is picked. */
  avatarFamily?: number;
  /** The chosen space, when it is not the current one. */
  spaceId?: string;
}

/** Mounted only while open; the parent unmounts it from `onCancel` or after `onCreate`. */
export function CreateBotDialog({
  avatarSet,
  bots = [],
  spaces,
  currentSpaceId,
  onCancel,
  onCreate,
}: {
  /** The account's set: the server gives it to the new bot, so the preview draws it too. */
  avatarSet: BotAvatarSet;
  bots?: readonly ExistingBotLook[];
  spaces: readonly Space[];
  currentSpaceId: string | null;
  onCancel: () => void;
  onCreate: (input: CreateBotDialogInput, client: RpcClient) => Promise<void>;
}) {
  const { t } = useLingui();
  const spaceSelectId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [spaceId, setSpaceId] = useState(() => chooseSpaceId(null, spaces, currentSpaceId));
  useEffect(() => {
    if (spaces.length === 0) return;
    setSpaceId((current) => chooseSpaceId(current, spaces, currentSpaceId));
  }, [spaces, currentSpaceId]);
  const targetBots = existingBotsForSpace(
    spaceId,
    spaces,
    !spaceId || spaceId === currentSpaceId ? bots : undefined,
  );
  const [look, setLook] = useState(() => newBotLook(targetBots));
  const userPickedLook = useRef(false);
  const lookSpace = useRef(spaceId);
  const hadBots = useRef(targetBots.length > 0);
  useEffect(() => {
    if (userPickedLook.current) return;
    const spaceChanged = spaceId !== lookSpace.current;
    const botsArrived = !hadBots.current && targetBots.length > 0;
    if (!spaceChanged && !botsArrived) return;
    lookSpace.current = spaceId;
    hadBots.current = targetBots.length > 0;
    setLook((current) => reseedBotLook(current, targetBots));
  }, [spaceId, targetBots]);
  const identity = newBotPreviewIdentity(avatarSet, look);
  const krypton = useKryptonCreatePreset({
    setName,
    // The preset's avatar value and identity become the dialog's color and identity.
    setLook: (preset) => {
      userPickedLook.current = true;
      setLook((current) => ({ ...current, color: preset.value, identity: preset.identity }));
    },
    onDone: onCancel,
  }); // Krypton fork hook
  const appearance = newBotLookInput(avatarSet, look);
  // Creating the bot closes this dialog, so a success keeps it held.
  const save = useSave({
    save: async (input: CreateBotDialogInput, client) => {
      if (await krypton.submit(input.name)) return; // Krypton fork hook
      await onCreate(input, client);
    },
    closesScreen: true,
  });
  const submitting = save.pending;
  const error = save.error ? errorText(save.error, t`Could not create bot`) : null;
  const trimmed = name.trim();
  const { botsLocked } = useMemberLimits(spaceId);

  function create() {
    if (!trimmed || submitting || botsLocked) return;
    save.run({
      name: trimmed,
      ...appearance,
      ...(spaceId && spaceId !== currentSpaceId ? { spaceId } : {}),
    });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onCancel();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        initialFocus={nameRef}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto pointer-fine:max-h-[calc(100%-5rem)] sm:max-w-md"
        data-testid="create-bot-dialog"
      >
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-center">
              <Trans>New bot</Trans>
            </DialogTitle>
          </DialogHeader>
          {krypton.slider /* Krypton fork hook */}
          <div className="flex justify-center py-2">
            <AvatarDownloadMenu name={name}>
              <BotAvatar
                color={appearance.color}
                identity={identity}
                size={96}
                avatarSet={avatarSet}
              />
            </AvatarDownloadMenu>
          </div>
          {spaces.length > 1 ? (
            <Field>
              <FieldLabel htmlFor={spaceSelectId}>
                <Trans>Space</Trans>
              </FieldLabel>
              <OptionSelect
                id={spaceSelectId}
                value={spaceId}
                onValueChange={setSpaceId}
                options={spaces.map((space) => ({ value: space.id, label: space.name }))}
                data-testid="create-bot-space"
              />
            </Field>
          ) : null}
          <Input
            ref={nameRef}
            aria-label={t`Name`}
            placeholder={t`Name your Bot`}
            value={name}
            maxLength={BOT_NAME_MAX_LENGTH}
            onChange={(event) => setName(event.target.value)}
            className="text-center"
          />
          {error ? (
            <p
              role="alert"
              data-testid="create-bot-error"
              className="text-body-sm text-destructive"
            >
              {error}
            </p>
          ) : null}
          {krypton.preview ?? ( // Krypton fork hook
            <BotLookPicker
              value={appearance.color}
              identity={identity}
              organicIdentities={ORGANIC_PREVIEW_IDENTITIES}
              avatarSet={avatarSet}
              onChange={(color, picked) => {
                userPickedLook.current = true;
                setLook((current) => ({ ...current, color, identity: picked ?? current.identity }));
              }}
            />
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={onCancel}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" disabled={!trimmed || submitting || botsLocked}>
              <Trans>Create</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
