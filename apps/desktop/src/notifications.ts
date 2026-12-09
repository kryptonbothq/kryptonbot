// Krypton fork, October 2026: chat notifications shown by the main process.
//
// Why not the page's own `new Notification()`: on Windows, Electron drops a web notification once
// its toast times out (the page's `close` fires), so a click on it later from the Action Center no
// longer reaches the page's onclick; Windows only wakes the app's COM activator, with no idea which
// chat it was. A main-process toast carries its chat path in the toast's launch arguments, which
// come back through Notification.handleActivation however late the click is (even after a restart).
import { randomUUID } from "node:crypto";
import type { ActivationArguments, NotificationConstructorOptions } from "electron";

export type DesktopNotificationRequest = { title: string; body: string; tag: string; path: string };

type NativeNotification = {
  on(event: "click" | "close", listener: () => void): unknown;
  show(): void;
  close(): void;
};

export type NotificationApi = {
  new (options: NotificationConstructorOptions): NativeNotification;
  isSupported(): boolean;
  /** Windows only (Electron 45+). */
  handleActivation?: (callback: (details: ActivationArguments) => void) => void;
};

const MAX_TITLE = 256;
const MAX_BODY = 1_000;
const MAX_TAG = 200;

/** Only an in-app chat path: /app, /app/<id> or /app/g/<id>, ids already URI-encoded. */
export function notificationPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 512) return null;
  // An id of only dots (or %2e) would resolve to another route, so it is rejected.
  const match = /^\/app(?:\/g)?(?:\/([A-Za-z0-9._~%-]+))?$/.exec(value);
  if (!match) return null;
  const id = match[1];
  if (id !== undefined && /^(?:\.|%2e)+$/i.test(id)) return null;
  return value;
}

export function parseNotificationRequest(value: unknown): DesktopNotificationRequest | null {
  if (!value || typeof value !== "object") return null;
  const { title, body, tag, path } = value as Record<string, unknown>;
  const safePath = notificationPath(path);
  if (typeof title !== "string" || typeof body !== "string" || typeof tag !== "string") return null;
  if (safePath === null) return null;
  return {
    title: title.slice(0, MAX_TITLE),
    body: body.slice(0, MAX_BODY),
    tag: tag.slice(0, MAX_TAG),
    path: safePath,
  };
}

function xmlEscape(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char] ?? "",
  );
}

/** `tag=` lets Electron match a click to the live object; `path=` survives the object. */
export function toastLaunchArguments(id: string, path: string): string {
  return `type=click&tag=${encodeURIComponent(id)}&path=${encodeURIComponent(path)}`;
}

export function toastXml(id: string, request: DesktopNotificationRequest): string {
  const launch = xmlEscape(toastLaunchArguments(id, request.path));
  return (
    `<toast launch="${launch}" activationType="foreground"><visual><binding template="ToastGeneric">` +
    `<text>${xmlEscape(request.title)}</text><text>${xmlEscape(request.body)}</text>` +
    "</binding></visual></toast>"
  );
}

/** The chat path a Windows toast activation carries, or null for anything else. */
export function activationPath(details: Pick<ActivationArguments, "arguments">): string | null {
  try {
    return notificationPath(new URLSearchParams(details.arguments).get("path"));
  } catch {
    return null;
  }
}

export function createDesktopNotifications({
  Notification,
  platform,
  open,
  newId = randomUUID,
}: {
  Notification: NotificationApi;
  platform: NodeJS.Platform;
  /** Raise the app and open this chat at its newest message. */
  open: (path: string) => void;
  newId?: () => string;
}) {
  // Held so a click on a visible toast still finds its object; one per tag, like the web API.
  const live = new Map<string, NativeNotification>();
  if (platform === "win32") {
    // Electron registers the Windows COM toast activator only when its notification presenter is
    // created, and handleActivation does not create it. Without this, a click on an old Action
    // Center entry (cold start, or before this run showed any toast) never reaches the callback.
    Notification.isSupported();
    // Action Center clicks after the toast left the screen, and clicks that cold-start the app.
    Notification.handleActivation?.((details) => {
      const path = activationPath(details);
      if (path !== null) open(path);
    });
  }
  return {
    show(request: DesktopNotificationRequest): boolean {
      if (!Notification.isSupported()) return false;
      live.get(request.tag)?.close();
      const id = newId();
      const notice = new Notification({
        id,
        title: request.title,
        body: request.body,
        ...(platform === "win32" ? { toastXml: toastXml(id, request) } : {}),
      });
      const release = () => {
        if (live.get(request.tag) === notice) live.delete(request.tag);
      };
      // ponytail: an Action Center click can also fire this alongside handleActivation; opening the
      // same chat twice is a no-op, so no dedupe.
      notice.on("click", () => {
        release();
        open(request.path);
      });
      notice.on("close", release);
      live.set(request.tag, notice);
      notice.show();
      return true;
    },
  };
}
