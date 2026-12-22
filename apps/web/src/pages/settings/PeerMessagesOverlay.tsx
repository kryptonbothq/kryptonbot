// Modified for the Krypton fork, October 2026: application identity and runtime namespace.

import { ChatMarkdown } from "@krypton/chat-ui/web";
import type { BotAvatarSet, ThreadMessage } from "@krypton/contracts";
import {
  botNameColor,
  keyedPeerMessages,
  newestPageCards,
  newestPeerSeq,
  type PeerPageState,
  pageCardSuperseded,
  peerMessagesWith,
  peerReplyState,
  peerWorkingMinutes,
  timeSeparatorIds,
  withNewerPeerMessages,
  withOlderPeerPage,
  resolvePersonaColorDef,
} from "@krypton/core";
import { webTokensForAppearance } from "@krypton/ui-tokens";
import {
  BotAvatar,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  Spinner,
} from "@krypton/ui-web";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, XIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArtifactFileCard } from "../../components/messages/ArtifactFileCard";
import { Notice } from "../../components/Notice";
import { PageBlockCard } from "../../components/pages/PageBlockCard";
import { WindowChrome } from "../../components/WindowChrome";
import { TRANSCRIPT_CONTENT_PADDING } from "../../lib/chat/transcript-layout";
import { transcriptIsNearEnd } from "../../lib/chat/transcript-scroll";
import { useAppTheme } from "../../lib/pages/pages";
import { desktopBridge, windowChromeKind } from "../../lib/platform/desktop";
import { useSpaceQueries } from "../../lib/query/query";
import { rpc } from "../../lib/query/rpc";
import { ArtifactImage, ChartBlockView } from "../shell/chat/message-cards";
import { ProductsBlockView } from "../shell/chat/products-block";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { TimeSeparator } from "../shell/chat/chat-context";

/** How often an open exchange re-checks for new messages and who is replying. */
export const PEER_LIVE_POLL_MS = 4_000;
const RELATIVE_TIME_TICK_MS = 30_000;
const LIVE_CURSOR_SETTLE_MS = 400;
/** Within this distance of the top, the page before the loaded ones is fetched. */
const LOAD_OLDER_THRESHOLD_PX = 240;

type PeerPage = PeerPageState<ThreadMessage>;

function exactTime(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "short" }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

/**
 * Full-screen view-only transcript of a bot-to-bot exchange.
 * Opened from a Messaged / Message from chip in the human thread.
 * Opens on the newest message, stays live while open, and shows who is replying.
 */
export function PeerMessagesOverlay({
  botId,
  botName,
  botColor,
  botAvatarSet,
  peerBotId,
  peerBotName: initialPeerBotName,
  peerBotColor,
  liveCursor,
  peerBotAvatarSet,
  onClose,
}: {
  botId: string;
  botName: string;
  botColor: string;
  botAvatarSet?: BotAvatarSet;
  peerBotId: string;
  peerBotName: string;
  peerBotColor: string;
  /** The open chat's live event cursor; each new event re-checks the exchange at once. */
  liveCursor?: number;
  peerBotAvatarSet?: BotAvatarSet;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const locale = i18n.locale || "en";
  const tokens = webTokensForAppearance(useAppTheme());
  const botTint = botNameColor(resolvePersonaColorDef(botId, botColor).hex, tokens);
  const peerTint = botNameColor(resolvePersonaColorDef(peerBotId, peerBotColor).hex, tokens);
  const chromeKind = windowChromeKind(desktopBridge()); // upstream: one chrome lookup
  const hasWindowChrome = chromeKind !== "none";
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const historyKey = useMemo(
    () => queries.threads.peerMessages.queryKey({ input: { botId, peerBotId } }),
    [queries, botId, peerBotId],
  );
  // Opens on the newest page only; older pages load on scroll and the live poll appends, so
  // the cached window is never refetched wholesale.
  const history = useQuery<PeerPage>({
    queryKey: historyKey,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async ({ signal }) => {
      const page = await rpc.threads.peerMessages({ botId, peerBotId }, { signal });
      return { messages: page.messages, olderCursor: page.olderCursor, total: page.total ?? 0 };
    },
  });
  const historyReady = history.data !== undefined || !history.isFetching;
  const historyFailed = history.data === undefined && history.isError;
  const messages = useMemo(
    () => (history.data ? peerMessagesWith(history.data.messages, peerBotId) : []),
    [history.data, peerBotId],
  );
  const last = messages.at(-1);
  const peerBotName = last?.peerBotName ?? initialPeerBotName;
  const olderCursor = history.data?.olderCursor ?? null;
  // Whoever the newest message went to is the one who would be replying.
  const replyingBotId = last ? (last.direction === "sent" ? peerBotId : botId) : null;

  // ponytail: polls one snapshot per tick while open and visible; a space-wide run stream would
  // replace this if peer run events ever reach the client.
  const live = useQuery({
    queryKey: [...historyKey, "live", replyingBotId],
    enabled: history.data !== undefined,
    refetchInterval: PEER_LIVE_POLL_MS,
    queryFn: async ({ signal }) => {
      const loaded = queryClient.getQueryData<PeerPage>(historyKey);
      const after = loaded ? newestPeerSeq(loaded) : undefined;
      const [newer, replying] = await Promise.all([
        rpc.threads.peerMessages(
          after === undefined ? { botId, peerBotId } : { botId, peerBotId, after },
          { signal },
        ),
        // Typing is a hint: a failed check (peer deleted, transient error) must not stop messages.
        replyingBotId
          ? rpc.threads.get({ botId: replyingBotId }, { signal }).catch(() => null)
          : null,
      ]);
      queryClient.setQueryData<PeerPage>(historyKey, (previous) => {
        if (!previous) return previous;
        // An exchange that was empty has no cursor yet; its first page replaces it whole.
        if (after === undefined) {
          return newer.messages.length
            ? { messages: newer.messages, olderCursor: newer.olderCursor, total: newer.total ?? 0 }
            : previous;
        }
        return withNewerPeerMessages(previous, newer.messages, peerBotId);
      });
      const runs = replying ? (replying.activeRuns ?? (replying.run ? [replying.run] : [])) : [];
      // ponytail: any working wake from another bot counts; runs carry no source bot id.
      return peerReplyState(runs);
    },
  });
  // Realtime: the open chat's stream already delivers this bot's peer messages.
  const { refetch: refetchLive } = live;
  const seenCursor = useRef(liveCursor);
  useEffect(() => {
    if (liveCursor === seenCursor.current) return;
    seenCursor.current = liveCursor;
    // A streaming run advances the cursor many times a second; settle before re-checking and
    // never cancel a check already in flight, or every progress event becomes two requests.
    const timer = setTimeout(
      () => void refetchLive({ cancelRefetch: false }),
      LIVE_CURSOR_SETTLE_MS,
    );
    return () => clearTimeout(timer);
  }, [liveCursor, refetchLive]);
  const typingBot =
    live.data && replyingBotId
      ? replyingBotId === botId
        ? { id: botId, name: botName, color: botColor }
        : { id: peerBotId, name: peerBotName, color: peerBotColor }
      : null;

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), RELATIVE_TIME_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const keyed = useMemo(() => keyedPeerMessages(messages), [messages]);
  const separatorIds = useMemo(() => timeSeparatorIds(keyed), [keyed]);
  const newestPages = useMemo(
    () => newestPageCards(keyed.map((message) => ({ id: message.id, blocks: message.blocks ?? [] }))),
    [keyed],
  );

  // Open on the newest message before the first paint, and follow new ones only while the
  // reader is at the end; otherwise count them on a pill instead of yanking the view.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stuckToEnd = useRef(true);
  // The dialog portal can mount after cached history renders: snap to the end when the transcript
  // attaches (the layout effect below only sees an element that already exists).
  const attachTranscript = useCallback((element: HTMLDivElement | null) => {
    scrollRef.current = element;
    if (element && stuckToEnd.current) element.scrollTop = element.scrollHeight;
  }, []);
  /** Set while the Back to latest smooth scroll runs: the offset it last reached. */
  const followingFrom = useRef<number | null>(null);
  const seenNewestId = useRef<string | undefined>(undefined);
  const [unseen, setUnseen] = useState(0);
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const shown = keyed.length;
  /** The whole exchange, not just the loaded window. */
  const count = Math.max(history.data?.total ?? 0, shown);
  const newestId = keyed.at(-1)?.id;
  const firstId = keyed[0]?.id;

  // Older pages: fetched near the top, prepended with the reader's position kept.
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);
  const loadingOlderRef = useRef(false);
  const distanceFromEnd = useRef<number | null>(null);
  const loadOlder = async () => {
    const loaded = queryClient.getQueryData<PeerPage>(historyKey);
    if (!loaded || loaded.olderCursor === null || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setOlderFailed(false);
    try {
      const page = await rpc.threads.peerMessages({
        botId,
        peerBotId,
        before: loaded.olderCursor,
      });
      const element = scrollRef.current;
      distanceFromEnd.current = element ? element.scrollHeight - element.scrollTop : null;
      queryClient.setQueryData<PeerPage>(historyKey, (previous) =>
        previous ? withOlderPeerPage(previous, page) : previous,
      );
    } catch {
      setOlderFailed(true);
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  };
  useLayoutEffect(() => {
    const element = scrollRef.current;
    const distance = distanceFromEnd.current;
    distanceFromEnd.current = null;
    if (element && distance !== null) element.scrollTop = element.scrollHeight - distance;
  }, [firstId]);

  const scrollToEnd = (behavior: ScrollBehavior = "auto") => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTo({ top: element.scrollHeight, behavior });
  };
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    if (stuckToEnd.current) {
      element.scrollTop = element.scrollHeight;
      setUnseen(0);
    } else if (seenNewestId.current && newestId !== seenNewestId.current) {
      // Only rows after the previous newest one count; older pages land above it.
      const previous = keyed.findIndex((entry) => entry.id === seenNewestId.current);
      const arrived = previous === -1 ? 0 : keyed.length - 1 - previous;
      if (arrived > 0) setUnseen((value) => value + arrived);
    }
    seenNewestId.current = newestId;
  }, [newestId, typingBot?.id]);
  // Markdown, code and images can grow after layout; keep the end in view while stuck to it.
  const resizeObserver = useRef<ResizeObserver | null>(null);
  const contentRef = useCallback((content: HTMLDivElement | null) => {
    resizeObserver.current?.disconnect();
    resizeObserver.current = null;
    if (!content || typeof ResizeObserver === "undefined") return;
    resizeObserver.current = new ResizeObserver(() => {
      const element = scrollRef.current;
      if (element && stuckToEnd.current) element.scrollTop = element.scrollHeight;
    });
    resizeObserver.current.observe(content);
  }, []);

  const lastAt = last?.createdAt;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-testid="peer-conversation-view"
        showCloseButton={false}
        className="inset-0 top-0 left-0 flex h-full w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-background p-0 text-foreground ring-0 sm:max-w-none md:inset-auto md:top-1/2 md:left-1/2 md:h-[min(90dvh,960px)] md:w-[min(92vw,960px)] md:-translate-x-1/2 md:-translate-y-1/2 md:overflow-hidden md:rounded-2xl md:shadow-2xl md:ring-1 md:ring-foreground/10"
      >
        {/* macOS keeps its native window controls on the physical left. */}
        <div
          dir={chromeKind === "darwin" ? "ltr" : undefined}
          className="app-drag flex items-center justify-between gap-4 border-b border-sidebar-border px-[18px] py-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {hasWindowChrome ? <WindowChrome /> : null}
            <div className="flex shrink-0 items-center -space-x-2">
              <BotAvatar avatarSet={botAvatarSet} color={botColor} identity={botId} size={30} />
              <BotAvatar
                avatarSet={peerBotAvatarSet}
                color={peerBotColor}
                identity={peerBotId}
                size={30}
              />
            </div>
            <div className="min-w-0">
              <DialogTitle className="flex min-w-0 gap-2 text-body-lg font-medium" dir="auto">
                <span className="truncate text-foreground">{botName}</span>
                <ArrowLeftRight
                  aria-hidden="true"
                  className="size-4 shrink-0 self-center text-muted-foreground"
                />
                <span className="truncate text-muted-foreground">{peerBotName}</span>
              </DialogTitle>
              <p
                data-testid="peer-conversation-summary"
                className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-body-sm text-muted-foreground"
              >
                <span
                  data-testid="peer-live-indicator"
                  className="inline-flex shrink-0 items-center gap-1"
                  title={live.isError ? t`Reconnecting…` : t`Updates appear automatically`}
                >
                  <span
                    aria-hidden="true"
                    className={`size-1.5 rounded-full ${
                      live.isError
                        ? "bg-muted-foreground"
                        : "bg-emerald-500 motion-safe:animate-pulse"
                    }`}
                  />
                  {live.isError ? <Trans>Reconnecting…</Trans> : <Trans>Live</Trans>}
                </span>
                {count > 0 ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0">
                      <Plural value={count} one="# message" other="# messages" />
                    </span>
                  </>
                ) : null}
                {lastAt ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <time
                      dateTime={lastAt}
                      title={exactTime(lastAt, locale)}
                      className="min-w-0 truncate"
                    >
                      <Trans>last message {formatRelativeTime(lastAt, now)}</Trans>
                    </time>
                  </>
                ) : null}
              </p>
            </div>
          </div>
          <DialogClose
            aria-label={t`Close`}
            render={<Button variant="ghost" size="icon" className="app-no-drag justify-self-end" />}
          >
            <XIcon />
          </DialogClose>
        </div>

        {history.data !== undefined && history.isError && !history.isFetching ? (
          <div className="px-4 pt-3">
            <Notice tone="error">
              <Trans>Could not load this chat.</Trans>{" "}
              <Button variant="link" size="xs" onClick={() => void history.refetch()}>
                <Trans>Retry now</Trans>
              </Button>
            </Notice>
          </div>
        ) : null}
        {!historyReady ? (
          <div className="grid flex-1 place-items-center px-8 text-center text-body text-muted-foreground/80">
            <Spinner aria-label={t`Loading…`} />
          </div>
        ) : historyFailed ? (
          <div className="grid flex-1 place-items-center px-8 text-center text-body text-muted-foreground/80">
            <div className="flex flex-col items-center gap-3">
              <Trans>Could not load this chat.</Trans>
              <Button variant="secondary" size="sm" onClick={() => void history.refetch()}>
                <Trans>Retry now</Trans>
              </Button>
            </div>
          </div>
        ) : shown === 0 && !typingBot ? (
          <div className="grid flex-1 place-items-center px-8 text-center text-body text-muted-foreground/80">
            <Trans>No messages with {peerBotName} yet.</Trans>
          </div>
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              ref={attachTranscript}
              data-testid="peer-conversation-transcript"
              role="log"
              aria-label={t`Messages between ${botName} and ${peerBotName}`}
              onScroll={(event) => {
                const element = event.currentTarget;
                const atEnd = transcriptIsNearEnd(element);
                // The Back to latest smooth scroll passes through "away" offsets on its way
                // down; ignore those so the button does not flash back. Scrolling up ends it.
                const from = followingFrom.current;
                if (from !== null && !atEnd && element.scrollTop >= from) {
                  followingFrom.current = element.scrollTop;
                  return;
                }
                followingFrom.current = null;
                stuckToEnd.current = atEnd;
                setAwayFromEnd(!atEnd);
                if (atEnd) setUnseen(0);
                if (element.scrollTop < LOAD_OLDER_THRESHOLD_PX && !olderFailed) void loadOlder();
              }}
              className={`rk-scroll min-h-0 flex-1 overflow-y-auto py-5 outline-none [overflow-anchor:none] md:py-6 ${TRANSCRIPT_CONTENT_PADDING}`}
            >
              <div ref={contentRef} className="flex w-full flex-col gap-2.5">
                {olderCursor !== null ? (
                  <div
                    data-testid="peer-older-status"
                    className="flex justify-center py-2 text-body-sm text-muted-foreground"
                  >
                    {olderFailed ? (
                      <span role="alert" className="flex items-center gap-2">
                        <Trans>Could not load older messages.</Trans>
                        <Button variant="link" size="xs" onClick={() => void loadOlder()}>
                          <Trans>Retry now</Trans>
                        </Button>
                      </span>
                    ) : (
                      <span role="status" className="flex items-center gap-2">
                        {loadingOlder ? <Spinner aria-hidden="true" /> : null}
                        <Trans>Loading older messages…</Trans>
                      </span>
                    )}
                  </div>
                ) : shown > 0 ? (
                  <p
                    data-testid="peer-conversation-start"
                    className="py-2 text-center text-body-sm text-muted-foreground/80"
                  >
                    <Trans>Start of conversation</Trans>
                  </p>
                ) : null}
                {keyed.map((peerMessage, index) => {
                  const sent = peerMessage.direction === "sent";
                  const latest = index === keyed.length - 1;
                  return (
                    <div
                      key={peerMessage.id}
                      data-testid="peer-message"
                      data-latest={latest || undefined}
                    >
                      {separatorIds.has(peerMessage.id) ? (
                        <TimeSeparator createdAt={peerMessage.createdAt} locale={locale} />
                      ) : null}
                      <div
                        className={`flex items-end gap-2 ${sent ? "flex-row-reverse" : "flex-row"}`}
                      >
                        <span className="shrink-0 pb-5">
                          <BotAvatar
                            color={sent ? botColor : peerBotColor}
                            identity={sent ? botId : peerBotId}
                            size={26}
                          />
                        </span>
                        <div
                          className={`flex min-w-0 max-w-[85%] flex-col md:max-w-[75%] ${
                            sent ? "items-end" : "items-start"
                          }`}
                        >
                          <div
                            className={`${peerMessage.blocks?.some((block) => block.kind === "page" || block.kind === "chart" || block.kind === "products") ? "w-[552px] " : ""}min-w-0 max-w-full rounded-2xl px-4 py-2.5 break-words ${
                              sent ? "rounded-br-md bg-accent" : "rounded-bl-md bg-muted"
                            } ${latest ? "ring-1 ring-primary/30" : ""}`}
                          >
                            <div
                              className="mb-1 text-label font-medium"
                              style={{ color: sent ? botTint : peerTint }}
                              dir="auto"
                            >
                              {sent ? botName : peerBotName}
                            </div>
                            <div
                              className="text-body-lg leading-[1.5] text-foreground/90"
                              dir="auto"
                            >
                              <ChatMarkdown>{peerMessage.text}</ChatMarkdown>
                              {peerMessage.blocks?.map((block, blockIndex) =>
                                block.kind === "image" ? (
                                  <ArtifactImage
                                    key={blockIndex}
                                    target={{ botId }}
                                    artifactId={block.artifactId}
                                    name={block.name}
                                  />
                                ) : block.kind === "file" ? (
                                  <ArtifactFileCard
                                    key={blockIndex}
                                    target={{ botId }}
                                    artifactId={block.artifactId}
                                    name={block.name}
                                    mimeType={block.mimeType}
                                    size={block.size}
                                  />
                                ) : block.kind === "chart" ? (
                                  <ChartBlockView
                                    key={blockIndex}
                                    name={block.name}
                                    spec={block.spec}
                                    data={block.data}
                                  />
                                ) : block.kind === "products" ? (
                                  <ProductsBlockView key={blockIndex} items={block.items} />
                                ) : block.kind === "page" ? (
                                  <PageBlockCard
                                    key={blockIndex}
                                    block={block}
                                    onOpen={onClose}
                                    updated={pageCardSuperseded(newestPages, peerMessage.id, block)}
                                  />
                                ) : null,
                              )}
                            </div>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 px-1 text-label text-muted-foreground">
                            {latest ? (
                              <span className="font-medium text-primary">
                                <Trans>Latest</Trans>
                              </span>
                            ) : null}
                            {latest ? <span aria-hidden="true">·</span> : null}
                            <time
                              dateTime={peerMessage.createdAt}
                              title={exactTime(peerMessage.createdAt, locale)}
                            >
                              {formatRelativeTime(peerMessage.createdAt, now)}
                            </time>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {typingBot ? (
                  <div
                    role="status"
                    data-testid="peer-typing-indicator"
                    className={`flex items-center gap-2 pt-1 ${
                      typingBot.id === botId ? "flex-row-reverse" : "flex-row"
                    }`}
                  >
                    <BotAvatar
                      color={typingBot.color}
                      identity={typingBot.id}
                      size={26}
                      status="running"
                    />
                    <div className="flex items-center gap-2 rounded-2xl bg-muted px-3.5 py-2 text-body-sm text-muted-foreground">
                      <span dir="auto">
                        <PeerWorkingLabel
                          name={typingBot.name}
                          minutes={peerWorkingMinutes(live.data?.since ?? null, now)}
                          waiting={live.data?.waiting ?? 0}
                        />
                      </span>
                      <span aria-hidden="true" className="flex items-center gap-0.5">
                        {[0, 150, 300].map((delay) => (
                          <span
                            key={delay}
                            className="size-1.5 rounded-full bg-muted-foreground/70 motion-safe:animate-bounce"
                            style={{ animationDelay: `${delay}ms` }}
                          />
                        ))}
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
            {unseen > 0 || awayFromEnd ? (
              <Button
                variant="secondary"
                size="sm"
                data-testid="peer-new-messages"
                className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full shadow-lg"
                onClick={() => {
                  stuckToEnd.current = true;
                  followingFrom.current = scrollRef.current?.scrollTop ?? 0;
                  setUnseen(0);
                  setAwayFromEnd(false);
                  scrollToEnd("smooth");
                }}
              >
                {unseen > 0 ? (
                  <Plural value={unseen} one="# new message ↓" other="# new messages ↓" />
                ) : (
                  <Trans>Back to latest ↓</Trans>
                )}
              </Button>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** "<Bot> is working on it · Nm", plus how many bot messages wait behind the current one. */
function PeerWorkingLabel({
  name,
  minutes,
  waiting,
}: {
  name: string;
  minutes: number | null;
  waiting: number;
}) {
  return (
    <>
      {minutes === null ? (
        <Trans>{name} is working on it</Trans>
      ) : (
        <Trans>
          {name} is working on it · {minutes}m
        </Trans>
      )}
      {waiting > 0 ? (
        <span className="block text-label text-muted-foreground/80">
          <Plural value={waiting} one="# more message waiting" other="# more messages waiting" />
        </span>
      ) : null}
    </>
  );
}
