// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { createStoredPreference } from "../preferences/stored-preference";

export const TOOL_ACTIVITY_STORAGE_KEY = "krypton.showToolActivity";

/** Krypton shows tool activity live by default; only a saved "off" hides the tool cards. */
export function normalizeToolActivityEnabled(raw: string | null | undefined): boolean {
  return raw?.trim().toLowerCase() !== "off";
}

export const toolActivityPreference = createStoredPreference({
  key: TOOL_ACTIVITY_STORAGE_KEY,
  parse: normalizeToolActivityEnabled,
  serialize: (enabled) => (enabled ? "on" : "off"),
});
