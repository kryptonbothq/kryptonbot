// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const store = vi.hoisted(() => new Map<string, string>());
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (key: string) => store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    store.set(key, value);
  }),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(styles: T) => styles },
  View: ({
    children,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
  }) => <section aria-label={accessibilityLabel}>{children}</section>,
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsLabel: ({ children }: { children: string }) => <h2>{children}</h2>,
  SettingsFooter: ({ children }: { children: string }) => <p>{children}</p>,
}));
vi.mock("../components/native/native-segmented-control", () => ({
  NativeSegmentedControl: ({
    options,
    value,
    onChange,
  }: {
    options: { value: string; label: string }[];
    value: string;
    onChange: (value: string) => void;
  }) => (
    <div>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  ),
}));

import { UI_TEXT_SIZE_STORAGE_KEY } from "@krypton/ui-tokens";
import { TextSizeSetting } from "../components/text-size-setting";
import { getCachedTextSize, loadTextSize, setTextSize } from "./text-size";

let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  await setTextSize("default");
  store.clear();
});

it("offers four sizes and saves the choice on this device", async () => {
  const container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root?.render(<TextSizeSetting />));

  expect(container.querySelector("h2")?.textContent).toBe("Text size");
  expect(container.querySelector("p")?.textContent).toBe("Saved on this device only.");
  const buttons = [...container.querySelectorAll("button")];
  expect(buttons.map((button) => button.textContent)).toEqual([
    "Small",
    "Default",
    "Large",
    "Larger",
  ]);
  expect(buttons[1]?.getAttribute("aria-pressed")).toBe("true");

  await act(async () => buttons[3]?.click());
  expect(getCachedTextSize()).toBe("larger");
  expect(store.get(UI_TEXT_SIZE_STORAGE_KEY)).toBe("larger");
  expect(buttons[3]?.getAttribute("aria-pressed")).toBe("true");
});

it("loads the saved size, and falls back to Default for unknown or unreadable values", async () => {
  store.set(UI_TEXT_SIZE_STORAGE_KEY, "small");
  expect(await loadTextSize()).toBe("small");
  store.set(UI_TEXT_SIZE_STORAGE_KEY, "enormous");
  expect(await loadTextSize()).toBe("default");

  const secureStore = await import("expo-secure-store");
  vi.mocked(secureStore.setItemAsync).mockRejectedValueOnce(new Error("locked"));
  await expect(setTextSize("large")).resolves.toBe("large");
  expect(getCachedTextSize()).toBe("large");
});
