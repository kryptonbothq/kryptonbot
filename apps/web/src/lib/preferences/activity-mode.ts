// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { createStoredPreference } from "./stored-preference";

/** Persisted Codex-style recency mode for the sidebar activity sections. Default off. */
export const ACTIVITY_MODE_KEY = "krypton.activity-mode";

export const activityModePreference = createStoredPreference({
  key: ACTIVITY_MODE_KEY,
  parse: (raw) => raw === "1",
  serialize: (on) => (on ? "1" : null),
});
