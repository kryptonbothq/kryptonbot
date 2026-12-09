import type { ActivationArguments, NotificationConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
  activationPath,
  createDesktopNotifications,
  notificationPath,
  parseNotificationRequest,
  toastXml,
} from "./notifications.js";

function fakeApi(supported = true) {
  const created: FakeNotification[] = [];
  let activation: ((details: ActivationArguments) => void) | undefined;
  class FakeNotification {
    listeners = new Map<string, () => void>();
    show = vi.fn();
    close = vi.fn(() => this.listeners.get("close")?.());
    constructor(readonly options: NotificationConstructorOptions) {
      created.push(this);
    }
    on(event: string, listener: () => void) {
      this.listeners.set(event, listener);
      return this;
    }
    static isSupported = () => supported;
    static handleActivation = (callback: (details: ActivationArguments) => void) => {
      activation = callback;
    };
  }
  return {
    api: FakeNotification,
    created,
    activate: (args: string) => activation?.({ type: "click", arguments: args }),
  };
}

const request = { title: "Ada", body: "done", tag: "thr_1", path: "/app/bot_1" };

describe("desktop notification paths", () => {
  it("accepts only in-app chat paths", () => {
    expect(notificationPath("/app/bot_1")).toBe("/app/bot_1");
    expect(notificationPath("/app/g/grp_1")).toBe("/app/g/grp_1");
    expect(notificationPath("/app/..%2Fx")).toBe("/app/..%2Fx");
    for (const bad of [
      "https://evil.example/app",
      "/app/../admin",
      "/app/..",
      "/app/%2e%2e",
      "/app/g/%2E",
      "/app/a?x=1",
      "//evil",
      "/settings",
      1,
    ]) {
      expect(notificationPath(bad)).toBeNull();
    }
  });

  it("rejects malformed requests and trims long text", () => {
    expect(parseNotificationRequest(null)).toBeNull();
    expect(parseNotificationRequest({ ...request, path: "https://evil.example" })).toBeNull();
    expect(parseNotificationRequest({ ...request, title: 1 })).toBeNull();
    expect(parseNotificationRequest({ ...request, body: "x".repeat(5_000) })?.body).toHaveLength(
      1_000,
    );
  });

  it("escapes the toast XML and carries the chat path in its launch arguments", () => {
    const xml = toastXml("id_1", { ...request, title: `<b>"A&B"</b>` });
    expect(xml).toContain("&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;");
    const launch = /launch="([^"]*)"/.exec(xml)?.[1]?.replaceAll("&amp;", "&") ?? "";
    expect(activationPath({ arguments: launch })).toBe("/app/bot_1");
    expect(launch).toContain("tag=id_1");
  });

  it("ignores activations without a valid chat path", () => {
    expect(activationPath({ arguments: "" })).toBeNull();
    expect(activationPath({ arguments: "type=click&path=https%3A%2F%2Fevil.example" })).toBeNull();
  });
});

describe("createDesktopNotifications", () => {
  it("opens the chat when the visible toast is clicked", () => {
    const { api, created } = fakeApi();
    const open = vi.fn();
    const notifications = createDesktopNotifications({
      Notification: api,
      platform: "darwin",
      open,
    });
    expect(notifications.show(request)).toBe(true);
    expect(created[0]?.show).toHaveBeenCalledOnce();
    expect(created[0]?.options.toastXml).toBeUndefined();
    created[0]?.listeners.get("click")?.();
    expect(open).toHaveBeenCalledWith("/app/bot_1");
  });

  it("opens the chat from a Windows Action Center click after the toast object is gone", () => {
    const { api, created, activate } = fakeApi();
    const open = vi.fn();
    const notifications = createDesktopNotifications({
      Notification: api,
      platform: "win32",
      open,
      newId: () => "id_1",
    });
    notifications.show(request);
    const xml = created[0]?.options.toastXml ?? "";
    expect(created[0]?.options.id).toBe("id_1");
    created[0]?.listeners.get("close")?.(); // toast timed out
    activate(/launch="([^"]*)"/.exec(xml)?.[1]?.replaceAll("&amp;", "&") ?? "");
    expect(open).toHaveBeenCalledWith("/app/bot_1");
    activate("");
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("creates the presenter at startup on Windows so the COM activator is registered", () => {
    const { api } = fakeApi();
    const isSupported = vi.spyOn(api, "isSupported");
    createDesktopNotifications({ Notification: api, platform: "darwin", open: vi.fn() });
    expect(isSupported).not.toHaveBeenCalled();
    createDesktopNotifications({ Notification: api, platform: "win32", open: vi.fn() });
    expect(isSupported).toHaveBeenCalledTimes(1);
  });

  it("replaces an earlier notification for the same chat", () => {
    const { api, created } = fakeApi();
    const notifications = createDesktopNotifications({
      Notification: api,
      platform: "linux",
      open: vi.fn(),
    });
    notifications.show(request);
    notifications.show(request);
    expect(created[0]?.close).toHaveBeenCalledOnce();
    expect(created[1]?.close).not.toHaveBeenCalled();
  });

  it("reports false when the system cannot show notifications", () => {
    const { api, created } = fakeApi(false);
    const notifications = createDesktopNotifications({
      Notification: api,
      platform: "win32",
      open: vi.fn(),
    });
    expect(notifications.show(request)).toBe(false);
    expect(created).toHaveLength(0);
  });
});
