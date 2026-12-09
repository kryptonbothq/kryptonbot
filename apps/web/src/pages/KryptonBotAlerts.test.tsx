// Krypton fork, November 2026: Settings > Notifications bot alerts: both switches read the account,
// save at once, and roll back with a toast when the save fails.
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KryptonBotAlertSettings } from "./KryptonBotAlerts";

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
const rpc = vi.hoisted(() => ({
  me: vi.fn(),
  preferences: { update: vi.fn() },
}));
vi.mock("@krypton/ui-web", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@krypton/ui-web")>()),
  toast,
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../lib/query/space-rpc", () => ({ useSpaceRpc: () => rpc }));
vi.mock("../lib/query/query", () => ({
  useSpaceQueries: () => ({ me: { queryKey: () => ["me", "test"] } }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  toast.error.mockReset();
  rpc.me.mockReset();
  rpc.preferences.update.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <KryptonBotAlertSettings />
      </QueryClientProvider>,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

const switchFor = (name: string) =>
  host.querySelector<HTMLButtonElement>(`[data-testid="bot-alert-${name}"]`)!;

describe("KryptonBotAlertSettings", () => {
  it("shows both account switches from the account", async () => {
    rpc.me.mockResolvedValue({ notifyBotReplies: false, notifyBotNeeds: true });
    await mount();
    expect(switchFor("notifyBotReplies").getAttribute("aria-checked")).toBe("false");
    expect(switchFor("notifyBotNeeds").getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).toContain("Every bot reply");
    expect(host.textContent).toContain("When a bot needs me");
    expect(switchFor("notifyBotNeeds").getAttribute("aria-describedby")).toBeTruthy();
  });

  it("treats an older server without the switches as all on", async () => {
    rpc.me.mockResolvedValue({});
    await mount();
    expect(switchFor("notifyBotReplies").getAttribute("aria-checked")).toBe("true");
    expect(switchFor("notifyBotNeeds").getAttribute("aria-checked")).toBe("true");
  });

  it("saves one switch at once", async () => {
    rpc.me.mockResolvedValue({ notifyBotReplies: true, notifyBotNeeds: true });
    rpc.preferences.update.mockResolvedValue({ notifyBotReplies: true, notifyBotNeeds: false });
    await mount();
    await act(async () => switchFor("notifyBotNeeds").click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(rpc.preferences.update).toHaveBeenCalledWith({ notifyBotNeeds: false });
    expect(switchFor("notifyBotNeeds").getAttribute("aria-checked")).toBe("false");
  });

  it("rolls back and tells the user when the save fails", async () => {
    rpc.me.mockResolvedValue({ notifyBotReplies: true, notifyBotNeeds: true });
    rpc.preferences.update.mockRejectedValue(new Error("offline"));
    await mount();
    await act(async () => switchFor("notifyBotReplies").click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(switchFor("notifyBotReplies").getAttribute("aria-checked")).toBe("true");
    expect(toast.error).toHaveBeenCalledWith("Could not save your alert settings. Try again.");
  });

  it("keeps the switches off until the account loads", async () => {
    rpc.me.mockReturnValue(new Promise(() => {}));
    await mount();
    const replies = switchFor("notifyBotReplies");
    expect(
      replies.hasAttribute("data-disabled") || replies.getAttribute("aria-disabled") === "true",
    ).toBe(true);
  });
});
