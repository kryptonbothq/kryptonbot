import { ChatMarkdown } from "@krypton/chat-ui/native";
import type { ThreadMessage } from "@krypton/contracts";
import type { PeerPageState, PeerReplyState } from "@krypton/core";
import {
  botNameColor,
  displayName,
  keyedPeerMessages,
  newestPageCards,
  newestPeerSeq,
  peerMessagesWith,
  peerReplyState,
  peerWorkingMinutes,
  productTextLines,
  timeSeparatorIds,
  withNewerPeerMessages,
  withOlderPeerPage,
} from "@krypton/core";
import { typeScale } from "@krypton/ui-tokens";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollViewInstance } from "react-native";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { InlineImageAttachment } from "../components/media/inline-image-attachment";
import { GlassSurface } from "../components/native/glass-surface";
import { glassHeaderOptions } from "../components/native/glass-title";
import { NativeActionButton } from "../components/native/native-action-button";
import { SheetCloseButton } from "../components/native/sheet-close-button";
import { TimeSeparator } from "../components/thread/time-separator";
import { rpc } from "../lib/api/api";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { openMobileArtifact } from "../lib/artifacts/artifact-open";
import { formatActivityRelativeTime } from "../lib/inbox/activity";
import { useFloatingHeaderInset } from "../lib/layout/floating-header";
import { useSideInsets } from "../lib/layout/side-insets";
import { isInlineImageBlock } from "../lib/messages/inline-image";
import { native, useResolvedAppearance, useThemedStyles } from "../lib/native/native";
import { HEADER_CONTROL_SIZE, iosAtLeast } from "../lib/native/native-controls";
import { NewestPageCards, PageCard } from "../lib/pages/page-card";
import { useChatOnScreen } from "../lib/pages/page-card-detail";
import { useAppForeground } from "../lib/platform/app-foreground";

/** How often an open exchange re-checks for new messages and who is replying (matches web). */
const PEER_LIVE_POLL_MS = 4_000;
const NEAR_END_PX = 80;
/** Within this distance of the top, the page before the loaded ones is fetched. */
const LOAD_OLDER_PX = 240;

type PeerPage = PeerPageState<ThreadMessage>;

/** View-only bot-to-bot exchange, opened from a Messaged / Message from chip in a bot's chat. */
export default function PeerChat() {
  useChatOnScreen();
  const router = useRouter();
  const close = () => router.back();
  const headerInset = useFloatingHeaderInset();
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const colorScheme = useResolvedAppearance();
  const tokens = mobileTokens();
  const foreground = useAppForeground();
  const params = useLocalSearchParams<{
    botId?: string;
    botName?: string;
    peerBotId?: string;
    peerBotName?: string;
    botColor?: string;
    peerBotColor?: string;
  }>();
  const botTint = botNameColor(params.botColor, tokens);
  const peerTint = botNameColor(params.peerBotColor, tokens);
  const botId = params.botId ?? "";
  const peerBotId = params.peerBotId ?? "";
  const botName = displayName(params.botName, t`Bot`);
  const [state, setState] = useState<
    { kind: "loading" } | { kind: "failed" } | { kind: "ready"; page: PeerPage }
  >({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [typing, setTyping] = useState<PeerReplyState | null>(null);
  const [now, setNow] = useState(() => new Date());
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    if (!botId || !peerBotId) return;
    const abort = new AbortController();
    setState({ kind: "loading" });
    // Only the newest page; older ones load as the reader scrolls up.
    void rpc("threads/peerMessages", { botId, peerBotId }, { signal: abort.signal })
      .then((page) => {
        if (abort.signal.aborted) return;
        setState({
          kind: "ready",
          page: { messages: page.messages, olderCursor: page.olderCursor, total: page.total ?? 0 },
        });
      })
      .catch(() => {
        if (!abort.signal.aborted) setState({ kind: "failed" });
      });
    return () => abort.abort();
  }, [botId, peerBotId, attempt]);

  const page = state.kind === "ready" ? state.page : null;
  const exchange = page ? peerMessagesWith(page.messages, peerBotId) : [];
  const last = exchange.at(-1);
  const newestPages = newestPageCards(
    (page?.messages ?? []).map((message) => ({
      id: message.id,
      blocks: message.blocks ?? [],
    })),
  );
  const peerName = displayName(last?.peerBotName ?? params.peerBotName, t`Bot`);
  const olderCursor = page?.olderCursor ?? null;
  const newestSeq = page ? newestPeerSeq(page) : undefined;
  // Whoever the newest message went to is the one who would be replying.
  const replyingBotId = last ? (last.direction === "sent" ? peerBotId : botId) : null;
  const ready = state.kind === "ready";

  // Live while on screen: fetch only what arrived after the newest row and check whether the
  // recipient is replying.
  const newestSeqRef = useRef(newestSeq);
  newestSeqRef.current = newestSeq;
  useEffect(() => {
    if (!ready || !foreground || !botId) return;
    const abort = new AbortController();
    const tick = async () => {
      const after = newestSeqRef.current;
      try {
        const [newer, replying] = await Promise.all([
          rpc(
            "threads/peerMessages",
            after === undefined ? { botId, peerBotId } : { botId, peerBotId, after },
            { signal: abort.signal },
          ),
          replyingBotId
            ? // Typing is a hint: a failed check must not stop new messages arriving.
              rpc("threads/get", { botId: replyingBotId }, { signal: abort.signal }).catch(
                () => null,
              )
            : null,
        ]);
        if (abort.signal.aborted) return;
        setState((previous) => {
          if (previous.kind !== "ready") return previous;
          // An exchange that was empty has no cursor yet; its first page replaces it whole.
          if (after === undefined) {
            return newer.messages.length
              ? {
                  kind: "ready",
                  page: {
                    messages: newer.messages,
                    olderCursor: newer.olderCursor,
                    total: newer.total ?? 0,
                  },
                }
              : previous;
          }
          const next = withNewerPeerMessages(previous.page, newer.messages, peerBotId);
          return next === previous.page ? previous : { kind: "ready", page: next };
        });
        const runs = replying ? (replying.activeRuns ?? (replying.run ? [replying.run] : [])) : [];
        setTyping(peerReplyState(runs));
      } catch {
        // The next tick retries; the transcript already on screen stays.
      }
      setNow(new Date());
    };
    void tick();
    const timer = setInterval(() => void tick(), PEER_LIVE_POLL_MS);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [ready, foreground, botId, peerBotId, replyingBotId]);

  // Open on the newest message (hidden until positioned, so it never flashes the top) and
  // follow new ones only while the reader is at the end.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const stuckToEnd = useRef(true);
  const offsetY = useRef(0);
  /** Set while the Back to latest animated scroll runs: the offset it last reached. */
  const followingFrom = useRef<number | null>(null);
  const [positioned, setPositioned] = useState(false);
  const [unseen, setUnseen] = useState(0);
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const messages = keyedPeerMessages(exchange);
  const count = messages.length;
  const newestId = messages.at(-1)?.id;
  const seenNewestId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!stuckToEnd.current && seenNewestId.current && newestId !== seenNewestId.current) {
      // Older pages land above the previous newest row, so only rows after it are new.
      const previous = messages.findIndex((item) => item.id === seenNewestId.current);
      const arrived = previous === -1 ? 0 : messages.length - 1 - previous;
      if (arrived > 0) setUnseen((value) => value + arrived);
    }
    seenNewestId.current = newestId;
  }, [newestId]);

  // Older pages: fetched near the top; maintainVisibleContentPosition keeps the reader's place.
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);
  const loadingOlderRef = useRef(false);
  const loadOlder = async () => {
    if (olderCursor === null || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setOlderFailed(false);
    try {
      const older = await rpc("threads/peerMessages", {
        botId,
        peerBotId,
        before: olderCursor,
      });
      setState((previous) =>
        previous.kind === "ready"
          ? { kind: "ready", page: withOlderPeerPage(previous.page, older) }
          : previous,
      );
    } catch {
      setOlderFailed(true);
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  };
  const onContentSizeChange = () => {
    if (!stuckToEnd.current) return;
    scrollRef.current?.scrollToEnd({ animated: false });
    if (!positioned) requestAnimationFrame(() => setPositioned(true));
  };
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const atEnd = contentSize.height - contentOffset.y - layoutMeasurement.height < NEAR_END_PX;
    offsetY.current = contentOffset.y;
    // The Back to latest animation passes through "away" offsets; ignore them so the pill does
    // not flash back. Scrolling up ends it.
    const from = followingFrom.current;
    if (from !== null && !atEnd && contentOffset.y >= from) {
      followingFrom.current = contentOffset.y;
      return;
    }
    followingFrom.current = null;
    stuckToEnd.current = atEnd;
    setAwayFromEnd(!atEnd);
    if (atEnd && unseen) setUnseen(0);
    if (positioned && contentOffset.y < LOAD_OLDER_PX && !olderFailed) void loadOlder();
  };

  const separatorIds = timeSeparatorIds(messages);
  const typingName = replyingBotId === botId ? botName : peerName;
  const workingLabel = (reply: PeerReplyState) => {
    const minutes = peerWorkingMinutes(reply.since, now);
    return minutes === null
      ? t`${ph({ name: typingName })} is working on it`
      : t`${ph({ name: typingName })} is working on it · ${minutes}m`;
  };
  return (
    <View style={[styles.screen, sideInsets]}>
      <Stack.Screen
        options={{
          ...glassHeaderOptions(`${botName} ⇄ ${peerName}`),
          headerBackVisible: false,
          headerTitleAlign: "center",
          // Keep the SwiftUI button in the title row. A standalone bar item moves to the Duo side rail.
          headerLeft: () =>
            iosAtLeast(26) ? (
              <NativeActionButton
                accessibilityLabel={t`Close`}
                icon={{ ios: "xmark", android: "close" }}
                prominence="quiet"
                style={{ minWidth: 40, minHeight: HEADER_CONTROL_SIZE }}
                onPress={close}
              />
            ) : (
              <SheetCloseButton onPress={close} />
            ),
          headerTitle: () => (
            <GlassSurface style={styles.headerPill} fallbackStyle={styles.headerPillFallback}>
              <Text numberOfLines={1} style={[styles.name, { color: botTint }]}>
                {botName}
              </Text>
              <Text style={styles.muted}>⇄</Text>
              <Text numberOfLines={1} style={[styles.name, { color: peerTint }]}>
                {peerName}
              </Text>
            </GlassSurface>
          ),
        }}
      />
      <ScrollView
        ref={scrollRef}
        style={[styles.screen, { opacity: !ready || positioned || count === 0 ? 1 : 0 }]}
        contentContainerStyle={[styles.content, { paddingTop: headerInset + 16 }]}
        contentInsetAdjustmentBehavior="never"
        onContentSizeChange={onContentSizeChange}
        onScroll={onScroll}
        scrollEventThrottle={64}
        // Index 0 is the older-pages status row; anchoring on it would let prepends push the reader down.
        maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
      >
        {ready && count > 0 ? (
          olderCursor !== null ? (
            <View style={styles.olderStatus}>
              {olderFailed ? (
                <Pressable accessibilityRole="button" onPress={() => void loadOlder()} hitSlop={8}>
                  <Text style={styles.retry}>{t`Could not load older messages. Try again`}</Text>
                </Pressable>
              ) : (
                <>
                  {loadingOlder ? (
                    <ActivityIndicator size="small" color={tokens.mutedForeground} />
                  ) : null}
                  <Text style={styles.olderText}>{t`Loading older messages…`}</Text>
                </>
              )}
            </View>
          ) : (
            <Text style={[styles.olderText, styles.olderStatus]}>{t`Start of conversation`}</Text>
          )
        ) : null}
        {state.kind === "loading" ? (
          <View style={styles.center}>
            <ActivityIndicator color={tokens.mutedForeground} />
          </View>
        ) : state.kind === "failed" ? (
          <View style={styles.center}>
            <Text style={styles.muted}>{t`Could not load this chat.`}</Text>
            <Pressable accessibilityRole="button" onPress={retry} hitSlop={8}>
              <Text style={styles.retry}>{t`Try again`}</Text>
            </Pressable>
          </View>
        ) : !messages.length ? (
          <View style={styles.center}>
            <Text style={styles.muted}>{t`No messages yet`}</Text>
          </View>
        ) : (
          messages.map((item, index) => {
            const sent = item.direction === "sent";
            const latest = index === messages.length - 1;
            const hasInlineImages = item.blocks?.some(isInlineImageBlock);
            const bubbleStyle = [styles.bubble, sent && styles.sentBubble];
            return (
              <Fragment key={item.id}>
                {separatorIds.has(item.id) ? <TimeSeparator createdAt={item.createdAt} /> : null}
                <View
                  style={[
                    styles.message,
                    item.blocks?.some((block) => block.kind === "page") && { width: "85%" },
                    sent ? styles.sent : styles.received,
                    hasInlineImages ? { gap: 8 } : bubbleStyle,
                  ]}
                >
                  <View style={hasInlineImages ? bubbleStyle : undefined}>
                    <Text
                      style={[
                        styles.speaker,
                        {
                          color: sent ? botTint : peerTint,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {sent ? botName : peerName}
                    </Text>
                    <ChatMarkdown palette={tokens} colorScheme={colorScheme}>
                      {item.text}
                    </ChatMarkdown>
                  </View>
                  {item.blocks?.map((block, blockIndex) => {
                    if (block.kind === "page")
                      return (
                        <NewestPageCards.Provider key={blockIndex} value={newestPages}>
                          <PageCard block={block} messageId={item.messageId} />
                        </NewestPageCards.Provider>
                      );
                    if (block.kind === "chart")
                      return (
                        <Text
                          key={blockIndex}
                          style={styles.muted}
                        >{`[chart: ${block.name}]`}</Text>
                      );
                    if (block.kind === "products")
                      return (
                        <Text key={blockIndex} style={styles.muted}>
                          {productTextLines(block).join("\n")}
                        </Text>
                      );
                    if (block.kind !== "file" && block.kind !== "image") return null;
                    if (isInlineImageBlock(block))
                      return (
                        <InlineImageAttachment
                          key={blockIndex}
                          threadTarget={{ botId }}
                          artifactId={block.artifactId}
                          name={block.name}
                          mimeType={block.mimeType}
                          labelColor={tokens.foreground}
                          onOpen={() =>
                            router.push({
                              pathname: "/image",
                              params: {
                                botId,
                                artifactId: block.artifactId,
                                name: block.name,
                                mimeType: block.mimeType,
                              },
                            })
                          }
                        />
                      );
                    return (
                      <View key={blockIndex} style={hasInlineImages ? bubbleStyle : undefined}>
                        <NativeActionButton
                          label={block.name}
                          prominence="plain"
                          onPress={() =>
                            void openMobileArtifact(
                              { botId },
                              block.artifactId,
                              block.name,
                              block.mimeType,
                            ).catch((error) =>
                              Alert.alert(t`Could not open file`, errorText(error, t`Try again.`)),
                            )
                          }
                        />
                      </View>
                    );
                  })}
                </View>
                <Text style={[styles.time, sent ? styles.timeSent : null]}>
                  {latest ? `${t`Latest`} · ` : ""}
                  {formatActivityRelativeTime(item.createdAt, now)}
                </Text>
              </Fragment>
            );
          })
        )}
        {ready && typing ? (
          <View
            accessibilityRole="text"
            accessibilityLiveRegion="polite"
            style={[
              styles.typing,
              replyingBotId === botId ? styles.sent : styles.received,
              replyingBotId === botId ? styles.sentBubble : null,
            ]}
          >
            <Text style={styles.speaker}>{workingLabel(typing)}</Text>
            {typing.waiting > 0 ? (
              <Text style={styles.time}>
                {typing.waiting === 1
                  ? t`1 more message waiting`
                  : t`${ph({ count: typing.waiting })} more messages waiting`}
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
      {unseen > 0 || awayFromEnd ? (
        <Pressable
          accessibilityRole="button"
          style={styles.pill}
          onPress={() => {
            stuckToEnd.current = true;
            followingFrom.current = offsetY.current;
            setUnseen(0);
            setAwayFromEnd(false);
            scrollRef.current?.scrollToEnd({ animated: true });
          }}
        >
          <Text style={styles.pillText}>
            {unseen === 1
              ? t`1 new message ↓`
              : unseen > 1
                ? t`${ph({ count: unseen })} new messages ↓`
                : t`Back to latest ↓`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    headerPill: {
      alignSelf: "center",
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 16,
      // Match the native glass around the leading toolbar button.
      ...(iosAtLeast(26)
        ? { height: iosAtLeast(27) ? 48 : HEADER_CONTROL_SIZE }
        : { paddingVertical: 8 }),
    },
    headerPillFallback: { borderRadius: 24, backgroundColor: tokens.muted },
    name: { ...typeScale.footnote, fontWeight: "600", flexShrink: 1 },
    screen: { flex: 1, backgroundColor: native.page },
    content: { flexGrow: 1, paddingHorizontal: 16, paddingVertical: 16, gap: 4 },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
    muted: { color: tokens.mutedForeground, ...typeScale.body, textAlign: "center" },
    retry: { color: tokens.link, ...typeScale.body },
    message: { maxWidth: "85%" },
    bubble: {
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingVertical: 9,
      backgroundColor: tokens.muted,
    },
    sent: { alignSelf: "flex-end" },
    sentBubble: { backgroundColor: tokens.accent },
    received: { alignSelf: "flex-start" },
    speaker: { color: tokens.mutedForeground, ...typeScale.footnote, marginBottom: 4 },
    time: {
      color: tokens.faintForeground,
      ...typeScale.caption,
      alignSelf: "flex-start",
      marginHorizontal: 6,
      marginBottom: 8,
    },
    timeSent: { alignSelf: "flex-end" },
    olderStatus: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 8,
    },
    olderText: { color: tokens.mutedForeground, ...typeScale.footnote, textAlign: "center" },
    typing: {
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingTop: 9,
      paddingBottom: 5,
      backgroundColor: tokens.muted,
    },
    pill: {
      position: "absolute",
      bottom: 24,
      alignSelf: "center",
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: tokens.accent,
    },
    pillText: { color: tokens.foreground, ...typeScale.footnote },
  });
}
