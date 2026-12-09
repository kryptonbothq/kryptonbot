// @vitest-environment jsdom
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  last: null as unknown,
  listener: null as ((response: unknown) => void) | null,
  remove: vi.fn(),
}));

vi.mock("expo-notifications", () => ({
  DEFAULT_ACTION_IDENTIFIER: "default",
  addNotificationResponseReceivedListener: vi.fn((listener: (response: unknown) => void) => {
    state.listener = listener;
    return { remove: state.remove };
  }),
  clearLastNotificationResponse: vi.fn(),
  getLastNotificationResponse: vi.fn(() => state.last),
  useLastNotificationResponse: () => state.last,
}));
// No chat stack in the root state, so a tap pushes the thread onto the router (upstream opens it in the stack).
vi.mock("expo-router", () => ({
  router: { push: vi.fn() },
  useNavigationContainerRef: () => ({
    getRootState: () => ({
      stale: false,
      type: "tab",
      key: "root",
      index: 0,
      routeNames: [],
      routes: [],
    }),
    dispatch: vi.fn(),
  }),
}));
vi.mock("expo-router/react-navigation", () => ({ CommonActions: { reset: vi.fn() } }));
vi.mock("./api/session", () => ({
  currentSessionGeneration: () => 1,
  snapshotSessionToken: vi.fn(async () => ({ ok: true, value: "token" })),
}));
vi.mock("./settings/settings-sheet", () => ({ closeSettingsSheet: vi.fn() }));

import { router } from "expo-router";
import { threadRouteId } from "./notifications/notification-open";
import { useNotificationResponses } from "./notifications/open-notification";

function tap(id: string, data: Record<string, unknown>) {
  return {
    actionIdentifier: "default",
    notification: { request: { identifier: id, content: { data } } },
  };
}

function Probe({ enabled }: { enabled: boolean }) {
  useNotificationResponses(enabled);
  return null;
}

let root: Root;
const flush = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  vi.clearAllMocks();
  state.last = null;
  state.listener = null;
  root = createRoot(document.createElement("div"));
});

afterEach(() => act(() => root.unmount()));

it("opens the tap that cold-started the app once the app is ready, not before", async () => {
  state.last = tap("cold-1", { botId: "bot-1", threadId: "thread-1" });
  act(() => root.render(createElement(Probe, { enabled: false })));
  await flush();
  expect(router.push).not.toHaveBeenCalled();

  act(() => root.render(createElement(Probe, { enabled: true })));
  await flush();
  expect(router.push).toHaveBeenCalledWith(
    { pathname: "/thread", params: { botId: "bot-1", threadId: "thread-1" } },
    { dangerouslySingular: threadRouteId, withAnchor: true },
  );
});

it("opens a group tap from a running app (foreground/background) in the group chat", async () => {
  act(() => root.render(createElement(Probe, { enabled: true })));
  state.listener?.(tap("warm-1", { botId: "bot-1", groupId: "group-1", threadId: "thread-9" }));
  await flush();
  expect(router.push).toHaveBeenCalledTimes(1);
  expect(router.push).toHaveBeenCalledWith(
    { pathname: "/group-thread", params: { groupId: "group-1", threadId: "thread-9" } },
    { dangerouslySingular: threadRouteId, withAnchor: true },
  );
  act(() => root.unmount());
  expect(state.remove).toHaveBeenCalledOnce();
  root = createRoot(document.createElement("div"));
});
