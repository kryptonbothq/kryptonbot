// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { createStoredPreference } from "./stored-preference";

const OPEN_WORK_FOLDED_STORAGE_KEY = "krypton.openWorkFolded";

/** Only a saved "folded" folds the bot page's Open work section; anything else shows it open. */
function normalizeOpenWorkFolded(raw: string | null | undefined): boolean {
  return raw?.trim().toLowerCase() === "folded";
}

export const openWorkFoldedPreference = createStoredPreference({
  key: OPEN_WORK_FOLDED_STORAGE_KEY,
  parse: normalizeOpenWorkFolded,
  serialize: (folded) => (folded ? "folded" : null),
});
