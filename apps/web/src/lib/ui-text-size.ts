// Krypton fork, October 2026: the text size, saved per browser or desktop app, not per account.
import type { TextSize } from "@krypton/ui-tokens";
import { normalizeTextSize, TEXT_SIZE_SCALE, UI_TEXT_SIZE_STORAGE_KEY } from "@krypton/ui-tokens";

export type { TextSize };

const listeners = new Set<() => void>();
let memoryPreference: TextSize | null = null;

function getLocalStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readUiTextSize(
  storage: Pick<Storage, "getItem"> | null = getLocalStorage(),
): TextSize {
  if (!storage) return "default";
  try {
    return normalizeTextSize(storage.getItem(UI_TEXT_SIZE_STORAGE_KEY));
  } catch {
    return "default";
  }
}

export function persistUiTextSize(
  size: TextSize,
  storage: Pick<Storage, "setItem"> | null = getLocalStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(UI_TEXT_SIZE_STORAGE_KEY, normalizeTextSize(size));
  } catch {
    // Keep the in-memory choice when local storage is unavailable or blocked.
  }
}

/**
 * Scales the root font size, so every rem (Tailwind's text and spacing, and the px text sizes the
 * build turns into rem) follows. A percentage keeps the browser's own font size setting in play.
 * public/theme.js does the same before the first paint.
 */
export function applyUiTextSize(
  size: TextSize,
  root: HTMLElement | null = typeof document !== "undefined" ? document.documentElement : null,
): void {
  if (!root) return;
  root.style.fontSize = size === "default" ? "" : `${Math.round(TEXT_SIZE_SCALE[size] * 100)}%`;
  root.dataset.textSize = size;
}

export function getUiTextSize(): TextSize {
  return memoryPreference ?? readUiTextSize();
}

export function setUiTextSize(size: TextSize): TextSize {
  memoryPreference = normalizeTextSize(size);
  persistUiTextSize(memoryPreference);
  applyUiTextSize(memoryPreference);
  for (const listener of listeners) listener();
  return memoryPreference;
}

export function subscribeUiTextSize(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
