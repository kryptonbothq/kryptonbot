// @vitest-environment jsdom
import { UI_TEXT_SIZE_STORAGE_KEY } from "@krypton/ui-tokens";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyUiTextSize,
  getUiTextSize,
  persistUiTextSize,
  readUiTextSize,
  setUiTextSize,
  subscribeUiTextSize,
} from "./ui-text-size";

afterEach(() => {
  vi.unstubAllGlobals();
  setUiTextSize("default");
  localStorage.clear();
});

describe("text size preference", () => {
  it("defaults to Default and ignores unknown stored values", () => {
    expect(UI_TEXT_SIZE_STORAGE_KEY).toBe("krypton.uiTextSize");
    expect(readUiTextSize(null)).toBe("default");
    expect(readUiTextSize({ getItem: () => null })).toBe("default");
    expect(readUiTextSize({ getItem: () => "huge" })).toBe("default");
    expect(readUiTextSize({ getItem: () => " LARGER " })).toBe("larger");
    expect(readUiTextSize({ getItem: () => "small" })).toBe("small");
  });

  it("scales the root font size, and Default clears it", () => {
    const root = document.createElement("html");
    applyUiTextSize("larger", root);
    expect(root.style.fontSize).toBe("125%");
    expect(root.dataset.textSize).toBe("larger");
    applyUiTextSize("small", root);
    expect(root.style.fontSize).toBe("90%");
    applyUiTextSize("large", root);
    expect(root.style.fontSize).toBe("112%");
    applyUiTextSize("default", root);
    expect(root.style.fontSize).toBe("");
    expect(root.dataset.textSize).toBe("default");
    expect(() => applyUiTextSize("large", null)).not.toThrow();
  });

  it("saves on this device, applies at once and tells subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeUiTextSize(listener);

    expect(setUiTextSize("large")).toBe("large");
    expect(getUiTextSize()).toBe("large");
    expect(localStorage.getItem(UI_TEXT_SIZE_STORAGE_KEY)).toBe("large");
    expect(document.documentElement.style.fontSize).toBe("112%");
    expect(listener).toHaveBeenCalledOnce();

    unsubscribe();
    setUiTextSize("default");
    expect(document.documentElement.style.fontSize).toBe("");
    expect(listener).toHaveBeenCalledOnce();
  });

  it("keeps working when storage is blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readUiTextSize(blocked)).toBe("default");
    expect(() => persistUiTextSize("larger", blocked)).not.toThrow();
    vi.stubGlobal("localStorage", blocked);
    expect(() => setUiTextSize("larger")).not.toThrow();
    expect(getUiTextSize()).toBe("larger");
  });
});
