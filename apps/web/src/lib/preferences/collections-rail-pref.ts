// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { createStoredPreference } from "./stored-preference";

export type CollectionsRailVisibility = "auto" | "show" | "hide";

const COLLECTIONS_RAIL_STORAGE_KEY = "krypton.collectionsRail";

function normalizeCollectionsRailVisibility(
  raw: string | null | undefined,
): CollectionsRailVisibility {
  const value = raw?.trim().toLowerCase();
  if (value === "show" || value === "hide") return value;
  return "auto";
}

export const collectionsRailPreference = createStoredPreference<CollectionsRailVisibility>({
  key: COLLECTIONS_RAIL_STORAGE_KEY,
  parse: normalizeCollectionsRailVisibility,
  serialize: normalizeCollectionsRailVisibility,
});
