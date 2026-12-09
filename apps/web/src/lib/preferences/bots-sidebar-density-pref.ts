// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { createStoredPreference } from "./stored-preference";

export type BotsSidebarDensity = "comfortable" | "compact";

export const BOTS_SIDEBAR_DENSITY_STORAGE_KEY = "krypton.botsSidebarDensity";

export function normalizeBotsSidebarDensity(raw: string | null | undefined): BotsSidebarDensity {
  return raw?.trim().toLowerCase() === "compact" ? "compact" : "comfortable";
}

export const botsSidebarDensityPreference = createStoredPreference<BotsSidebarDensity>({
  key: BOTS_SIDEBAR_DENSITY_STORAGE_KEY,
  parse: normalizeBotsSidebarDensity,
  serialize: normalizeBotsSidebarDensity,
});
