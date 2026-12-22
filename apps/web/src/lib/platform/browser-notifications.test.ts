import type { KryptonDesktop } from "@krypton/contracts";
import { TAKEOVER_COMPUTER_PENDING_STATE } from "@krypton/core";
import type { Deferred } from "@krypton/core/test-async";
import { deferred } from "@krypton/core/test-async";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../locale/i18n.js";
import type {
  BrowserNotificationApi,
  BrowserNotificationContext,
} from "./browser-notifications.js";
import {
  browserNotificationMessage,
  deliverBrowserNotification,
  notificationTargetPath,
  openChatAtLatest,
  openNotificationTarget,
  requestBrowserNotificationPermission,
  shouldNotifyBrowser,
  TRANSCRIPT_LATEST_EVENT,
} from "./browser-notifications.js";

function event(
  overrides: Partial<{
    type:
      | "thread.message.created"
      | "run.completed"
      | "run.failed"
      | "run.cancelled"
      | "run.started";
    threadId: string;
    id: string;
    runId: string;
    seq: number;
    payload: Record<string, unknown>;
  }> = {},
) {
  return {
    type: "thread.message.created" as const,
    id: "event-1",
    threadId: "thread-1",
    runId: "run-1",
    seq: 8,
    payload: { role: "bot", blocks: [{ kind: "text", text: "The pool is balanced." }] },
    ...overrides,
  };
}

function context(overrides: Partial<BrowserNotificationContext> = {}): BrowserNotificationContext {
  return {
    subscribedThreadId: "thread-1",
    initialCursor: 7,
    streamReady: true,
    pageVisible: false,
    windowFocused: false,
    permission: "granted",
    notifiedEventIds: new Set(),
    ...overrides,
  };
}

describe("browser notifications", () => {
  beforeEach(() => {
    i18n.load("en", {
      "{name} failed": "Chief failed",
      "{name} finished": "Chief finished",
      "{name} stopped": "Chief stopped",
      "Failed.": "Failed.",
      "Stopped.": "Stopped.",
      "Finished.": "Finished.",
    });
    i18n.activate("en");
  });

  it("only accepts a new bot message for the hidden or unfocused subscribed thread", () => {
    expect(shouldNotifyBrowser(event(), context())).toBe(true);
    expect(shouldNotifyBrowser(event({ type: "run.started" }), context())).toBe(false);
    expect(shouldNotifyBrowser(event({ type: "run.failed" }), context())).toBe(true);
    expect(shouldNotifyBrowser(event({ type: "run.cancelled" }), context())).toBe(true);
    expect(shouldNotifyBrowser(event({ payload: { role: "user", blocks: [] } }), context())).toBe(
      false,
    );
    expect(shouldNotifyBrowser(event({ type: "run.completed" }), context())).toBe(false);
    expect(shouldNotifyBrowser(event({ threadId: "other-thread" }), context())).toBe(false);
    expect(shouldNotifyBrowser(event({ seq: 7 }), context())).toBe(false);
    expect(shouldNotifyBrowser(event(), context({ pageVisible: true, windowFocused: false }))).toBe(
      true,
    );
    expect(shouldNotifyBrowser(event(), context({ pageVisible: false, windowFocused: true }))).toBe(
      true,
    );
    expect(shouldNotifyBrowser(event(), context({ streamReady: false }))).toBe(false);
    expect(shouldNotifyBrowser(event(), context({ pageVisible: true, windowFocused: true }))).toBe(
      false,
    );
    expect(shouldNotifyBrowser(event(), context({ permission: "default" }))).toBe(false);
    expect(shouldNotifyBrowser(event(), context({ notifiedEventIds: new Set(["event-1"]) }))).toBe(
      false,
    );
  });

  it("accepts another member's message in a shared chat, never the viewer's own", () => {
    const by = (id: string) =>
      event({
        payload: {
          role: "user",
          author: { id, name: "Ada Owner" },
          blocks: [{ kind: "text", text: "Saturday works" }],
        },
      });
    expect(shouldNotifyBrowser(by("user-a"), context({ meId: "user-b" }))).toBe(true);
    expect(shouldNotifyBrowser(by("user-b"), context({ meId: "user-b" }))).toBe(false);
    const directed = by("user-a");
    directed.payload.alertUserIds = ["user-b"];
    expect(shouldNotifyBrowser(directed, context({ meId: "user-b" }))).toBe(true);
    expect(shouldNotifyBrowser(directed, context({ meId: "user-c" }))).toBe(false);
    directed.payload.alertUserIds = [];
    expect(shouldNotifyBrowser(directed, context({ meId: "user-b" }))).toBe(false);
    // Like its push: not a spoken call turn, nor a file sent with no text.
    const spoken = by("user-a");
    spoken.payload = { ...spoken.payload, callId: "call-1" };
    expect(shouldNotifyBrowser(spoken, context({ meId: "user-b" }))).toBe(false);
    const fileOnly = by("user-a");
    fileOnly.payload = { ...fileOnly.payload, blocks: [{ kind: "file", name: "plan.pdf" }] };
    expect(shouldNotifyBrowser(fileOnly, context({ meId: "user-b" }))).toBe(false);
    expect(browserNotificationMessage(by("user-a"), "Chief")).toEqual({
      title: "Chief",
      body: "Ada Owner: Saturday works",
    });
  });

  it("tags a card that only asks for the computer like the takeover alert", () => {
    const card = {
      kind: "computer",
      state: TAKEOVER_COMPUTER_PENDING_STATE,
      text: "Sign in to continue.",
    };
    const tagFor = (blocks: unknown[], id: string) => {
      const show = vi.fn();
      deliverBrowserNotification(event({ id, payload: { role: "bot", blocks } }), "Chief", {
        enabled: true,
        pageVisible: false,
        windowFocused: false,
        permission: "granted",
        notifiedEventIds: new Set(),
        show,
      });
      return show.mock.calls[0]?.[2];
    };
    expect(tagFor([card], "event-card")).toBe("thread-1:takeover");
    expect(tagFor([card, { kind: "text", text: "Also this." }], "event-mixed")).toBe("thread-1");
    expect(tagFor([{ kind: "computer", state: "Done", text: "Back." }], "event-done")).toBe(
      "thread-1",
    );
  });

  it("puts the bot message in the native notification", () => {
    expect(browserNotificationMessage(event(), "Chief")).toEqual({
      title: "Chief",
      body: "The pool is balanced.",
    });
    expect(
      browserNotificationMessage(
        event({
          payload: {
            role: "bot",
            blocks: [{ kind: "text", text: "| Pool | Total |\n| --- | --- |\n| main | **42** |" }],
          },
        }),
        "Chief",
      ),
    ).toEqual({ title: "Chief", body: "Pool, Total main, 42" });
    expect(browserNotificationMessage(event({ type: "run.failed" }), "Chief")).toEqual({
      title: "Chief failed",
      body: "Failed.",
    });
    expect(browserNotificationMessage(event({ type: "run.cancelled" }), "Chief")).toEqual({
      title: "Chief stopped",
      body: "Stopped.",
    });
  });

  it("keeps an ask-card notification when a later message arrives", () => {
    const show = vi.fn();
    const notifiedEventIds = new Set<string>();
    const deliver = (next: ReturnType<typeof event>) =>
      deliverBrowserNotification(next, "Chief", {
        enabled: true,
        pageVisible: false,
        windowFocused: false,
        permission: "granted",
        notifiedEventIds,
        show,
      });
    expect(
      deliver(
        event({
          id: "ask-1",
          payload: {
            role: "bot",
            blocks: [{ kind: "ask", text: "Which repo?", status: "pending" }],
          },
        }),
      ),
    ).toBe("delivered");
    expect(
      deliver(
        event({
          id: "plain-2",
          payload: { role: "bot", blocks: [{ kind: "text", text: "Saturday works." }] },
        }),
      ),
    ).toBe("delivered");
    expect(show).toHaveBeenNthCalledWith(1, "Chief", "Which repo?", "thread-1:ask");
    expect(show).toHaveBeenNthCalledWith(2, "Chief", "Saturday works.", "thread-1");
  });

  it("dedupes a replay but delivers another message from the same run", () => {
    const notifiedEventIds = new Set<string>();
    const show = vi.fn().mockImplementationOnce(() => {
      throw new Error("notification construction failed");
    });
    const delivery = (permission: "default" | "granted", nextEvent = event()) =>
      deliverBrowserNotification(nextEvent, "Chief", {
        enabled: true,
        pageVisible: false,
        windowFocused: false,
        permission,
        notifiedEventIds,
        show,
      });

    expect(delivery("default")).toBe("pending");
    expect(delivery("granted")).toBe("pending");
    expect(notifiedEventIds).toEqual(new Set());
    expect(delivery("granted")).toBe("delivered");
    expect(notifiedEventIds).toEqual(new Set(["event-1"]));
    expect(show).toHaveBeenLastCalledWith("Chief", "The pool is balanced.", "thread-1");
    expect(delivery("granted")).toBe("discarded");
    expect(delivery("granted", event({ id: "event-2" }))).toBe("delivered");
    expect(show).toHaveBeenCalledTimes(3);
  });

  it("allows a later send gesture to retry a dismissed permission prompt", async () => {
    let resolvePermission: Deferred<"default"> | undefined;
    const requestPermission = vi.fn(() => {
      resolvePermission = deferred();
      return resolvePermission.promise;
    });
    const api: BrowserNotificationApi = { permission: "default", requestPermission };

    requestBrowserNotificationPermission(api);
    requestBrowserNotificationPermission(api);
    expect(requestPermission).toHaveBeenCalledTimes(1);

    resolvePermission?.resolve("default");
    await Promise.resolve();
    requestBrowserNotificationPermission(api);
    expect(requestPermission).toHaveBeenCalledTimes(2);
  });
});

it("uses a readable fallback for opaque notification names", () => {
  expect(browserNotificationMessage(event(), "__TestTok1__").title).toBe("Bot");
});

describe("notification click target", () => {
  it("opens the group chat when a group is set, else the bot chat, else the app", () => {
    expect(notificationTargetPath({ botId: "bot_1", groupId: "grp_1" })).toBe("/app/g/grp_1");
    expect(notificationTargetPath({ botId: "bot_1", groupId: null })).toBe("/app/bot_1");
    expect(notificationTargetPath({})).toBe("/app");
  });

  it("encodes ids so a payload cannot steer the path off the app", () => {
    expect(notificationTargetPath({ botId: "../../evil?x=1#y" })).toBe(
      "/app/..%2F..%2Fevil%3Fx%3D1%23y",
    );
    expect(notificationTargetPath({ botId: "https://evil.example" })).toBe(
      "/app/https%3A%2F%2Fevil.example",
    );
  });

  function host(pathname: string, desktopFocus?: () => Promise<void>, search = "") {
    return {
      focus: vi.fn(),
      location: { pathname, search },
      dispatchEvent: vi.fn((_event: Event) => true),
      kryptonDesktop: desktopFocus
        ? ({ window: { focus: desktopFocus } } as unknown as KryptonDesktop)
        : undefined,
    };
  }

  it("closes the notice, raises the window, asks the desktop to raise it and opens the chat", () => {
    const notice = { close: vi.fn() };
    const navigate = vi.fn();
    const desktopFocus = vi.fn(async () => undefined);
    const target = host("/app/other", desktopFocus);
    openNotificationTarget(notice, "/app/bot_1", navigate, target);
    expect(notice.close).toHaveBeenCalledOnce();
    expect(target.focus).toHaveBeenCalledOnce();
    expect(desktopFocus).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith("/app/bot_1");
  });

  it("does not push a duplicate history entry when the chat is already open", () => {
    const navigate = vi.fn();
    const target = host("/app/bot_1");
    openNotificationTarget({ close: vi.fn() }, "/app/bot_1", navigate, target);
    expect(target.focus).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("jumps the transcript to its newest message, also when the chat is already open", () => {
    for (const pathname of ["/app/bot_1", "/app/other"]) {
      const target = host(pathname);
      openNotificationTarget({ close: vi.fn() }, "/app/bot_1", vi.fn(), target);
      expect(target.dispatchEvent).toHaveBeenCalledOnce();
      expect(target.dispatchEvent.mock.calls[0]?.[0].type).toBe(TRANSCRIPT_LATEST_EVENT);
    }
  });

  it("drops a message-jump query so the chat opens at its end", () => {
    const navigate = vi.fn();
    openChatAtLatest("/app/bot_1", navigate, host("/app/bot_1", undefined, "?m=msg_1"));
    expect(navigate).toHaveBeenCalledWith("/app/bot_1");
  });

  it("works in a browser and on older desktops without the focus bridge", () => {
    const navigate = vi.fn();
    const target = { ...host("/app"), kryptonDesktop: { window: {} } as unknown as KryptonDesktop };
    expect(() =>
      openNotificationTarget({ close: vi.fn() }, "/app/g/grp_1", navigate, target),
    ).not.toThrow();
    openNotificationTarget({ close: vi.fn() }, "/app/g/grp_1", navigate, host("/app"));
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it("swallows a failed desktop focus call", async () => {
    const navigate = vi.fn();
    openNotificationTarget(
      { close: vi.fn() },
      "/app/bot_1",
      navigate,
      host("/app", () => Promise.reject(new Error("gone"))),
    );
    await Promise.resolve();
    expect(navigate).toHaveBeenCalledWith("/app/bot_1");
  });
});
