// Krypton fork, October 2026: the chat's context ring for the app. A small ring at the end edge
// of the chat's header (top-right; top-left in RTL) fills with how much of the model's context
// window this chat used at its latest answer; tapping it opens a bottom sheet with this chat's
// tokens, the limits of the connection that served it and the chat's quick settings (model with
// search, thinking, computer, reading aloud). The fill is never guessed.
import type { Bot, SubscriptionUsage, ThinkingLevel, ThreadContextUsage } from "@krypton/contracts";
import type { ChatContextTone, ChatContextView, ChatLimits } from "@krypton/core";
import { chatContextView, formatTokenCount, modelOptionKey } from "@krypton/core";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { rpc } from "../lib/api/api";
import { chatModelPickerChoices, chatModelSelection } from "../lib/models/chat-model";
import type { ChatProvider } from "../lib/chat-provider";
import { chatProvider } from "../lib/chat-provider";
import { useI18n } from "../lib/i18n/i18n";
import { limitsRoute } from "../lib/limits-route";
import type { MobileMe, MobileModel, MobileModelCredential } from "../lib/api/mobile-types";
import { useMobileTokens } from "../lib/native/native";
import { thinkingLevelLabel } from "@krypton/i18n/thinking-level";
import { errorText } from "../lib/api/user-error";
import { ComputerModePicker } from "./computers/computer-mode-picker";
import { KryptonUsageBar, kryptonUsageTone } from "./krypton-usage-bar";
import { MenuPicker } from "./ui/menu-picker";
import { NativeSwitch } from "./native/native-switch";
import { NativeSymbol } from "./native/native-symbol";
import { RunErrorSheetContainer } from "./cards/run-error-sheet-container";
import { SheetCloseButton } from "./native/sheet-close-button";

export type ContextRingTarget = { botId: string } | { groupId: string };
type Translate = (message: string, values?: Record<string, string | number>) => string;

const RING = 26;
const STROKE = 3;
const RADIUS = (RING - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  "openai-codex": "ChatGPT",
  openrouter: "OpenRouter",
  google: "Google",
  mistral: "Mistral",
  groq: "Groq",
  deepseek: "DeepSeek",
  xai: "xAI",
};

type ModelMeta = { me: MobileMe; catalog: MobileModel[]; credentials: MobileModelCredential[] };

/** The chat's latest usage plus the catalog and connections that size it. Refreshes per run. */
function useChatContext(target: ContextRingTarget, working: boolean) {
  const [usage, setUsage] = useState<ThreadContextUsage | undefined>();
  const [meta, setMeta] = useState<ModelMeta | null>(null);
  const key = JSON.stringify(target);
  useEffect(() => {
    if (working) return;
    let live = true;
    rpc("threads/contextUsage", JSON.parse(key) as ContextRingTarget)
      .then((next) => live && setUsage(next))
      .catch(() => live && setUsage(null));
    return () => {
      live = false;
    };
  }, [key, working]);
  const reloadMeta = () =>
    Promise.all([rpc("me"), rpc("models/list"), rpc("models/credentials")])
      .then(([me, catalog, credentials]) => setMeta({ me, catalog, credentials }))
      .catch(() => undefined);
  useEffect(() => {
    void reloadMeta();
  }, []);
  return {
    view: chatContextView(usage, meta?.catalog, meta?.credentials),
    usage,
    meta,
    reloadMeta,
  };
}

export function ContextRingGlyph({ percent, tone }: { percent: number; tone: ChatContextTone }) {
  const tokens = useMobileTokens();
  const color =
    tone === "critical"
      ? tokens.destructive
      : tone === "warning"
        ? tokens.warning
        : tokens.mutedForeground;
  const filled = Math.min(100, Math.max(0, percent));
  return (
    <Svg width={RING} height={RING} style={{ transform: [{ rotate: "-90deg" }] }}>
      <Circle
        cx={RING / 2}
        cy={RING / 2}
        r={RADIUS}
        stroke={color}
        strokeOpacity={0.22}
        strokeWidth={STROKE}
        fill="none"
      />
      {filled > 0 ? (
        <Circle
          cx={RING / 2}
          cy={RING / 2}
          r={RADIUS}
          stroke={color}
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={`${CIRCUMFERENCE}`}
          strokeDashoffset={CIRCUMFERENCE * (1 - filled / 100)}
          fill="none"
        />
      ) : null}
    </Svg>
  );
}

function SectionTitle({ children }: { children: string }) {
  const tokens = useMobileTokens();
  return (
    <Text
      accessibilityRole="header"
      style={{ color: tokens.mutedForeground, fontSize: 13, fontWeight: "600", marginBottom: 4 }}
    >
      {children}
    </Text>
  );
}

function resetText(resetsAt: string | null | undefined, t: Translate, locale: string) {
  const date = resetsAt ? new Date(resetsAt) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  const when = date.toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return t("Resets {date}", { date: when });
}

function percentBar(label: string, percent: number, t: Translate, detail: string | null) {
  const ratio = Math.min(1, Math.max(0, percent / 100));
  return (
    <KryptonUsageBar
      compact
      label={label}
      value={t("{percent}% used", { percent: Math.round(percent) })}
      detail={detail}
      ratio={ratio}
      tone={kryptonUsageTone(ratio)}
    />
  );
}

/** "Your limits" for the connection that served the chat. */
function LimitsSection({ view }: { view: ChatContextView | null }) {
  const { t, locale } = useI18n();
  const tokens = useMobileTokens();
  const limits = view?.limits;
  const [plan, setPlan] = useState<SubscriptionUsage | null | undefined>();
  const credentialId = limits?.kind === "subscription" ? limits.credentialId : null;
  useEffect(() => {
    if (!credentialId) return;
    rpc("models/subscriptionUsage", { credentialId })
      .then(setPlan)
      .catch(() => setPlan(null));
  }, [credentialId]);
  const note = (text: string, color = tokens.mutedForeground) => (
    <Text style={{ color, fontSize: 14, paddingHorizontal: 16, paddingVertical: 6 }}>{text}</Text>
  );
  if (!limits || limits.kind === "included") return null;
  if (limits.kind === "subscription") {
    if (plan === undefined) return null;
    if (plan?.state === "expired")
      return note(t("This sign-in needs to be connected again."), tokens.destructive);
    if (plan?.state !== "ok" || (!plan.fiveHour && !plan.weekly))
      return note(t("Usage unavailable right now"));
    return (
      <View>
        {plan.fiveHour
          ? percentBar(
              t("5-hour"),
              plan.fiveHour.usedPercent,
              t,
              resetText(plan.fiveHour.resetsAt, t, locale),
            )
          : null}
        {plan.weekly
          ? percentBar(
              t("Weekly"),
              plan.weekly.usedPercent,
              t,
              resetText(plan.weekly.resetsAt, t, locale),
            )
          : null}
      </View>
    );
  }
  const name = PROVIDER_NAMES[limits.provider] ?? limits.provider;
  return (
    <View>
      {note(t("Limits are managed by {name}.", { name }))}
      {limits.url ? (
        <Pressable
          accessibilityRole="link"
          onPress={() => void Linking.openURL(limits.url!)}
          style={{ paddingHorizontal: 16, paddingVertical: 8 }}
        >
          <Text style={{ color: tokens.primary, fontSize: 14 }}>
            {t("Open {name} usage", { name })}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Model, thinking, computer and reading aloud; each change saves at once. */
function QuickSettings({
  botId,
  meta,
  provider,
  onBotCredential,
  onOpenModel,
  onOpenProvider,
  onOpenAll,
}: {
  botId: string;
  meta: ModelMeta | null;
  /** Where the chat runs now, for the Provider row; null hides it. */
  provider: ChatProvider | null;
  /** Reports the bot's own connection, which the ring needs to know where "See all" goes. */
  onBotCredential: (credentialId: string | null) => void;
  onOpenModel: (selectedKey: string) => void;
  onOpenProvider: (focusId: string) => void;
  onOpenAll: () => void;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const [bot, setBot] = useState<Bot | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    rpc("bots/get", { botId })
      .then(setBot)
      .catch((err) => setError(errorText(err, t("Could not load bot"))));
  }, [botId, t]);
  const botCredentialId = bot?.modelCredentialId ?? null;
  useEffect(() => onBotCredential(botCredentialId), [botCredentialId, onBotCredential]);
  if (!bot) return error ? <Text style={{ color: tokens.destructive }}>{error}</Text> : null;
  const modelKey =
    bot.modelProvider && bot.modelId
      ? modelOptionKey(bot.modelProvider, bot.modelId, bot.modelCredentialId)
      : "";
  const selection = chatModelSelection(
    meta?.me ?? null,
    meta?.catalog ?? [],
    meta?.credentials ?? [],
    modelKey,
    meta !== null,
    t,
  );
  const choices = chatModelPickerChoices(
    meta?.me ?? null,
    meta?.catalog ?? [],
    meta?.credentials ?? [],
    selection.selectedModelKey,
  );
  async function save(patch: Partial<Bot> & { computerMode?: Bot["computerMode"] }) {
    const previous = bot;
    setBot((current) => (current ? { ...current, ...patch } : current));
    setError(null);
    try {
      const { computerMode, ...rest } = patch;
      if (computerMode !== undefined && computerMode !== previous?.computerMode)
        await rpc("bots/setComputer", { botId, mode: computerMode });
      if (Object.keys(rest).length) await rpc("bots/update", { botId, ...rest });
    } catch (err) {
      setBot(previous);
      setError(errorText(err, t("Could not save bot")));
    }
  }
  return (
    <View testID="chat-quick-settings">
      <MenuPicker
        plain
        label={t("Model")}
        choices={choices}
        value={selection.selectedModelKey}
        onChange={() => undefined}
        onPress={() => onOpenModel(selection.selectedModelKey)}
      />
      {provider ? (
        <Pressable
          testID="chat-provider-row"
          accessibilityRole="button"
          accessibilityLabel={t("Open Providers: {name}", { name: provider.name })}
          onPress={() => onOpenProvider(provider.focus)}
          style={{
            minHeight: 44,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <Text style={{ color: tokens.foreground, fontSize: 14 }}>{t("Provider")}</Text>
          <View style={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text
              numberOfLines={1}
              style={{ flexShrink: 1, color: tokens.mutedForeground, fontSize: 14 }}
            >
              {provider.name}
            </Text>
            <NativeSymbol
              ios="arrow.up.forward.square"
              android="open-outline"
              size={15}
              color={tokens.mutedForeground}
            />
          </View>
        </Pressable>
      ) : null}
      {selection.thinkingOptions.length ? (
        <MenuPicker
          plain
          label={t("Thinking")}
          choices={[
            { key: "", label: t("Default") },
            ...selection.thinkingOptions.map((level) => ({
              key: level,
              label: thinkingLevelLabel(level),
            })),
          ]}
          value={bot.thinkingLevel ?? ""}
          onChange={(key) => void save({ thinkingLevel: (key || null) as ThinkingLevel | null })}
        />
      ) : null}
      <View style={{ minHeight: 44, justifyContent: "center", gap: 6, paddingVertical: 6 }}>
        <Text style={{ color: tokens.foreground, fontSize: 14 }}>{t("Computer")}</Text>
        <ComputerModePicker
          plain
          value={bot.computerMode}
          onChange={(mode) => void save({ computerMode: mode })}
        />
      </View>
      <View
        style={{
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Text style={{ color: tokens.foreground, fontSize: 14 }}>{t("Read replies aloud")}</Text>
        <NativeSwitch
          accessibilityLabel={t("Read replies aloud")}
          value={bot.autoSpeak}
          onValueChange={(value) => void save({ autoSpeak: value })}
        />
      </View>
      {error ? <Text style={{ color: tokens.destructive, fontSize: 13 }}>{error}</Text> : null}
      <Pressable
        accessibilityRole="button"
        onPress={onOpenAll}
        style={{ minHeight: 44, justifyContent: "center" }}
      >
        <Text style={{ color: tokens.primary, fontSize: 14 }}>{t("All chat settings")}</Text>
      </Pressable>
    </View>
  );
}

export function ContextRing({ target, working }: { target: ContextRingTarget; working: boolean }) {
  const { t, locale } = useI18n();
  const tokens = useMobileTokens();
  const router = useRouter();
  const { view, usage, meta, reloadMeta } = useChatContext(target, working);
  const [open, setOpen] = useState(false);
  const [botCredentialId, setBotCredentialId] = useState<string | null>(null);
  const provider = chatProvider({
    view,
    usedCredentialId: usage?.modelCredentialId,
    botCredentialId,
    credentials: meta?.credentials,
    catalog: meta?.catalog,
  });
  const botId = "botId" in target ? target.botId : null;
  if (!view && !botId) return null;
  const label = view
    ? t("Context {percent}% used", { percent: view.percent })
    : t("Chat settings and usage");
  const go = (href: Parameters<typeof router.push>[0]) => {
    setOpen(false);
    router.push(href);
  };
  const openLimits = (limits: ChatLimits | undefined, credentialId: string | null | undefined) =>
    go(limitsRoute(limits, credentialId));
  return (
    <>
      <Pressable
        testID="context-ring"
        accessibilityRole="button"
        accessibilityLabel={label}
        hitSlop={8}
        onPress={() => {
          setOpen(true);
          void reloadMeta();
        }}
        style={{
          width: 44,
          height: 44,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <ContextRingGlyph percent={view?.percent ?? 0} tone={view?.tone ?? "normal"} />
      </Pressable>
      {open ? (
        <RunErrorSheetContainer onClose={() => setOpen(false)} expanded={false} label={label}>
          <View
            accessibilityViewIsModal
            style={{ backgroundColor: tokens.background, paddingTop: 12 }}
          >
            <ScrollView nestedScrollEnabled contentContainerStyle={{ padding: 16, gap: 18 }}>
              <View style={{ alignItems: "flex-end" }}>
                <SheetCloseButton onPress={() => setOpen(false)} />
              </View>
              {view ? (
                <View>
                  <SectionTitle>{t("This chat")}</SectionTitle>
                  {percentBar(
                    t("Context"),
                    view.percent,
                    t,
                    t("{used} of {limit} tokens", {
                      used: formatTokenCount(view.usedTokens, locale),
                      limit: formatTokenCount(view.contextWindow, locale),
                    }),
                  )}
                  {view.tone !== "normal" ? (
                    <Text
                      style={{ color: tokens.mutedForeground, fontSize: 13, paddingHorizontal: 16 }}
                    >
                      {t(
                        "This chat is nearly full. Older messages are summarized automatically; clear the conversation for a fresh start.",
                      )}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              <View>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <SectionTitle>{t("Your limits")}</SectionTitle>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => openLimits(provider?.limits, provider?.focus)}
                    hitSlop={8}
                  >
                    <Text style={{ color: tokens.primary, fontSize: 14 }}>{t("See all")}</Text>
                  </Pressable>
                </View>
                <LimitsSection view={view} />
              </View>
              {botId ? (
                <View>
                  <SectionTitle>{t("Chat settings")}</SectionTitle>
                  <QuickSettings
                    botId={botId}
                    meta={meta}
                    provider={provider}
                    onBotCredential={setBotCredentialId}
                    onOpenProvider={(focus) => go(limitsRoute(undefined, focus))}
                    onOpenModel={(value) =>
                      go({ pathname: "/bot-model", params: { botId, value, save: "1" } })
                    }
                    onOpenAll={() => go({ pathname: "/bot-settings", params: { botId } })}
                  />
                </View>
              ) : null}
            </ScrollView>
          </View>
        </RunErrorSheetContainer>
      ) : null}
    </>
  );
}
