// Krypton fork, October 2026: Providers rows show the provider's logo and the subscription plan.
// @vitest-environment jsdom
import type { ModelCredential } from "@krypton/contracts";
import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Alert: { alert: vi.fn(), prompt: vi.fn() },
  Platform: { OS: "ios" },
  StyleSheet: { create: <T,>(styles: T) => styles },
  View: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  Text: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
}));
vi.mock("react-native-svg", () => ({
  default: ({ children }: { children?: ReactNode }) =>
    createElement("svg", { "data-testid": "logo" }, children),
  Path: ({ d }: { d: string }) => createElement("path", { d }),
}));
vi.mock("./native/native", () => ({
  native: { label: "#000", fillPressed: "#eee" },
  useThemedStyles: (create: () => unknown) => create(),
  useMobileTokens: () => ({ mutedForeground: "#888" }),
}));
vi.mock("../components/native/native-switch", () => ({
  NativeSwitch: ({
    value,
    onValueChange,
    accessibilityLabel,
  }: {
    value: boolean;
    onValueChange: (value: boolean) => void;
    accessibilityLabel?: string;
  }) =>
    createElement("button", {
      type: "button",
      role: "switch",
      "aria-checked": String(value),
      "aria-label": accessibilityLabel,
      onClick: () => onValueChange(!value),
    }),
}));
vi.mock("../components/native/native-symbol", () => ({
  NativeSymbol: ({ ios }: { ios: string }) => createElement("span", { "data-symbol": ios }),
}));
vi.mock("./i18n/i18n", () => ({
  useI18n: () => ({ t: (text: string) => text }),
}));
vi.mock("./models/model-disconnect", () => ({ useConfirmModelDisconnect: () => vi.fn() }));
const menus = vi.hoisted(
  () => new Map<string, { actions: { id?: string }[]; onAction: (id: string) => void }>(),
);
vi.mock("../components/models/model-role-settings", () => ({
  RowMenu: ({
    children,
    title,
    actions,
    onAction,
  }: {
    children?: ReactNode;
    title: string;
    actions: { id?: string }[];
    onAction: (id: string) => void;
  }) => {
    menus.set(title, { actions, onAction });
    return children;
  },
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  SettingsRow: ({
    title,
    detail,
    leading,
    trailing,
    dimTitle,
  }: {
    title: string;
    detail?: string;
    leading?: ReactNode;
    trailing?: ReactNode;
    dimTitle?: boolean;
  }) =>
    createElement(
      "div",
      { "data-row": title, "data-dimmed": dimTitle ? "true" : undefined },
      leading,
      createElement("b", null, title),
      detail ? createElement("i", null, detail) : null,
      trailing,
    ),
}));

import { ModelProviders } from "../components/models/model-providers";

const credential = (overrides: Partial<ModelCredential>): ModelCredential => ({
  id: "cred",
  provider: "anthropic",
  label: "Claude subscription",
  hasKey: true,
  isDefault: false,
  authKind: "oauth",
  ...overrides,
});

let unmount: (() => void) | undefined;
afterEach(() => unmount?.());

async function render(
  credentials: ModelCredential[],
  onReorder: (ids: string[]) => void = () => undefined,
  extra: Record<string, unknown> = {},
) {
  const container = document.createElement("div");
  const root = createRoot(container);
  unmount = () => act(() => root.unmount());
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () =>
    root.render(
      createElement(ModelProviders, {
        catalog: [],
        credentials,
        onManage: () => undefined,
        onAdd: () => undefined,
        onRename: () => undefined,
        onDisconnect: () => undefined,
        onReorder,
        ...extra,
      }),
    ),
  );
  return container;
}

describe("ModelProviders rows", () => {
  it("shows each provider's logo and the plan of a subscription sign-in", async () => {
    const container = await render([
      credential({ id: "a", planTier: "Max 20x" }),
      credential({
        id: "b",
        provider: "openai-codex",
        label: "ChatGPT subscription",
        planTier: "Plus",
      }),
    ]);
    const rows = [...container.querySelectorAll('[data-row]:not([data-row="Add provider"])')];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.querySelector('[data-testid="logo"]')).not.toBeNull();
    expect(rows[0]?.textContent).toContain("Max 20x");
    expect(rows[1]?.textContent).toContain("Plus");
  });

  it("shows no plan without one, for an API key, or when the sign-in must reconnect", async () => {
    const container = await render([
      credential({ id: "a", label: "anthropic" }),
      credential({
        id: "b",
        provider: "deepseek",
        label: "DeepSeek",
        authKind: "api_key",
        planTier: "Pro",
      }),
      credential({ id: "c", provider: "openai-codex", reconnectRequired: true, planTier: "Pro" }),
    ]);
    const rows = [...container.querySelectorAll('[data-row]:not([data-row="Add provider"])')];
    // No plan: no detail line (the per-row model count is gone).
    expect(rows[0]?.querySelector("i")).toBeNull();
    expect(rows[1]?.textContent).not.toContain("Pro");
    expect(rows[2]?.textContent).toContain("Sign in again");
    expect(rows[2]?.textContent).not.toContain("Pro");
    // A provider without a bundled mark keeps its readable first letter.
    expect(rows[1]?.querySelector('[data-testid="logo"]')).toBeNull();
    expect(rows[1]?.textContent).toMatch(/^2D/);
  });
});

describe("the Providers order", () => {
  const list = [
    credential({ id: "a", label: "anthropic" }),
    credential({ id: "b", provider: "deepseek", label: "DeepSeek", authKind: "api_key" }),
  ];

  it("saves the whole order with Move up and Move down", async () => {
    const onReorder = vi.fn();
    await render(list, onReorder);
    expect(menus.get("anthropic")?.actions.map((action) => action.id)).toContain("down");
    expect(menus.get("anthropic")?.actions.map((action) => action.id)).not.toContain("up");
    act(() => menus.get("DeepSeek")!.onAction("up"));
    expect(onReorder).toHaveBeenLastCalledWith(["b", "a"]);
  });
});

describe("Providers on/off switches", () => {
  const list = [
    credential({ id: "a", label: "anthropic" }),
    credential({ id: "b", label: "second", enabled: false }),
  ];
  // A second connection's title carries its label: "anthropic (second)".
  const row = (container: HTMLElement, title: string) =>
    container.querySelector(`[data-row="${title}"]`) ??
    container.querySelector(`[data-row$="(${title})"]`);

  it("dims an off connection, says Off, and turns it back on from its switch", async () => {
    const onSetEnabled = vi.fn();
    const container = await render(list, undefined, { onSetEnabled });
    const off = row(container, "second");
    expect(off?.getAttribute("data-dimmed")).toBe("true");
    expect(off?.textContent).toContain("Off · Bots skip it until you turn it on");
    expect(row(container, "anthropic")?.getAttribute("data-dimmed")).toBeNull();
    const toggle = off?.querySelector('[role="switch"]') as HTMLElement;
    expect(toggle.getAttribute("aria-label")).toBe("Use anthropic (second)");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    act(() => toggle.click());
    expect(onSetEnabled).toHaveBeenCalledWith(list[1], true);
  });

  it("names the first connection that is on the primary", async () => {
    const container = await render(
      [
        credential({ id: "a", label: "first", enabled: false }),
        credential({ id: "b", label: "second" }),
      ],
      undefined,
      { onSetEnabled: vi.fn() },
    );
    expect(row(container, "first")?.textContent).not.toContain("Primary");
    expect(row(container, "second")?.textContent).toContain("Primary");
  });

  it("has no switches where the screen gives no way to save them", async () => {
    const container = await render(list);
    expect(container.querySelector('[role="switch"]')).toBeNull();
  });
});
