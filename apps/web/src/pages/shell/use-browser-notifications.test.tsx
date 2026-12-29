// @vitest-environment jsdom
import type { Bot } from "@krypton/contracts";
import { TAKEOVER_COMPUTER_PENDING_STATE } from "@krypton/core";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../lib/locale/i18n";
import { TRANSCRIPT_LATEST_EVENT } from "../../lib/platform/browser-notifications";
import { useBrowserNotifications } from "./use-browser-notifications";

class FakeNotification {
  static permission = "granted";
  static created: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    FakeNotification.created.push(this);
  }
}

const bot = { id: "bot_1", name: "Ada", notifyOnFinish: true, threadId: "thr_1" } as Bot;
const bots = [bot];
const groups: Array<{ id: string; snoozedUntil?: string | null }> = [{ id: "grp_1" }];
let root: Root;
let hook: ReturnType<typeof useBrowserNotifications>;
const navigate = vi.fn();

function Probe() {
  hook = useBrowserNotifications(
    bots,
    { current: bots },
    {
      rpc: { notifications: { subscribe: () => new Promise(() => {}) } } as never,
      activeBotId: { current: undefined },
      activeGroupId: { current: undefined },
      openChat: () => {},
      meId: "user-1",
      groupsRef: { current: groups },
      roster: { changed: vi.fn() },
    },
    navigate,
  );
  return null;
}

function botReply(threadId: string) {
  return {
    id: `evt_${threadId}`,
    type: "thread.message.created" as const,
    threadId,
    seq: 5,
    botId: bot.id,
    payload: { role: "bot", blocks: [{ kind: "text", text: "done" }] },
  };
}

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  FakeNotification.created = [];
  FakeNotification.permission = "granted";
  bots[0] = bot;
  groups[0] = { id: "grp_1" };
  navigate.mockReset();
  vi.stubGlobal("Notification", FakeNotification);
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  vi.spyOn(window, "focus").mockImplementation(() => undefined);
  window.history.replaceState(null, "", "/app/marketplace");
  root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete window.kryptonDesktop;
});

describe("browser notification clicks", () => {
  it("raises the window and opens the bot chat", () => {
    const desktopFocus = vi.fn(async () => undefined);
    window.kryptonDesktop = { window: { focus: desktopFocus } } as never;
    hook.notifyBrowserForEvent(botReply("thr_1"), "thr_1", 0, true, "Ada", true, undefined);
    const [notice] = FakeNotification.created;
    expect(notice?.options.tag).toBe("thr_1");
    notice?.onclick?.();
    expect(notice?.close).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
    expect(desktopFocus).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith("/app/bot_1");
  });

  // Krypton fork: the server's "help" alert raises a question card, gated by "When it needs me".
  it("leaves a question card to the server's needs alert", () => {
    const card = {
      ...botReply("thr_1"),
      payload: { role: "bot", blocks: [{ kind: "ask", text: "Which repo?", status: "pending" }] },
    };
    hook.notifyBrowserForEvent(card, "thr_1", 0, true, "Ada", true, undefined);
    expect(FakeNotification.created).toHaveLength(0);
  });

  it("opens the group chat, not the bot's own chat, for a group notification", () => {
    hook.notifyBrowserForEvent(botReply("thr_g"), "thr_g", 0, true, "Ada", true, "grp_1");
    FakeNotification.created[0]?.onclick?.();
    expect(navigate).toHaveBeenCalledWith("/app/g/grp_1");
  });

  it("keeps the target of a notice held for permission until it is shown", () => {
    FakeNotification.permission = "default";
    hook.notifyBrowserForEvent(botReply("thr_g"), "thr_g", 0, true, "Ada", true, "grp_1");
    expect(FakeNotification.created).toHaveLength(0);
    FakeNotification.permission = "granted";
    hook.flushPendingBrowserNotifications();
    FakeNotification.created[0]?.onclick?.();
    expect(navigate).toHaveBeenCalledWith("/app/g/grp_1");
  });
});

describe("desktop notifications (0.3.8+)", () => {
  function mountWithDesktop(show: (n: unknown) => Promise<boolean>) {
    const listeners: Array<(path: string) => void> = [];
    const unsubscribe = vi.fn();
    window.kryptonDesktop = {
      window: {},
      notifications: {
        show,
        onOpen: (listener: (path: string) => void) => {
          listeners.push(listener);
          return unsubscribe;
        },
      },
    } as never;
    act(() => root.unmount());
    root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe />));
    return { listeners, unsubscribe };
  }

  it("lets the main process show it with the chat path, not an in-page Notification", async () => {
    const show = vi.fn(async () => true);
    mountWithDesktop(show);
    hook.notifyBrowserForEvent(botReply("thr_g"), "thr_g", 0, true, "Ada", true, "grp_1");
    await act(async () => undefined);
    expect(show).toHaveBeenCalledWith({
      title: "Ada",
      body: "done",
      tag: "thr_g",
      path: "/app/g/grp_1",
    });
    expect(FakeNotification.created).toHaveLength(0);
  });

  it("falls back to the in-page Notification when the desktop cannot show one", async () => {
    mountWithDesktop(vi.fn(async () => false));
    hook.notifyBrowserForEvent(botReply("thr_1"), "thr_1", 0, true, "Ada", true, undefined);
    await act(async () => undefined);
    expect(FakeNotification.created).toHaveLength(1);
  });

  it("opens the clicked chat at its newest message, even when it is already open", () => {
    const { listeners, unsubscribe } = mountWithDesktop(vi.fn(async () => true));
    const latest = vi.fn();
    window.addEventListener(TRANSCRIPT_LATEST_EVENT, latest);
    listeners[0]?.("/app/bot_1");
    expect(navigate).toHaveBeenCalledWith("/app/bot_1");
    window.history.replaceState(null, "", "/app/bot_1");
    listeners[0]?.("/app/bot_1");
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(latest).toHaveBeenCalledTimes(2);
    window.removeEventListener(TRANSCRIPT_LATEST_EVENT, latest);
    act(() => root.unmount());
    expect(unsubscribe).toHaveBeenCalledOnce();
    root = createRoot(document.createElement("div"));
  });
});

describe("in-page notice lifetime", () => {
  it("closes the notices it showed when the shell unmounts", () => {
    hook.notifyBrowserForEvent(botReply("thr_1"), "thr_1", 0, true, "Ada", true, undefined);
    act(() => root.unmount());
    expect(FakeNotification.created[0]?.close).toHaveBeenCalled();
    root = createRoot(document.createElement("div"));
  });

  it("drops a notice held for permission when the shell unmounts first", () => {
    FakeNotification.permission = "default";
    hook.notifyBrowserForEvent(botReply("thr_1"), "thr_1", 0, true, "Ada", true, undefined);
    act(() => root.unmount());
    FakeNotification.permission = "granted";
    hook.flushPendingBrowserNotifications();
    expect(FakeNotification.created).toHaveLength(0);
    root = createRoot(document.createElement("div"));
  });
});

describe("snoozed chats and takeover cards", () => {
  const later = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

  it("stays quiet for an ordinary reply in a snoozed chat until the snooze ends", () => {
    bots[0] = { ...bot, snoozedUntil: later() } as Bot;
    groups[0] = { id: "grp_1", snoozedUntil: later() };
    hook.notifyBrowserForEvent(botReply("thr_1"), "thr_1", 0, true, "Ada", true, undefined);
    hook.notifyBrowserForEvent(botReply("thr_g"), "thr_g", 0, true, "Ada", true, "grp_1");
    expect(FakeNotification.created).toHaveLength(0);
    bots[0] = { ...bot, snoozedUntil: new Date(Date.now() - 60_000).toISOString() } as Bot;
    hook.notifyBrowserForEvent(botReply("thr_2"), "thr_2", 0, true, "Ada", true, undefined);
    expect(FakeNotification.created).toHaveLength(1);
  });

  it("drops a reply queued for permission when the chat is snoozed before permission arrives", () => {
    FakeNotification.permission = "default";
    hook.notifyBrowserForEvent(botReply("thr_1"), "thr_1", 0, true, "Ada", true, undefined);
    bots[0] = { ...bot, snoozedUntil: later() } as Bot;
    FakeNotification.permission = "granted";
    hook.flushPendingBrowserNotifications();
    expect(FakeNotification.created).toHaveLength(0);
  });

  it("tags a card that only asks for the screen like the takeover alert, so they show as one", () => {
    const card = {
      ...botReply("thr_1"),
      payload: {
        role: "bot",
        blocks: [{ kind: "computer", state: TAKEOVER_COMPUTER_PENDING_STATE, text: "Sign in." }],
      },
    };
    hook.notifyBrowserForEvent(card, "thr_1", 0, true, "Ada", true, undefined);
    expect(FakeNotification.created[0]?.options.tag).toBe("thr_1:takeover");
  });
});

// Krypton, 2026-11-12: upstream's roster signals, checked against this file's harness.
describe("roster signals", () => {
  it("passes roster signals on", async () => {
    const roster = { changed: vi.fn() };
    async function* frames() {
      yield { type: "roster" as const };
      yield { type: "heartbeat" as const };
    }
    function RosterProbe() {
      useBrowserNotifications(
        bots,
        { current: bots },
        {
          rpc: { notifications: { subscribe: () => Promise.resolve(frames()) } } as never,
          activeBotId: { current: undefined },
          activeGroupId: { current: undefined },
          openChat: () => {},
          meId: "user-1",
          groupsRef: { current: groups },
          roster,
        },
        navigate,
      );
      return null;
    }
    act(() => root.unmount());
    root = createRoot(document.createElement("div"));
    await act(async () => root.render(<RosterProbe />));
    await act(async () => {});
    expect(roster.changed).toHaveBeenCalledTimes(1);
    expect(FakeNotification.created).toHaveLength(0);
  });
});

// Upstream improvement: desktop alerts stay silent unless the person opted in to sounds.
describe("chat alert sounds", () => {
  function mountAlerts(notificationSounds?: boolean) {
    const queue: unknown[] = [];
    let wake: (() => void) | undefined;
    const rpc = {
      notifications: {
        subscribe: async () => ({
          async *[Symbol.asyncIterator]() {
            while (true) {
              const next = queue.shift();
              if (next) {
                yield next;
                continue;
              }
              await new Promise<void>((resolve) => {
                wake = resolve;
              });
            }
          },
        }),
      },
    };
    function AlertProbe() {
      hook = useBrowserNotifications(
        bots,
        { current: bots },
        {
          rpc: rpc as never,
          activeBotId: { current: bot.id },
          activeGroupId: { current: undefined },
          openChat: () => {},
          meId: "user-1",
          groupsRef: { current: groups },
          roster: { changed: vi.fn() },
          notificationSounds,
        },
        navigate,
      );
      return null;
    }
    act(() => root.unmount());
    root = createRoot(document.createElement("div"));
    act(() => root.render(<AlertProbe />));
    return async (kind: "completion" | "help" | "takeover" | "failure") => {
      queue.push({
        type: "alert",
        alert: { kind, title: "Ada", body: "x", spaceId: "s", botId: bot.id, threadId: "thr_1" },
      });
      wake?.();
      await act(async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });
    };
  }

  it("keeps a desktop alert silent by default", async () => {
    window.kryptonDesktop = {} as never;
    const send = mountAlerts();
    await send("help");
    expect(FakeNotification.created[0]?.options.silent).toBe(true);
  });

  it("keeps a muted open chat quiet for a finished reply, not for a question", async () => {
    bots[0] = { ...bot, muted: true } as Bot;
    const send = mountAlerts();
    await send("completion");
    expect(FakeNotification.created).toHaveLength(0);
    await send("help");
    expect(FakeNotification.created).toHaveLength(1);
  });

  it("plays a sound for every kind once sounds are on", async () => {
    window.kryptonDesktop = {} as never;
    const send = mountAlerts(true);
    await send("completion");
    await send("failure");
    expect(FakeNotification.created.map(({ options }) => options.silent)).toEqual([false, false]);
    expect(FakeNotification.created[0]?.options.tag).toBe("thr_1");
  });

  it("offers a finished reply to the desktop panel, and falls back when it declines", async () => {
    const previewReply = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    window.kryptonDesktop = { previewReply } as never;
    const send = mountAlerts(true);
    await send("completion");
    expect(previewReply).toHaveBeenCalledWith("thr_1", "x", "completion", true);
    expect(FakeNotification.created).toHaveLength(0);
    await send("completion");
    expect(FakeNotification.created).toHaveLength(1);
  });
});
