// Krypton fork, October 2026: the composer's context ring and its usage + quick settings sheet.
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  push: vi.fn(),
  openURL: vi.fn(),
}));

const format = (message: string, values?: Record<string, string | number>) =>
  message.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? ""));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: format, locale: "en" }) }));
vi.mock("./native/native", () => ({
  useMobileTokens: () => ({
    foreground: "fg",
    mutedForeground: "muted",
    destructive: "red",
    warning: "amber",
    primary: "blue",
    background: "bg",
  }),
}));
vi.mock("./api/api", () => ({ rpc: mocks.rpc }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("react-native-svg", () => ({
  default: ({ children }: { children?: ReactNode }) => createElement("svg", {}, children),
  Circle: () => createElement("circle"),
}));
vi.mock("react-native", () => {
  const Box = ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement("div", { "data-testid": testID }, children);
  return {
    View: Box,
    ScrollView: Box,
    Text: Box,
    Linking: { openURL: mocks.openURL },
    Pressable: ({
      children,
      onPress,
      accessibilityLabel,
      testID,
    }: {
      children?: ReactNode;
      onPress: () => void;
      accessibilityLabel?: string;
      testID?: string;
    }) =>
      createElement(
        "button",
        {
          type: "button",
          onClick: onPress,
          "aria-label": accessibilityLabel,
          "data-testid": testID,
        },
        children,
      ),
  };
});
vi.mock("../components/cards/run-error-sheet-container", () => ({
  RunErrorSheetContainer: ({ children }: { children: ReactNode }) =>
    createElement("section", { "data-testid": "sheet" }, children),
}));
vi.mock("../components/native/sheet-close-button", () => ({ SheetCloseButton: () => null }));
vi.mock("../components/krypton-usage-bar", () => ({
  kryptonUsageTone: () => "normal",
  KryptonUsageBar: ({ label, value, detail }: { label: string; value: string; detail?: string }) =>
    createElement("p", {}, [label, value, detail].filter(Boolean).join(" | ")),
}));
vi.mock("../components/ui/menu-picker", () => ({
  MenuPicker: ({ label, onPress }: { label: string; onPress?: () => void }) =>
    createElement("button", { type: "button", "aria-label": label, onClick: onPress }, label),
}));
vi.mock("../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("../components/computers/computer-mode-picker", () => ({ ComputerModePicker: () => null }));
vi.mock("../components/native/native-switch", () => ({
  NativeSwitch: ({
    accessibilityLabel,
    value,
    onValueChange,
  }: {
    accessibilityLabel: string;
    value: boolean;
    onValueChange: (value: boolean) => void;
  }) =>
    createElement("input", {
      type: "checkbox",
      "aria-label": accessibilityLabel,
      checked: value,
      onChange: () => onValueChange(!value),
    }),
}));

import { ContextRing } from "../components/krypton-context-ring";

const catalog = [
  { provider: "openrouter", id: "sonnet", label: "Sonnet", billing: "", contextWindow: 200_000 },
  { provider: "openai", id: "gpt", label: "GPT", billing: "", contextWindow: 400_000 },
];
const bot = {
  id: "b1",
  modelProvider: null,
  modelId: null,
  modelCredentialId: null,
  thinkingLevel: null,
  computerMode: "team",
  autoSpeak: false,
};
let usage: unknown = null;
let credentials: unknown[] = [];

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.rpc.mockImplementation(async (procedure: string) => {
    if (procedure === "threads/contextUsage") return usage;
    if (procedure === "me") return { defaultProvider: "openrouter", defaultModel: "sonnet" };
    if (procedure === "models/list") return catalog;
    if (procedure === "models/credentials") return credentials;
    if (procedure === "bots/get") return bot;
    return {};
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  usage = null;
  credentials = [];
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
async function render(target: { botId: string } | { groupId: string }) {
  await act(async () => root.render(<ContextRing target={target} working={false} />));
  await settle();
  await settle();
}
const button = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const byText = (text: string) =>
  [...container.querySelectorAll("button")].find((node) => node.textContent === text);

describe("ContextRing (app)", () => {
  it("shows nothing for a group chat without a recorded answer", async () => {
    await render({ groupId: "g1" });
    expect(container.querySelector("[data-testid=context-ring]")).toBeNull();
  });

  it("labels the share used and opens usage and quick settings", async () => {
    usage = {
      provider: "openrouter",
      model: "sonnet",
      runProvider: null,
      runModel: null,
      modelCredentialId: null,
      usedTokens: 50_000,
      recordedAt: "2026-10-30T10:00:00.000Z",
    };
    await render({ botId: "b1" });
    const ring = button("Context 25% used");
    expect(ring).not.toBeNull();
    await act(async () => ring?.click());
    await settle();
    expect(container.textContent).toContain("Context | 25% used | 50K of 200K tokens");
    expect(container.querySelector("[data-testid=chat-quick-settings]")).not.toBeNull();

    const speak = container.querySelector<HTMLInputElement>(
      "input[aria-label='Read replies aloud']",
    );
    await act(async () => speak?.click());
    expect(mocks.rpc).toHaveBeenCalledWith("bots/update", { botId: "b1", autoSpeak: true });

    await act(async () => button("Model")?.click());
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/bot-model",
      params: { botId: "b1", value: "", save: "1" },
    });
  });

  it("offers an empty ring for a bot chat and opens Providers", async () => {
    await render({ botId: "b1" });
    const ring = button("Chat settings and usage");
    expect(ring).not.toBeNull();
    await act(async () => ring?.click());
    await settle();
    await act(async () => byText("See all")?.click());
    expect(mocks.push).toHaveBeenCalledWith("/models");
  });

  it("names the provider for an API key and links its usage page", async () => {
    usage = {
      provider: "openai",
      model: "gpt",
      runProvider: null,
      runModel: null,
      modelCredentialId: "k1",
      usedTokens: 100_000,
      recordedAt: "2026-10-30T10:00:00.000Z",
    };
    credentials = [{ id: "k1", provider: "openai", label: "openai", authKind: "api_key" }];
    await render({ botId: "b1" });
    await act(async () => button("Context 25% used")?.click());
    await settle();
    expect(container.textContent).toContain("Limits are managed by OpenAI.");
    expect(container.textContent).toContain("Open OpenAI usage");
  });

  it("shows no Provider row before the chat has a connection", async () => {
    await render({ botId: "b1" });
    await act(async () => button("Chat settings and usage")?.click());
    await settle();
    expect(container.querySelector("[data-testid=chat-provider-row]")).toBeNull();
  });

  it("names the bot's own connection in the Provider row and hides it when unreadable", async () => {
    credentials = [{ id: "k1", provider: "openai", label: "Work", authKind: "api_key" }];
    const own = { ...bot, modelCredentialId: "k1" };
    mocks.rpc.mockImplementation(async (procedure: string) => {
      if (procedure === "models/list") return catalog;
      if (procedure === "models/credentials") return credentials;
      if (procedure === "bots/get") return own;
      return procedure === "me" ? { defaultProvider: "openrouter", defaultModel: "sonnet" } : null;
    });
    await render({ botId: "b1" });
    await act(async () => button("Chat settings and usage")?.click());
    await settle();
    const row = container.querySelector<HTMLButtonElement>("[data-testid=chat-provider-row]");
    expect(row?.textContent).toContain("openai (Work)");
    await act(async () => row?.click());
    expect(mocks.push).toHaveBeenCalledWith({ pathname: "/models", params: { focus: "k1" } });
    credentials = [];
    await act(async () => root.render(<ContextRing target={{ botId: "b1" }} working />));
    await act(async () => root.render(<ContextRing target={{ botId: "b1" }} working={false} />));
    await settle();
  });
});
