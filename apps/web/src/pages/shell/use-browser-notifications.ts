import type { Bot, ChatAlert, ProductEvent } from "@krypton/contracts";
import { botAvatarPhoto, chatAlertNeedsAttention } from "@krypton/contracts";
import {
  chatSnoozed,
  followStream,
  retry,
  signalSpaceAvailabilityChange,
  sliceWellFormed,
} from "@krypton/core";
import { notificationResumeState } from "@krypton/core/query";
import { bestEffort } from "@krypton/logging/best-effort";
import { useQuery } from "@tanstack/react-query"; // Krypton fork hook
import type { RefObject } from "react";
import { useCallback, useEffect, useRef } from "react";
import { computerUpdates } from "../../lib/computers/computer-updates";
import {
  browserNotificationTag,
  deliverBrowserNotification as deliverNativeBrowserNotification,
  notificationTargetPath,
  openChatAtLatest,
  shouldNotifyBrowser,
} from "../../lib/platform/browser-notifications";
import type { KryptonDesktop } from "../../lib/platform/desktop";
import { desktopBridge } from "../../lib/platform/desktop";
import { macAppsSignalled } from "../../lib/platform/desktop-mac-apps";
import { queryClient, useSpaceQueries } from "../../lib/query/query"; // Krypton fork hook
import type { RpcClient } from "../../lib/query/rpc";
import {
  isReadChangeKind,
  refreshOnboardingChecklist,
  refreshSpaceMembers,
  spaceChanged,
} from "../../lib/query/space-changes";
import {
  organizationsChanged,
  organizationUnreadMayHaveChanged,
} from "../../lib/spaces/organizations";

/**
 * Krypton fork hook: owner ruling 2026-10-31 "Only open chat". Web and desktop notify only for the
 * open chat, so the server's alerts for other chats stay silent here.
 */
const KRYPTON_OPEN_CHAT_ONLY = true;

/**
 * Krypton fork hook: a question, approval or login card follows "When it needs me", so the
 * server's "help" alert raises it and the open chat's "When it finishes" stream skips it.
 */
function kryptonIsAskCard(event: Pick<ProductEvent, "type" | "payload">): boolean {
  const blocks = event.type === "thread.message.created" ? event.payload.blocks : undefined;
  return (
    Array.isArray(blocks) &&
    blocks.some((block) => (block as { kind?: unknown } | null)?.kind === "ask")
  );
}

/** How many held alerts survive a long session without a permission answer. */
const PENDING_ALERT_LIMIT = 10;
// The main process hands out a launch click once. A remount must join the pending read.
type DesktopPush = NonNullable<KryptonDesktop["push"]>;
const opening = new WeakMap<DesktopPush, ReturnType<DesktopPush["takeOpened"]>>();

function takeOpened(push: DesktopPush) {
  const pending = opening.get(push);
  if (pending) return pending;
  const read = push.takeOpened().finally(() => opening.delete(push));
  opening.set(push, read);
  return read;
}

type NotificationIcons = typeof import("../../lib/platform/notification-icon");

function iconFor(bot: Bot, icons: NotificationIcons | undefined) {
  return icons?.notificationIcon(bot) ?? botAvatarPhoto(bot.color);
}

type PendingBrowserNotification = {
  event: Pick<ProductEvent, "id" | "type" | "threadId" | "botId" | "payload">;
  botId: string;
  botName: string;
  /** Set for a group chat's notification: the click opens the group, not the bot's own chat. */
  groupId: string | undefined;
};

type SnoozableChat = { id: string; snoozedUntil?: string | null; muted?: boolean };

type ChatAlertOptions = {
  rpc: Pick<RpcClient, "notifications">;
  activeBotId: RefObject<string | undefined>;
  activeGroupId: RefObject<string | undefined>;
  /** A desktop notification's chat can belong to another Space than the shell's. */
  openChat: (
    chat: Pick<ChatAlert, "botId" | "groupId"> &
      Partial<Pick<ChatAlert, "spaceId" | "externalConversationId">>,
  ) => void;
  /** The signed-in person, whose own messages never notify them. */
  meId: string | undefined;
  notificationSounds?: boolean;
  /** Current groups, so a snooze that lands after a reply was queued is still honored. */
  groupsRef?: RefObject<readonly SnoozableChat[]>;
  /** The server's roster signals: one when the stream opens, then one per change. */
  roster?: RosterSignals;
};

export type RosterSignals = { changed: (own?: boolean) => void };

/** A question still arrives while a chat is snoozed; an ordinary reply waits. */
function messageAsks(event: { type: string; payload: { blocks?: unknown } }): boolean {
  if (event.type !== "thread.message.created") return false;
  const blocks = event.payload.blocks;
  return (
    Array.isArray(blocks) &&
    blocks.some(
      (block) => !!block && typeof block === "object" && "kind" in block && block.kind === "ask",
    )
  );
}

function snoozedOrdinaryReply(
  event: { type: string; payload: { blocks?: unknown } },
  chat: SnoozableChat | undefined,
): boolean {
  return (
    event.type === "thread.message.created" &&
    !messageAsks(event) &&
    !!chat &&
    chatSnoozed(chat, Date.now())
  );
}

// A click must not reach a shell that has gone, so the shell closes what it showed.
async function showNotification(
  title: string,
  options: NotificationOptions & { body: string },
  preview: { threadId: string; kind: "completion" | "message" } | undefined,
  owner: RefObject<Set<Notification>>,
  openChat: () => void,
  /** Krypton fork hook: where a click on a desktop main-process notice leads. */
  path: string,
) {
  const shown = owner.current;
  const offer = desktopBridge()?.previewReply;
  if (preview && offer) {
    try {
      if (
        await offer(
          preview.threadId,
          sliceWellFormed(options.body, 1024),
          preview.kind,
          options.silent === false,
        )
      )
        return;
    } catch {
      // The desktop panel went away. Deliver the original notification.
    }
  }
  if (owner.current !== shown) return;
  // Krypton fork hook: desktop 0.3.8+ shows it from the main process so Action Center clicks open the chat.
  const main = window.kryptonDesktop?.notifications;
  if (main) {
    try {
      if (await main.show({ title, body: options.body, tag: options.tag ?? "", path })) return;
    } catch {
      // The main process could not show it. Deliver it in the page.
    }
    if (owner.current !== shown) return;
  }
  let notification: Notification;
  try {
    notification = new Notification(title, options);
  } catch {
    // Some browsers only allow notifications from a service worker.
    return;
  }
  shown.add(notification);
  notification.onclose = () => shown.delete(notification);
  notification.onclick = () => {
    window.focus();
    openChat();
    notification.close();
  };
}

/**
 * Finished-run notifications for the open chat, held until the browser grants permission, and
 * the server's alerts for every other chat.
 */
export function useBrowserNotifications(
  bots: Bot[],
  botsRef: RefObject<Bot[]>,
  {
    rpc,
    activeBotId,
    activeGroupId,
    openChat,
    meId,
    groupsRef,
    roster,
    notificationSounds,
  }: ChatAlertOptions,
  /** Krypton fork hook: clicks on desktop and in-page notices open the chat at its latest reply. */
  navigate: (path: string) => void,
) {
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  // Krypton fork hook: Settings > Notifications "Every bot reply" also mutes the open chat's notices.
  const accountReplies = useRef(true);
  accountReplies.current =
    useQuery(useSpaceQueries().me.queryOptions(), queryClient).data?.notifyBotReplies !== false;
  const meIdRef = useRef(meId);
  meIdRef.current = meId;
  const soundEnabled = useRef(false);
  soundEnabled.current = notificationSounds === true;
  const icons = useRef<NotificationIcons | undefined>(undefined);
  useEffect(() => {
    if (icons.current) return icons.current.prepareNotificationIcons(bots);
    if (!bots.length) return;
    let cancelled = false;
    void bestEffort("load notification icons", import("../../lib/platform/notification-icon")).then(
      (module) => {
        if (cancelled || !module) return;
        icons.current = module;
        module.prepareNotificationIcons(bots);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [bots]);
  const openChatRef = useRef(openChat);
  openChatRef.current = openChat;
  const rosterRef = useRef(roster);
  rosterRef.current = roster;
  const shown = useRef(new Set<Notification>());
  // An alert that arrives before the permission answer is held like a thread event, one per
  // chat and kind, newest first, so a long session cannot burst on a later grant.
  const pendingAlerts = useRef(new Map<string, ChatAlert>());
  const showAlertRef = useRef<((alert: ChatAlert) => void) | null>(null);
  useEffect(() => {
    const show = (alert: ChatAlert) => {
      if (typeof Notification === "undefined") return;
      if (Notification.permission === "denied") return;
      if (desktopBridge()?.pointAsk) return;
      const asksOwner = chatAlertNeedsAttention(alert.kind) && alert.attention !== false;
      // A muted chat stays silent unless the alert asks its owner to act.
      const alertChat = alert.groupId
        ? groupsRef?.current?.find((group) => group.id === alert.groupId)
        : botsRef.current.find((bot) => bot.id === alert.botId);
      const chatMuted = Boolean(alertChat?.muted);
      if (chatMuted && !asksOwner) return;
      // The chat on screen is the one whose thread the page follows; a connected conversation's
      // alert has its own thread.
      const openBot = botsRef.current.find((bot) => bot.id === activeBotId.current);
      const openThreadId = openBot?.threadId;
      const isOpen =
        !alert.externalConversationId &&
        (alert.groupId
          ? alert.groupId === activeGroupId.current
          : !activeGroupId.current &&
            alert.botId === activeBotId.current &&
            (openThreadId === undefined || alert.threadId === openThreadId));
      if (KRYPTON_OPEN_CHAT_ONLY && !isOpen) return;
      // Krypton fork hook: "Every bot reply" off also mutes a finished reply raised from here.
      if (alert.kind === "completion" && !accountReplies.current) return;
      const isDesktop = Boolean(desktopBridge());
      const playSound = isDesktop && soundEnabled.current;
      const hidden = document.visibilityState !== "visible" || !document.hasFocus();
      // Takeovers and queued-run reminders have no thread-stream notification. Krypton fork hook:
      // neither does a question card (kryptonIsAskCard), so every "help" alert comes from here.
      const serverOnly = alert.kind === "takeover" || alert.kind === "help";
      // Leave the open chat to its thread stream, except for server-only alerts and opted-in
      // sounds while the window is in the background. Only the server alert can request a sound.
      // A muted chat has no thread-stream notification, so its owner-only alert stands in.
      const threadHandles =
        isOpen && !(chatMuted && asksOwner && hidden) && (!(serverOnly || playSound) || !hidden);
      if (Notification.permission !== "granted") {
        // The open thread will show it, so holding it only replays a duplicate after a grant.
        if (threadHandles) return;
        // A queued-run reminder and an actionable question share the help kind; they must not
        // replace each other while permission is pending.
        const key = `${alert.threadId}:${alert.kind}:${alert.attention === false ? "news" : "ask"}`;
        // Refreshing a held alert moves it to the back, so eviction keeps the newest.
        pendingAlerts.current.delete(key);
        pendingAlerts.current.set(key, alert);
        if (pendingAlerts.current.size > PENDING_ALERT_LIMIT) {
          const oldest = pendingAlerts.current.keys().next().value;
          if (oldest !== undefined) pendingAlerts.current.delete(oldest);
        }
        return;
      }
      // A held alert was the only copy while muted; a replay still yields to the thread stream
      // when that stream now shows it.
      if (threadHandles) return;
      // Reuse the thread stream's tag where both paths show this alert.
      const tag =
        isOpen && playSound && (alert.kind === "failure" || alert.kind === "completion")
          ? alert.threadId
          : `${alert.threadId}:${isOpen && playSound && alert.kind === "help" ? "ask" : alert.kind}`;
      const bot = botsRef.current.find((candidate) => candidate.id === alert.botId);
      const icon = bot ? iconFor(bot, icons.current) : undefined;
      void showNotification(
        alert.title,
        {
          body: alert.body,
          ...(icon ? { icon } : {}),
          // Per chat and kind: a repeat replaces its copy, but a question after a reply still pops up.
          tag,
          ...(isDesktop ? { silent: !playSound } : {}),
        },
        alert.kind === "completion" && !alert.groupId && !alert.externalConversationId
          ? { threadId: alert.threadId, kind: "completion" }
          : undefined,
        shown,
        () => openChatRef.current(alert),
        notificationTargetPath({ botId: alert.botId, groupId: alert.groupId ?? null }),
      );
    };
    showAlertRef.current = show;
    const desktop = desktopBridge();
    let cursor = "";
    let attempt = 0;
    const stop = followStream(
      (signal) => {
        const resume = notificationResumeState(queryClient, cursor, attempt++);
        return rpc.notifications.subscribe(
          {
            cursor: resume.cursor,
            resume: {
              attempt: resume.attempt,
              ...(resume.reason ? { reason: resume.reason } : {}),
            },
            ...(desktop?.push &&
            !desktop.pointAsk &&
            typeof Notification !== "undefined" &&
            Notification.permission === "granted"
              ? { desktopAlerts: true }
              : {}),
          },
          { signal },
        );
      },
      (frame) => {
        if (frame.cursor) cursor = frame.cursor;
        if (frame.type === "roster") {
          rosterRef.current?.changed(frame.own === true);
          if (!frame.chatOnly) void refreshSpaceMembers();
          void spaceChanged("browserRouting");
          void refreshOnboardingChecklist();
          void organizationUnreadMayHaveChanged();
        } else if (frame.type === "organizations") {
          signalSpaceAvailabilityChange();
          rosterRef.current?.changed();
          void organizationsChanged();
          void refreshSpaceMembers();
          // A new role can change which shared skills and plugins the person manages.
          void spaceChanged("capabilities");
        } else if (frame.type === "computerUpdates") computerUpdates.signalled();
        else if (frame.type === "nativeCalendar") macAppsSignalled();
        else if (isReadChangeKind(frame.type)) void spaceChanged(frame.type);
        else if (frame.alert) show(frame.alert);
      },
    );
    return () => {
      stop();
      showAlertRef.current = null;
      pendingAlerts.current.clear();
      for (const notification of shown.current) {
        notification.onclick = null;
        notification.close();
      }
      shown.current = new Set();
    };
  }, [rpc]);
  // Notifications while the desktop app is closed: open the chat a click launched the app for,
  // then register its token. A server that cannot send them answers NOT_FOUND.
  useEffect(() => {
    const push = desktopBridge()?.push;
    if (!push) return;
    const stopped = new AbortController();
    // First and on its own: a slow token or server must not hold up the clicked chat.
    void bestEffort(
      "open the chat a desktop notification launched",
      takeOpened(push).then((opened) => {
        if (opened && !stopped.signal.aborted) openChatRef.current(opened);
      }),
    );
    void (async () => {
      const token = await bestEffort("read the desktop push token", push.token());
      if (!token || stopped.signal.aborted) return;
      await bestEffort(
        "register desktop push",
        retry(() => rpc.notifications.registerDesktopPush({ token }, { signal: stopped.signal }), {
          attempts: 5,
          signal: stopped.signal,
        }),
      );
    })();
    return () => {
      stopped.abort();
    };
  }, [rpc]);
  const notifiedBrowserEvents = useRef(new Set<string>());
  const pendingBrowserNotifications = useRef(new Map<string, PendingBrowserNotification>());
  // A permission answer can arrive after the shell has gone; its held notifications go with it.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pendingBrowserNotifications.current.clear();
    };
  }, []);
  const chatFor = (pending: PendingBrowserNotification): SnoozableChat | undefined =>
    pending.groupId
      ? groupsRef?.current.find((group) => group.id === pending.groupId)
      : botsRef.current.find((bot) => bot.id === pending.botId);
  const deliverBrowserNotification = useCallback((pending: PendingBrowserNotification): boolean => {
    const currentBot = botsRef.current.find((bot) => bot.id === pending.botId);
    if (!currentBot || typeof Notification === "undefined" || desktopBridge()?.pointAsk)
      return true;
    const chat = chatFor(pending);
    // A reply queued while permission was pending can be snoozed before it is shown.
    if (snoozedOrdinaryReply(pending.event, chat)) return true;
    // A group muted after its alert was queued stays silent too.
    if (pending.groupId && chat?.muted) return true;
    const result = deliverNativeBrowserNotification(
      pending.event,
      currentBot.name || pending.botName,
      {
        enabled:
          (pending.groupId !== undefined || currentBot.notifyOnFinish) && accountReplies.current,
        pageVisible: document.visibilityState === "visible",
        windowFocused: document.hasFocus(),
        permission: Notification.permission,
        notifiedEventIds: notifiedBrowserEvents.current,
        show: (title, body, tag) => {
          const path = notificationTargetPath({ botId: pending.botId, groupId: pending.groupId });
          const icon = iconFor(currentBot, icons.current);
          void showNotification(
            title,
            {
              body,
              tag,
              ...(icon ? { icon } : {}),
              ...(desktopBridge() ? { silent: true } : {}),
            },
            !pending.groupId && pending.event.type === "thread.message.created"
              ? { threadId: pending.event.threadId, kind: "message" }
              : undefined,
            shown,
            // Krypton fork hook: the click opens the chat at its latest reply.
            () => {
              void window.kryptonDesktop?.window?.focus?.().catch(() => undefined);
              openChatAtLatest(path, navigateRef.current);
            },
            path,
          );
        },
      },
    );
    return result !== "pending";
  }, []);
  // The desktop raised the window for a clicked notification; open that chat at its newest message.
  useEffect(
    () =>
      window.kryptonDesktop?.notifications?.onOpen((path) =>
        openChatAtLatest(path, navigateRef.current),
      ),
    [],
  );
  const flushPendingBrowserNotifications = useCallback(() => {
    if (!mounted.current) return;
    for (const [threadId, pending] of pendingBrowserNotifications.current) {
      if (deliverBrowserNotification(pending)) {
        pendingBrowserNotifications.current.delete(threadId);
      }
    }
    // A dismissed prompt keeps them for the next grant.
    if (typeof Notification !== "undefined" && Notification.permission === "granted")
      for (const alert of pendingAlerts.current.values()) {
        // A chat snoozed after the alert was held keeps it silent, as a queued event; `show`
        // drops one whose chat was muted since.
        const chat = alert.groupId
          ? groupsRef?.current?.find((group) => group.id === alert.groupId)
          : botsRef.current.find((bot) => bot.id === alert.botId);
        // A bot's snooze belongs to its own chat; a connected conversation inherits only its
        // mute.
        const primaryChat =
          alert.groupId === undefined &&
          chat !== undefined &&
          "threadId" in chat &&
          chat.threadId === alert.threadId;
        if (
          alert.kind === "completion" &&
          (alert.groupId !== undefined || primaryChat) &&
          chat &&
          chatSnoozed(chat, Date.now())
        )
          continue;
        showAlertRef.current?.(alert);
      }
    if (typeof Notification === "undefined" || Notification.permission === "granted")
      pendingAlerts.current.clear();
  }, [deliverBrowserNotification]);
  const notifyBrowserForEvent = useCallback(
    (
      event: Pick<ProductEvent, "id" | "type" | "threadId" | "seq" | "botId" | "payload">,
      subscribedThreadId: string | undefined,
      initialCursor: number,
      streamReady: boolean,
      botName: string,
      enabled: boolean,
      groupId: string | undefined,
    ) => {
      const botId = event.botId;
      if (typeof botId !== "string") return;
      const eligible = shouldNotifyBrowser(event, {
        subscribedThreadId: subscribedThreadId ?? "",
        initialCursor,
        streamReady,
        pageVisible: document.visibilityState === "visible",
        windowFocused: document.hasFocus(),
        permission: "granted",
        notifiedEventIds: notifiedBrowserEvents.current,
        meId: meIdRef.current,
      });
      if (!eligible || !enabled || kryptonIsAskCard(event)) return;
      const pending = {
        event,
        botId,
        botName,
        groupId,
      } satisfies PendingBrowserNotification;
      // Ordinary replies wait out a snooze. A question still comes through, and a reply that was
      // queued before the snooze is checked again when it is actually shown.
      if (snoozedOrdinaryReply(event, chatFor(pending))) return;
      if (typeof Notification === "undefined" || Notification.permission === "denied") return;
      if (Notification.permission === "default") {
        pendingBrowserNotifications.current.set(browserNotificationTag(event), pending);
        return;
      }
      if (deliverBrowserNotification(pending)) {
        pendingBrowserNotifications.current.delete(browserNotificationTag(event));
      } else {
        pendingBrowserNotifications.current.set(browserNotificationTag(event), pending);
      }
    },
    [deliverBrowserNotification],
  );
  return { notifyBrowserForEvent, flushPendingBrowserNotifications };
}
