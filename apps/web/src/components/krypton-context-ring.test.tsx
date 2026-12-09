// Krypton fork, October 2026: the composer's context ring and its usage popover.
// @vitest-environment jsdom
import type { Bot, ThreadContextUsage } from "@krypton/contracts";
import { chatContextView } from "@krypton/core";
import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelCredential } from "../lib/models/model-auth";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
    i18n: { locale: "en" },
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
const rpc = vi.hoisted(() => ({
  threads: { contextUsage: vi.fn() },
  models: { list: vi.fn(), credentials: vi.fn(), subscriptionUsage: vi.fn() },
}));
vi.mock("../lib/query/space-rpc", () => ({ useSpaceRpc: () => rpc, useBoundSpaceId: () => null }));
vi.mock("../lib/query/query", () => {
  const key = (fn: () => unknown, ...path: string[]) => ({
    queryKey: (options?: { input?: unknown }) => [...path, options?.input ?? null],
    queryOptions: (options?: { input?: unknown }) => ({
      queryKey: [...path, options?.input ?? null],
      queryFn: fn,
    }),
  });
  const queries = {
    threads: { contextUsage: key(() => null, "threads", "contextUsage") },
    models: {
      list: key(() => rpc.models.list(), "models", "list"),
      credentials: key(() => rpc.models.credentials(), "models", "credentials"),
    },
    me: key(() => ({ defaultProvider: "openrouter", defaultModel: "sonnet" }), "me"),
    voice: { voices: key(() => [], "voice", "voices") },
  };
  return { useSpaceQueries: () => queries };
});

import { ContextRing, ContextUsageDetails } from "./krypton-context-ring";

i18n.loadAndActivate({ locale: "en", messages: {} });
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= () => undefined;
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
})) as unknown as typeof window.matchMedia;

const catalog = [
  { provider: "openrouter", id: "sonnet", label: "Sonnet", billing: "", contextWindow: 200_000 },
  { provider: "anthropic", id: "opus", label: "Opus", billing: "", contextWindow: 200_000 },
  { provider: "openai", id: "gpt", label: "GPT", billing: "", contextWindow: 400_000 },
];
const claude: ModelCredential = {
  id: "c1",
  provider: "anthropic",
  label: "Claude",
  hasKey: true,
  isDefault: false,
  authKind: "oauth",
};
const openaiKey: ModelCredential = { ...claude, id: "k1", provider: "openai", authKind: "api_key" };
const usage = (over: Partial<NonNullable<ThreadContextUsage>> = {}): ThreadContextUsage => ({
  provider: "openrouter",
  model: "sonnet",
  runProvider: null,
  runModel: null,
  modelCredentialId: null,
  usedTokens: 50_000,
  recordedAt: "2026-10-30T10:00:00.000Z",
  ...over,
});

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
  vi.clearAllMocks();
});

async function render(node: ReactElement) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () =>
    root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
  return container;
}

describe("ContextRing", () => {
  it("stays hidden until the chat has a recorded answer", async () => {
    rpc.threads.contextUsage.mockResolvedValue(null);
    const container = await render(
      <ContextRing target={{ botId: "b1" }} running={false} onOpenUsage={() => undefined} />,
    );
    expect(container.querySelector("[data-testid=context-ring]")).toBeNull();
    expect(rpc.models.list).not.toHaveBeenCalled();
  });

  it("stays hidden when the model's context window is unknown", async () => {
    rpc.threads.contextUsage.mockResolvedValue(usage({ model: "mystery" }));
    rpc.models.list.mockResolvedValue(catalog);
    const container = await render(
      <ContextRing target={{ botId: "b1" }} running={false} onOpenUsage={() => undefined} />,
    );
    expect(container.querySelector("[data-testid=context-ring]")).toBeNull();
  });

  it("labels the share used and opens the details", async () => {
    rpc.threads.contextUsage.mockResolvedValue(usage({ usedTokens: 170_000 }));
    rpc.models.list.mockResolvedValue(catalog);
    const onOpenUsage = vi.fn();
    const container = await render(
      <ContextRing target={{ groupId: "g1" }} running={false} onOpenUsage={onOpenUsage} />,
    );
    const ring = container.querySelector<HTMLButtonElement>("[data-testid=context-ring]");
    expect(ring?.getAttribute("aria-label")).toBe("Context 85% used");
    expect(ring?.dataset.tone).toBe("warning");
    expect(rpc.threads.contextUsage).toHaveBeenCalledWith({ groupId: "g1" });
    await act(async () => ring?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(document.body.textContent).toContain("170K of 200K tokens");
    const view = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent === "See all",
    );
    await act(async () => view?.click());
    expect(onOpenUsage).toHaveBeenCalledOnce();
  });

  it("refreshes after a run finishes", async () => {
    rpc.threads.contextUsage.mockResolvedValue(usage());
    rpc.models.list.mockResolvedValue(catalog);
    const container = document.createElement("div");
    const root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const node = (running: boolean) => (
      <QueryClientProvider client={client}>
        <ContextRing target={{ botId: "b1" }} running={running} onOpenUsage={() => undefined} />
      </QueryClientProvider>
    );
    await act(async () => root.render(node(true)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(rpc.threads.contextUsage).toHaveBeenCalledTimes(1);
    await act(async () => root.render(node(false)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(rpc.threads.contextUsage).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
  });
});

describe("ContextRing chat settings", () => {
  const bot = {
    id: "b1",
    name: "Bot",
    modelProvider: "openrouter",
    modelId: "sonnet",
    modelCredentialId: null,
    thinkingLevel: null,
    computerMode: "team",
    autoSpeak: false,
    voiceId: null,
  } as unknown as Bot;

  async function openSettings(width = 1024, over: Partial<Bot> = {}, credentials: unknown[] = []) {
    window.innerWidth = width;
    rpc.threads.contextUsage.mockResolvedValue(null);
    rpc.models.list.mockResolvedValue([
      { ...catalog[0], thinkingLevels: ["off", "low", "medium", "high"] },
    ]);
    rpc.models.credentials.mockResolvedValue(credentials);
    const onSaveBot = vi.fn(async () => undefined);
    const onOpenChatSettings = vi.fn();
    const onOpenUsage = vi.fn();
    const container = await render(
      <ContextRing
        target={{ botId: "b1" }}
        running={false}
        onOpenUsage={onOpenUsage}
        bot={{ ...bot, ...over }}
        onSaveBot={onSaveBot}
        onOpenChatSettings={onOpenChatSettings}
      />,
    );
    const ring = container.querySelector<HTMLButtonElement>("[data-testid=context-ring]");
    expect(ring?.getAttribute("aria-label")).toBe("Chat settings and usage");
    await act(async () => ring?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    return { onSaveBot, onOpenChatSettings, onOpenUsage };
  }

  it("shows an empty ring for a bot chat and saves quick settings at once", async () => {
    const { onSaveBot, onOpenChatSettings } = await openSettings();
    expect(document.body.querySelector("[data-testid=chat-quick-settings]")).not.toBeNull();
    const thinking = document.body.querySelector<HTMLSelectElement>("select[id$=-thinking]");
    expect(thinking).not.toBeNull();
    await act(async () => {
      thinking!.value = "high";
      thinking!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onSaveBot).toHaveBeenCalledWith({ thinkingLevel: "high" });
    const speak = document.body.querySelector<HTMLElement>("[role=switch]");
    await act(async () => speak?.click());
    expect(onSaveBot).toHaveBeenCalledWith({ autoSpeak: true });
    const all = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent === "All chat settings",
    );
    await act(async () => all?.click());
    expect(onOpenChatSettings).toHaveBeenCalledOnce();
  });

  it("shows and saves a dedicated computer under its real value", async () => {
    const { onSaveBot } = await openSettings(1024, { computerMode: "dedicated" });
    const computer = document.body.querySelector<HTMLSelectElement>("select[id$=-computer]");
    expect(computer?.value).toBe("dedicated");
    await act(async () => {
      computer!.value = "team";
      computer!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onSaveBot).toHaveBeenCalledWith({ computerMode: "team" });
    await act(async () => {
      computer!.value = "dedicated";
      computer!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onSaveBot).toHaveBeenCalledWith({ computerMode: "dedicated" });
  });

  it("shows a bot's own sign-in limits before its first answer", async () => {
    rpc.models.subscriptionUsage.mockResolvedValue({
      fiveHour: { usedPercent: 42, resetsAt: null },
      weekly: null,
      state: "ok",
      checkedAt: "2026-10-30T10:00:00.000Z",
    });
    await openSettings(1024, { modelCredentialId: "c1" }, [claude]);
    expect(rpc.models.subscriptionUsage).toHaveBeenCalledWith({ credentialId: "c1" });
    expect(document.body.textContent).toContain("5-hour");
    unmount?.();
    unmount = undefined;
    // A connection that is gone: unavailable.
    await openSettings(1024, { modelCredentialId: "gone" }, [claude]);
    expect(document.body.textContent).toContain("Usage unavailable right now");
  });

  it("names the connection in a Provider row after Model and opens it in Providers", async () => {
    const named = { ...claude, label: "ravgrg" };
    rpc.models.subscriptionUsage.mockResolvedValue(null);
    const { onOpenUsage } = await openSettings(1024, { modelCredentialId: "c1" }, [named]);
    const row = document.body.querySelector<HTMLButtonElement>("[data-testid=chat-provider-row]");
    expect(row?.textContent).toContain("Provider");
    expect(row?.textContent).toContain("Claude subscription (ravgrg)");
    expect(row?.getAttribute("aria-label")).toBe("Open Providers: Claude subscription (ravgrg)");
    const settings = document.body.querySelector("[data-testid=chat-quick-settings]")!;
    const model = settings.querySelector("button[id$=-model]")!;
    expect(model.compareDocumentPosition(row!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => row?.click());
    expect(onOpenUsage).toHaveBeenCalledWith("c1");
  });

  it("offers a model search even for a short list", async () => {
    await openSettings();
    const model = document.body.querySelector<HTMLButtonElement>("button[id$=-model]");
    await act(async () => model?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(document.body.querySelector("[aria-label='Search models']")).not.toBeNull();
  });

  it("uses a bottom sheet on phones", async () => {
    await openSettings(375);
    expect(document.body.querySelector("[data-slot=sheet-content]")).not.toBeNull();
    expect(document.body.querySelector("[data-testid=chat-quick-settings]")).not.toBeNull();
    window.innerWidth = 1024;
  });
});

describe("ContextUsageDetails", () => {
  const details = (view: ReturnType<typeof chatContextView>, credential?: ModelCredential) =>
    render(
      <ContextUsageDetails view={view!} credential={credential} onOpenUsage={() => undefined} />,
    );

  it("shows a subscription's 5-hour and weekly windows", async () => {
    rpc.models.subscriptionUsage.mockResolvedValue({
      fiveHour: { usedPercent: 42, resetsAt: null },
      weekly: { usedPercent: 10, resetsAt: null },
      state: "ok",
      checkedAt: "2026-10-30T10:00:00.000Z",
    });
    const view = chatContextView(
      usage({ provider: "anthropic", model: "opus", modelCredentialId: "c1", usedTokens: 195_000 }),
      catalog,
      [claude],
    );
    const container = await details(view, claude);
    expect(rpc.models.subscriptionUsage).toHaveBeenCalledWith({ credentialId: "c1" });
    expect(container.textContent).toContain("5-hour");
    expect(container.textContent).toContain("42% used");
    expect(container.textContent).toContain("Weekly");
    expect(container.querySelector("[data-slot=context-full-hint]")).not.toBeNull();
  });

  it("opens the serving provider's connection from See all", async () => {
    rpc.models.subscriptionUsage.mockResolvedValue({
      fiveHour: null,
      weekly: { usedPercent: 40, resetsAt: null },
      state: "ok",
      checkedAt: "2026-10-30T10:00:00.000Z",
    });
    const open = vi.fn();
    const seeAll = (container: HTMLElement) =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === "See all");
    const view = chatContextView(
      usage({ provider: "anthropic", model: "opus", modelCredentialId: "c1" }),
      catalog,
      [claude],
    );
    const sub = await render(
      <ContextUsageDetails view={view!} credential={claude} onOpenUsage={open} />,
    );
    await act(async () => seeAll(sub)?.click());
    expect(open).toHaveBeenLastCalledWith("c1");
  });

  it("points an API key at its provider", async () => {
    const view = chatContextView(
      usage({ provider: "openai", model: "gpt", modelCredentialId: "k1" }),
      catalog,
      [openaiKey],
    );
    const container = await details(view, openaiKey);
    expect(container.textContent).toContain("Limits are managed by OpenAI");
    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "https://platform.openai.com/usage",
    );
    expect(rpc.models.subscriptionUsage).not.toHaveBeenCalled();
    const open = vi.fn();
    const noCredential = await render(<ContextUsageDetails view={view!} onOpenUsage={open} />);
    await act(async () =>
      [...noCredential.querySelectorAll("button")]
        .find((b) => b.textContent === "See all")
        ?.click(),
    );
    expect(open).toHaveBeenLastCalledWith(null);
  });
});
