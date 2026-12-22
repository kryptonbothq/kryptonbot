// Krypton fork, October 2026: the mobile New bot screen, like the web dialog. A preset slider
// (Custom first), a big face preview, the name, then shape and color for a custom bot or the
// preset's card. Custom creates the bot directly; a preset goes to Chief, which picks the model.
// Custom asks for the name and look as web does (shared bot look picker, the account's avatar set).

import type { BotAvatarSet } from "@krypton/contracts";
import { BOT_NAME_MAX_LENGTH, memberLimits, resolveBotAvatarSet } from "@krypton/contracts";
import {
  existingBotsForSpace,
  newBotLook,
  newBotLookInput,
  newBotPreviewIdentity,
  ORGANIC_PREVIEW_IDENTITIES,
  reseedBotLook,
} from "@krypton/core";
import { i18n } from "@lingui/core";
import { ph } from "@lingui/core/macro";
import { generateMessageId } from "@lingui/message-utils/generateMessageId";
import { useLingui } from "@lingui/react/macro";
import type { Href } from "expo-router";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  BackHandler,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { BotAvatar } from "../components/bots/bot-avatar";
import { BotLookPicker } from "../components/bots/bot-look-picker";
import { NativeSymbol } from "../components/native/native-symbol";
import { cancelHeaderOptions, trailingHeaderOptions } from "../components/native/sheet-header";
import { MenuPicker } from "../components/ui/menu-picker";
import { rpc, selectedSpaceId } from "../lib/api/api";
import { errorText } from "../lib/api/user-error";
import type { InboxBotOutcome } from "../lib/inbox/create-inbox-bot";
import { askForModelBeforeFirstBot, createInboxBot } from "../lib/inbox/create-inbox-bot";
import { openChatFromInbox } from "../lib/inbox/inbox-changes";
import { createFromScreen, DEFAULT_BOT_NAME, presetTiles } from "../lib/krypton-create-bot";
import type { KryptonPreset, MarketplaceBot } from "../lib/krypton-marketplace";
import { isChiefPreset, looseRpc, presetAppNames } from "../lib/krypton-marketplace";
import { useCreationSpace } from "../lib/inbox/use-creation-space";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useMobileTokens } from "../lib/native/native";
import { accountRpcQuery, queryClient, rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

const TILE_WIDTH = 76;
const GAP = 8;
const CUSTOM = "custom";

// Krypton fork: preset names and descriptions are data, so they are looked up by message id at runtime.
const translated = (message: string) => i18n._({ id: generateMessageId(message), message });

type NewBotInput = Parameters<typeof createInboxBot>[0]["input"];

/** Names a new bot and picks its look before creating it, as web's New bot dialog does. */
export default function NewBot() {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const params = useLocalSearchParams<{ spaceId?: string; avatarSet?: BotAvatarSet }>();
  const [bots, setBots] = useState<MarketplaceBot[] | null>(null);
  const [preset, setPreset] = useState<KryptonPreset | null>(null);
  const [name, setName] = useState("");
  // The custom name survives a look at a preset and back.
  const [customName, setCustomName] = useState("");
  // The account's set: the server gives it to the new bot, so the preview draws it too. Home's
  // copy can predate a change in Account settings, so the current one replaces it.
  const meRead = useScreenQuery(accountRpcQuery("me"));
  const currentSet = meRead.data ? resolveBotAvatarSet(meRead.data.botAvatarSet) : undefined;
  const avatarSet = currentSet ?? resolveBotAvatarSet(params.avatarSet);
  const { spaces, spaceId, setSpaceId, spacesReady, targetMissing, loading } = useCreationSpace(
    params.spaceId,
  );
  const { botsLocked } = memberLimits(
    useScreenQuery(rpcQuery("spacePolicy/get", undefined, spaceId)).data,
  );
  const targetBots = existingBotsForSpace(
    spaceId,
    spaces,
    queryClient.getQueryData(rpcQuery("bots/list", undefined, spaceId).queryKey),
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
  // Once the screen is gone, a creation still in flight must not open the chat.
  const gone = useRef(false);
  // Set with the Create tap: the header's Cancel can still be the one rendered before it.
  const started = useRef(false);
  // Create waits for the check made as the screen opened, so the model prompt shows once.
  const modelCheck = useRef<Promise<boolean>>(Promise.resolve(false));
  // Krypton fork: a preset goes to Chief through its own request; Custom uses the shared save below.
  const [presetPending, setPresetPending] = useState(false);
  const [presetError, setPresetError] = useState<string | null>(null);
  const creating = useRef(false);

  useEffect(() => {
    let live = true;
    looseRpc(rpc)<MarketplaceBot[]>("bots/list")
      .then((list) => live && setBots(list))
      .catch(() => live && setBots([]));
    return () => {
      live = false;
    };
  }, []);

  const trimmed = name.trim();
  const identity = newBotPreviewIdentity(avatarSet, look);
  const appearance = newBotLookInput(avatarSet, look);
  // The Space the bot is created in, kept from the Create tap so a later switch leaves it shown.
  const tappedIn = useRef<string | undefined>(undefined);
  const createdIn = tappedIn.current ?? spaceId ?? selectedSpaceId() ?? undefined;
  const creation = useSave({
    // The bot's onboarding and focus prompt still reach its Space after another is selected.
    target: createdIn ? { scope: "space", spaceId: createdIn } : undefined,
    save: async (input: NewBotInput, send): Promise<InboxBotOutcome | "asked"> => {
      let outcome: InboxBotOutcome | "asked" | undefined;
      try {
        // That check is asking for a model and closing the screen.
        outcome = (await modelCheck.current)
          ? "asked"
          : await createInboxBot({
              input,
              openChat,
              send,
              // The chat opens in the Space the bot was written to.
              spaceId: createdIn,
            });
        return outcome;
      } finally {
        // Cleared here, not in onFailed, which a save no longer shown skips.
        if (outcome !== "created") started.current = false;
        // A failed create is tried again in the Space selected then.
        if (outcome === undefined) tappedIn.current = undefined;
      }
    },
    // A model is needed first, or the account or space changed: nothing is left to do here.
    onSaved: (outcome) => {
      if (outcome === "needsModel" || outcome === "stale") close();
    },
    closesScreen: true,
  });
  const pending = creation.pending || presetPending;
  const failure = creation.error;
  const error =
    presetError ??
    (targetMissing && !loading
      ? t`Could not switch spaces`
      : failure
        ? errorText(failure, t`Could not create bot`)
        : null);

  // Create keeps focus after a failure, so speak it. A retry that fails again is a new Error.
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [creation.error, presetError, error]);

  useEffect(
    () => () => {
      gone.current = true;
    },
    [],
  );

  useEffect(() => {
    // Wait for the space list to reconcile the selection, so the check targets the form's space.
    if (loading || targetMissing) return;
    if (spaces.length > 0 && !spaces.some((space) => space.id === spaceId)) {
      return;
    }
    let cancelled = false;
    // A first bot needs a model; ask before the form is filled in rather than after.
    modelCheck.current = askForModelBeforeFirstBot(spaceId, () => !cancelled && !gone.current);
    void modelCheck.current.then((asked) => {
      if (asked && !cancelled && !gone.current) close();
    });
    return () => {
      cancelled = true;
    };
    // biome-ignore lint/correctness/useExhaustiveDependencies: close only reads the router
  }, [spaceId, spaces, loading, targetMissing]);

  // Android's Back would close the screen mid-create, like the Cancel it replaces.
  useEffect(() => {
    if (!pending) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, [pending]);

  const tiles = presetTiles(bots ?? []);

  function close() {
    if (router.canDismiss()) router.dismiss();
    else if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  function choose(next: KryptonPreset | null) {
    setPresetError(null);
    creation.reset();
    if (!preset) setCustomName(name);
    setPreset(next);
    setName(next ? translated(next.name) : preset ? customName : name);
  }

  // The new bot's chat, opened the way the inbox does so a side-by-side layout replaces the open chat.
  function openChat(href: Href) {
    if (gone.current) return;
    close();
    if (!openChatFromInbox(href)) router.push(href);
  }

  // Krypton fork: Chief picks the model and builds the bot; its chat opens.
  async function createFromPreset(chosen: KryptonPreset) {
    if (creating.current) return;
    creating.current = true;
    setPresetPending(true);
    setPresetError(null);
    try {
      // That check is asking for a model and closing the screen.
      if (await modelCheck.current) return;
      const { bot } = await createFromScreen(
        looseRpc(rpc),
        { name, face: look.color, preset: chosen },
        bots ?? [],
        `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      );
      openChat({ pathname: "/thread", params: { botId: bot.id, name: bot.name } });
    } catch (reason) {
      setPresetError(errorText(reason, t`Could not send the request to Chief`));
    } finally {
      creating.current = false;
      setPresetPending(false);
    }
  }

  function create() {
    if (botsLocked) return;
    if (preset) {
      void createFromPreset(preset);
      return;
    }
    if (!spacesReady) return;
    started.current = true;
    tappedIn.current = createdIn;
    creation.run({ name: trimmed || DEFAULT_BOT_NAME, ...appearance });
  }

  const ring = (selected: boolean) => ({
    borderRadius: 16,
    borderWidth: 2,
    borderColor: selected ? tokens.foreground : "transparent",
  });

  const tile = (item: { preset: KryptonPreset | null; created: boolean }) => {
    const selected = (item.preset?.id ?? null) === (preset?.id ?? null);
    const label = item.preset ? translated(item.preset.name) : t`Custom`;
    return (
      <Pressable
        key={item.preset?.id ?? CUSTOM}
        testID={`create-preset-${item.preset?.id ?? CUSTOM}`}
        accessibilityRole="radio"
        accessibilityLabel={item.created ? t`${ph({ name: label })} (created)` : label}
        accessibilityState={{ checked: selected, disabled: item.created }}
        disabled={item.created || pending}
        onPress={() => choose(item.preset)}
        style={{ width: TILE_WIDTH, alignItems: "center", opacity: item.created ? 0.4 : 1 }}
      >
        <View style={[ring(selected), { padding: 4 }]}>
          {item.preset ? (
            <BotAvatar color={item.preset.avatar} identity={item.preset.id} size={44} />
          ) : (
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: native.fill,
              }}
            >
              <NativeSymbol ios="plus" android="add" size={20} />
            </View>
          )}
        </View>
        <Text
          numberOfLines={2}
          style={{
            marginTop: 4,
            minHeight: 28,
            textAlign: "center",
            color: tokens.foreground,
            fontSize: 11,
          }}
        >
          {label}
        </Text>
        {item.preset?.isNew && !item.created ? (
          <Text style={{ color: tokens.primary, fontSize: 9, fontWeight: "700" }}>
            {t`New`.toLocaleUpperCase()}
          </Text>
        ) : null}
      </Pressable>
    );
  };

  const heading = (text: string) => (
    <Text style={{ color: tokens.mutedForeground, fontSize: 13, marginHorizontal: 20 }}>
      {text}
    </Text>
  );

  return (
    <>
      <Stack.Screen
        options={{
          ...cancelHeaderOptions(t`Cancel`, () => {
            if (!started.current && !creating.current) close();
          }),
          ...trailingHeaderOptions(
            pending ? t`Creating…` : t`Create`,
            () => void create(),
            pending || !spacesReady || botsLocked,
          ),
          gestureEnabled: !pending,
        }}
      />
      <KeyboardAvoidingView
        behavior="padding"
        automaticOffset
        style={{ flex: 1, backgroundColor: tokens.background }}
      >
        <ScrollView
          testID="new-bot"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          style={[{ flex: 1 }, sideInsets]}
          contentContainerStyle={{ paddingVertical: 16, gap: 14 }}
        >
          <View
            style={{
              marginRight: 20,
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            {heading(t`Start from a preset`)}
            {/* Android's create alert holds three buttons, so the marketplace is reached here. */}
            <Pressable
              testID="new-bot-marketplace"
              accessibilityRole="button"
              hitSlop={8}
              disabled={pending}
              onPress={() => router.replace("/marketplace")}
            >
              <Text style={{ color: tokens.primary, fontSize: 14, fontWeight: "600" }}>
                {t`Bot Marketplace`}
              </Text>
            </Pressable>
          </View>
          <FlatList
            testID="create-preset-row"
            horizontal
            accessibilityRole="radiogroup"
            data={[{ preset: null, created: false }, ...tiles]}
            keyExtractor={(item) => item.preset?.id ?? CUSTOM}
            renderItem={({ item }) => tile(item)}
            showsHorizontalScrollIndicator={false}
            snapToInterval={TILE_WIDTH + GAP}
            decelerationRate="fast"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 20, gap: GAP }}
          />
          <View style={{ alignItems: "center", paddingVertical: 4 }}>
            {preset ? (
              <BotAvatar color={preset.avatar} identity={preset.id} size={96} />
            ) : (
              <BotAvatar color={look.color} identity={identity} avatarSet={avatarSet} size={96} />
            )}
          </View>
          {spaces.length > 1 ? (
            <View style={{ marginHorizontal: 20 }}>
              <MenuPicker
                label={t`Space`}
                choices={spaces.map((space) => ({ key: space.id, label: space.name }))}
                value={spaceId ?? ""}
                onChange={setSpaceId}
                disabled={pending}
              />
            </View>
          ) : null}
          <TextInput
            testID="new-bot-name"
            value={name}
            onChangeText={setName}
            maxLength={BOT_NAME_MAX_LENGTH}
            placeholder={t`New bot`}
            placeholderTextColor={tokens.mutedForeground}
            accessibilityLabel={t`Name`}
            returnKeyType="done"
            onSubmitEditing={() => void create()}
            editable={!pending}
            style={{
              marginHorizontal: 20,
              backgroundColor: native.fill,
              borderRadius: 11,
              paddingHorizontal: 14,
              paddingVertical: 11,
              color: tokens.foreground,
              fontSize: 17,
            }}
          />
          {preset ? (
            <PresetCard preset={preset} />
          ) : (
            <View style={{ marginHorizontal: 20 }}>
              <BotLookPicker
                value={look.color}
                identity={identity}
                organicIdentities={ORGANIC_PREVIEW_IDENTITIES}
                avatarSet={avatarSet}
                disabled={pending}
                onChange={(color, picked) => {
                  userPickedLook.current = true;
                  setLook((current) => ({
                    ...current,
                    color,
                    identity: picked ?? current.identity,
                  }));
                }}
              />
            </View>
          )}
          {error ? (
            <Text
              accessibilityRole="alert"
              style={{ marginHorizontal: 20, color: tokens.destructive }}
            >
              {error}
            </Text>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

function PresetCard({ preset }: { preset: KryptonPreset }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const lists: Array<[string, readonly string[]]> = [
    [t`Skills`, preset.skills],
    [t`Apps`, presetAppNames(preset)],
  ];
  return (
    <View
      testID="create-preset-preview"
      style={{
        marginHorizontal: 20,
        gap: 10,
        borderWidth: 1,
        borderColor: tokens.border,
        borderRadius: 16,
        backgroundColor: tokens.card,
        padding: 14,
      }}
    >
      <Text style={{ color: tokens.foreground, fontSize: 15, fontWeight: "600" }}>
        {translated(preset.description)}
      </Text>
      <Text
        numberOfLines={6}
        style={{ color: tokens.mutedForeground, fontSize: 13, lineHeight: 18 }}
      >
        {preset.instructions}
      </Text>
      {lists.map(([label, items]) =>
        items.length ? (
          <Text key={label} style={{ color: tokens.mutedForeground, fontSize: 13 }}>
            <Text style={{ color: tokens.foreground, fontWeight: "600" }}>{label}: </Text>
            {items.join(", ")}
          </Text>
        ) : null,
      )}
      {isChiefPreset(preset) ? null : (
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <NativeSymbol ios="sparkles" android="sparkles-outline" size={15} />
          <Text style={{ flex: 1, color: tokens.mutedForeground, fontSize: 13 }}>
            {t`Chief will pick the best model and effort for your connections and create this bot.`}
          </Text>
        </View>
      )}
    </View>
  );
}
