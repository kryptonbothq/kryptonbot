// Krypton fork, October 2026: the mobile Bot Marketplace sheet. Presets show their real bot faces. Search, category chips, one
// swipeable row (or every preset in a grid), details, and Add, which asks Chief to create the bot
// with the best model for the user's connections and opens Chief's chat.
// November 2026 (owner): team cards (4+4, 10+10, 20+15) after Chief, with their member bots.
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { BotAvatar } from "../components/bots/bot-avatar";
import { NativeActionButton } from "../components/native/native-action-button";
import { NativeSymbol } from "../components/native/native-symbol";
import { cancelHeaderOptions } from "../components/native/sheet-header";
import { rpc } from "../lib/api/api";
import { useI18n } from "../lib/i18n/i18n";
import type { KryptonPreset, MarketplaceBot, MarketplaceFilter } from "../lib/krypton-marketplace";
import {
  addPreset,
  filterMarketplace,
  isChiefPreset,
  KRYPTON_MARKETPLACE_PRESETS,
  looseRpc,
  presetAppNames,
  presetForLink,
  presetIsCreated,
  presetLabel,
  presetRequested,
  teamFaces,
} from "../lib/krypton-marketplace";
import { native, useMobileTokens } from "../lib/native/native";
import { useSideInsets } from "../lib/layout/side-insets";
import { errorText } from "../lib/api/user-error";

const CARD_WIDTH = 196;
const GAP = 10;
const TEAM_FACES = 5;

export default function Marketplace() {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const router = useRouter();
  // krypton://marketplace?bot=<id> opens that bot; an unknown one shows the list.
  const { bot: linkedBot } = useLocalSearchParams<{ bot?: string }>();
  const sideInsets = useSideInsets();
  const [bots, setBots] = useState<MarketplaceBot[] | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<MarketplaceFilter>(null);
  const [expanded, setExpanded] = useState(false);
  const [details, setDetails] = useState<KryptonPreset | null>(() => presetForLink(linkedBot));
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A new link while the screen is open updates the params in place, not a fresh mount.
  const linkedId = presetForLink(linkedBot)?.id;
  useEffect(() => {
    setDetails(presetForLink(linkedId));
  }, [linkedId]);

  useEffect(() => {
    let live = true;
    looseRpc(rpc)<MarketplaceBot[]>("bots/list")
      .then((list) => live && setBots(list))
      .catch(() => live && setBots([]));
    return () => {
      live = false;
    };
  }, []);

  const chips: Array<{ id: MarketplaceFilter; label: string }> = [
    { id: null, label: t("All") },
    { id: "new", label: t("New") },
    { id: "team", label: t("Team") },
    { id: "research", label: t("Research") },
    { id: "marketing", label: t("Marketing") },
    { id: "sales", label: t("Sales") },
    { id: "engineering", label: t("Engineering") },
    { id: "support", label: t("Support") },
    { id: "operations", label: t("Operations") },
  ];
  const shown = filterMarketplace(
    KRYPTON_MARKETPLACE_PRESETS,
    { query, category },
    (preset) => `${t(preset.name)} ${t(preset.description)}`,
  );
  const created = (preset: KryptonPreset) => presetIsCreated(preset, bots ?? []);
  // Re-read on every render: a team stays "Sent to Chief" only for a while.
  const requested = (preset: KryptonPreset) => !created(preset) && presetRequested(preset);

  async function add(preset: KryptonPreset) {
    if (pending || bots === null) return;
    setPending(preset.id);
    setError(null);
    try {
      const chief = await addPreset(
        looseRpc(rpc),
        preset,
        t(preset.name),
        bots,
        `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        (member) => presetLabel(member, t),
      );
      router.back();
      router.push({ pathname: "/thread", params: { botId: chief.id, name: chief.name } });
    } catch (reason) {
      setError(errorText(reason, t("Could not send the request to Chief")));
      setPending(null);
    }
  }

  const action = (preset: KryptonPreset, wide = false) =>
    created(preset) ? (
      <View
        accessibilityLabel={t("Created")}
        style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 6 }}
      >
        <NativeSymbol ios="checkmark.circle.fill" android="checkmark-circle" size={15} />
        <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>{t("Created")}</Text>
      </View>
    ) : requested(preset) ? (
      <View
        testID={`preset-${preset.id}-requested`}
        style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 6 }}
      >
        <NativeSymbol ios="clock" android="time-outline" size={15} />
        <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>{t("Sent to Chief")}</Text>
      </View>
    ) : (
      <NativeActionButton
        size={wide ? "default" : "compact"}
        fill={wide}
        prominence={isChiefPreset(preset) || wide ? "primary" : "secondary"}
        busy={pending === preset.id}
        disabled={pending !== null || bots === null}
        accessibilityLabel={t("Add {name}", { name: t(preset.name) })}
        label={pending === preset.id ? t("Adding…") : t("Add")}
        icon={pending === preset.id ? undefined : { ios: "plus", android: "add", size: 15 }}
        onPress={() => void add(preset)}
      />
    );

  // A team shows a developer and a QA tester face, overlapping.
  const avatar = (preset: KryptonPreset, size = 40) => {
    const [first, second] = teamFaces(preset, 2);
    if (!first || !second)
      return <BotAvatar color={preset.avatar} identity={preset.id} size={size} />;
    const face = Math.round(size * 0.72);
    return (
      <View testID={`preset-${preset.id}-faces`} style={{ width: size, height: size }}>
        <View style={{ position: "absolute", top: 0, start: 0 }}>
          <BotAvatar color={first.avatar} identity={first.id} size={face} />
        </View>
        <View
          style={{
            position: "absolute",
            bottom: 0,
            end: 0,
            borderRadius: 999,
            borderWidth: 2,
            borderColor: tokens.card,
          }}
        >
          <BotAvatar color={second.avatar} identity={second.id} size={face - 4} />
        </View>
      </View>
    );
  };

  // A team card's member faces, then "+N" for the rest; the count is read out instead.
  const faceStack = (team: KryptonPreset) => {
    const count = team.members?.length ?? 0;
    if (!count) return null;
    const faces = teamFaces(team, TEAM_FACES);
    return (
      <View
        testID={`preset-${team.id}-stack`}
        accessible
        accessibilityLabel={t("Bots in this team ({count})", { count })}
        style={{ flexDirection: "row", alignItems: "center", marginTop: 8 }}
      >
        {faces.map((member, index) => (
          <View
            key={member.id}
            style={{
              marginStart: index ? -6 : 0,
              borderRadius: 999,
              borderWidth: 2,
              borderColor: tokens.card,
            }}
          >
            <BotAvatar color={member.avatar} identity={member.id} size={20} />
          </View>
        ))}
        {count > faces.length ? (
          <View
            style={{
              marginStart: -6,
              minWidth: 24,
              height: 24,
              paddingHorizontal: 4,
              borderRadius: 999,
              borderWidth: 2,
              borderColor: tokens.card,
              backgroundColor: tokens.muted,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: tokens.mutedForeground, fontSize: 10, fontWeight: "600" }}>
              +{count - faces.length}
            </Text>
          </View>
        ) : null}
      </View>
    );
  };

  const newBadge = (
    <View
      style={{
        borderWidth: 1,
        borderColor: tokens.border,
        borderRadius: 999,
        paddingHorizontal: 7,
        paddingVertical: 1,
      }}
    >
      <Text style={{ color: tokens.foreground, fontSize: 10, fontWeight: "600" }}>
        {t("New").toLocaleUpperCase()}
      </Text>
    </View>
  );

  const card = (preset: KryptonPreset, width: number | `${number}%`) => (
    <View
      key={preset.id}
      testID={`preset-${preset.id}`}
      style={{
        width,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: tokens.border,
        backgroundColor: tokens.card,
        padding: 12,
      }}
    >
      <Pressable accessibilityRole="button" onPress={() => setDetails(preset)}>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          {avatar(preset)}
          {preset.isNew ? newBadge : null}
        </View>
        <Text
          numberOfLines={1}
          style={{ marginTop: 10, color: tokens.foreground, fontSize: 15, fontWeight: "600" }}
        >
          {t(preset.name)}
        </Text>
        <Text
          numberOfLines={2}
          style={{ marginTop: 2, minHeight: 34, color: tokens.mutedForeground, fontSize: 13 }}
        >
          {t(preset.description)}
        </Text>
        {faceStack(preset)}
      </Pressable>
      <View style={{ marginTop: 10, alignItems: "flex-end" }}>{action(preset)}</View>
    </View>
  );

  if (details) {
    const lists: Array<[string, readonly string[]]> = [
      [t("Skills"), details.skills],
      [t("Apps"), presetAppNames(details)],
      [t("Routines"), details.routines],
    ];
    return (
      <>
        <Stack.Screen
          options={{
            title: t(details.name),
            ...cancelHeaderOptions(t("Back"), () => setDetails(null)),
          }}
        />
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          style={[{ flex: 1, backgroundColor: tokens.background }, sideInsets]}
          contentContainerStyle={{ padding: 20, gap: 18 }}
          testID="preset-details"
        >
          <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
            {avatar(details, 52)}
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ color: tokens.foreground, fontSize: 18, fontWeight: "600" }}>
                  {t(details.name)}
                </Text>
                {details.isNew ? newBadge : null}
              </View>
              <Text style={{ color: tokens.mutedForeground, fontSize: 14 }}>
                {t(details.description)}
              </Text>
            </View>
          </View>
          <View style={{ gap: 6 }}>
            <Text style={{ color: tokens.foreground, fontSize: 14, fontWeight: "600" }}>
              {t("Instructions")}
            </Text>
            <Text
              style={{
                color: tokens.mutedForeground,
                fontSize: 14,
                lineHeight: 20,
                backgroundColor: native.fill,
                borderRadius: 12,
                padding: 12,
              }}
            >
              {details.instructions}
            </Text>
          </View>
          {details.members ? (
            <View style={{ gap: 8 }}>
              <Text style={{ color: tokens.foreground, fontSize: 14, fontWeight: "600" }}>
                {t("Bots in this team ({count})", { count: details.members.length })}
              </Text>
              <View testID="team-members" style={{ gap: 8 }}>
                {details.members.map((member) => {
                  const done = created(member);
                  const sent = requested(member);
                  return (
                    <View
                      key={member.id}
                      testID={`team-member-${member.id}`}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                        borderWidth: 1,
                        borderColor: done || sent ? tokens.primary : tokens.border,
                        backgroundColor: tokens.card,
                        borderRadius: 12,
                        padding: 10,
                      }}
                    >
                      <BotAvatar color={member.avatar} identity={member.id} size={32} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          numberOfLines={1}
                          style={{ color: tokens.foreground, fontSize: 14, fontWeight: "600" }}
                        >
                          {presetLabel(member, t)}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={{ color: tokens.mutedForeground, fontSize: 12 }}
                        >
                          {t(member.description)}
                        </Text>
                      </View>
                      {done || sent ? (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                          <NativeSymbol
                            ios={done ? "checkmark.circle.fill" : "clock"}
                            android={done ? "checkmark-circle" : "time-outline"}
                            size={14}
                          />
                          <Text style={{ color: tokens.mutedForeground, fontSize: 12 }}>
                            {done ? t("Created") : t("Sent to Chief")}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </View>
          ) : null}
          {lists.map(([label, items]) =>
            items.length ? (
              <View key={label} style={{ gap: 6 }}>
                <Text style={{ color: tokens.foreground, fontSize: 14, fontWeight: "600" }}>
                  {label}
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {items.map((item) => (
                    <Text
                      key={item}
                      style={{
                        color: tokens.foreground,
                        fontSize: 13,
                        borderWidth: 1,
                        borderColor: tokens.border,
                        borderRadius: 999,
                        paddingHorizontal: 10,
                        paddingVertical: 3,
                      }}
                    >
                      {item}
                    </Text>
                  ))}
                </View>
              </View>
            ) : null,
          )}
          {isChiefPreset(details) ? null : (
            <View
              style={{
                flexDirection: "row",
                gap: 8,
                borderWidth: 1,
                borderColor: tokens.border,
                borderRadius: 12,
                padding: 12,
              }}
            >
              <NativeSymbol ios="sparkles" android="sparkles-outline" size={16} />
              <Text style={{ flex: 1, color: tokens.mutedForeground, fontSize: 13 }}>
                {details.members
                  ? t(
                      "Chief will pick the best model and effort for your connections and create every bot in this team, filed together in its own sidebar section.",
                    )
                  : t(
                      "Chief will pick the best model and effort for your connections and create this bot.",
                    )}
              </Text>
            </View>
          )}
          {error ? <Text style={{ color: tokens.destructive }}>{error}</Text> : null}
          <View style={{ alignItems: "stretch" }}>{action(details, true)}</View>
        </ScrollView>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={cancelHeaderOptions(t("Close"), () => router.back())} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        style={[{ flex: 1, backgroundColor: tokens.background }, sideInsets]}
        contentContainerStyle={{ paddingVertical: 16, gap: 14 }}
      >
        <Text style={{ marginHorizontal: 20, color: tokens.mutedForeground, fontSize: 14 }}>
          {t("Pick a bot. Chief sets it up with the best model and effort for your connections.")}
        </Text>
        <TextInput
          testID="marketplace-search"
          value={query}
          onChangeText={setQuery}
          placeholder={t("Search bots, skills or apps")}
          placeholderTextColor={tokens.mutedForeground}
          returnKeyType="search"
          clearButtonMode="while-editing"
          accessibilityLabel={t("Search bots")}
          style={{
            marginHorizontal: 20,
            backgroundColor: native.fill,
            borderRadius: 11,
            paddingHorizontal: 14,
            paddingVertical: 11,
            color: tokens.foreground,
            fontSize: 16,
          }}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
        >
          {chips.map((chip) => {
            const selected = category === chip.id;
            return (
              <Pressable
                key={chip.id ?? "all"}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => setCategory(chip.id)}
                style={{
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: selected ? tokens.primary : tokens.border,
                  backgroundColor: selected ? tokens.primary : "transparent",
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                }}
              >
                <Text
                  style={{
                    color: selected ? tokens.primaryForeground : tokens.foreground,
                    fontSize: 13,
                  }}
                >
                  {chip.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <View
          style={{
            marginHorizontal: 20,
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>
            {shown.length === 1 ? t("1 bot") : t("{count} bots", { count: shown.length })}
          </Text>
          {shown.length > 1 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              testID="marketplace-show-all"
              onPress={() => setExpanded((value) => !value)}
              hitSlop={8}
            >
              <Text style={{ color: tokens.foreground, fontSize: 14, fontWeight: "600" }}>
                {expanded ? t("Show less") : t("Show all")}
              </Text>
            </Pressable>
          ) : null}
        </View>
        {error ? (
          <Text style={{ marginHorizontal: 20, color: tokens.destructive }}>{error}</Text>
        ) : null}
        {shown.length === 0 ? (
          <Text
            style={{
              marginHorizontal: 20,
              textAlign: "center",
              color: tokens.mutedForeground,
              padding: 24,
            }}
          >
            {t("No bots match. Ask Chief to build a custom one.")}
          </Text>
        ) : expanded ? (
          <View
            testID="preset-grid"
            style={{ marginHorizontal: 20, flexDirection: "row", flexWrap: "wrap", gap: GAP }}
          >
            {shown.map((preset) => card(preset, "48.5%"))}
          </View>
        ) : (
          <FlatList
            testID="preset-row"
            horizontal
            data={shown}
            keyExtractor={(preset) => preset.id}
            renderItem={({ item }) => card(item, CARD_WIDTH)}
            showsHorizontalScrollIndicator={false}
            snapToInterval={CARD_WIDTH + GAP}
            decelerationRate="fast"
            contentContainerStyle={{ paddingHorizontal: 20, gap: GAP }}
          />
        )}
      </ScrollView>
    </>
  );
}
