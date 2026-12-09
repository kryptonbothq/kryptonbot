// Krypton fork, October 2026: the text size, saved on this device, not on the account.
import type { TextSize } from "@krypton/ui-tokens";
import { normalizeTextSize, TEXT_SIZE_SCALE, UI_TEXT_SIZE_STORAGE_KEY } from "@krypton/ui-tokens";
import { useSyncExternalStore } from "react";

export type { TextSize };

// Lazy, so the Text wrapper in text-scale.ts can read the size without loading native modules.
const secureStore = () => import("expo-secure-store");

let memoryPreference: TextSize | null = null;
let writeGeneration = 0;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function getCachedTextSize(): TextSize {
  return memoryPreference ?? "default";
}

export async function loadTextSize(): Promise<TextSize> {
  try {
    memoryPreference = normalizeTextSize(
      await (await secureStore()).getItemAsync(UI_TEXT_SIZE_STORAGE_KEY),
    );
  } catch {
    memoryPreference = memoryPreference ?? "default";
  }
  notify();
  return memoryPreference;
}

export async function setTextSize(size: TextSize): Promise<TextSize> {
  memoryPreference = normalizeTextSize(size);
  const generation = ++writeGeneration;
  // Resize every text before SecureStore resolves.
  notify();
  await persistTextSize(memoryPreference, generation);
  return memoryPreference;
}

async function persistTextSize(size: TextSize, generation: number): Promise<void> {
  try {
    await (await secureStore()).setItemAsync(UI_TEXT_SIZE_STORAGE_KEY, size);
  } catch {
    // Keep the in-memory choice when SecureStore is unavailable.
    return;
  }
  // A newer choice made while this write was in flight wins.
  if (generation !== writeGeneration && memoryPreference !== null) {
    await persistTextSize(memoryPreference, writeGeneration);
  }
}

export function subscribeTextSize(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTextSize(): TextSize {
  return useSyncExternalStore(subscribeTextSize, getCachedTextSize, getCachedTextSize);
}

/** The app's multiplier; the OS text size (Dynamic Type) still multiplies on top of it. */
export function useTextScale(): number {
  return TEXT_SIZE_SCALE[useTextSize()];
}
