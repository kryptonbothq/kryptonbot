// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import {
  normalizeResponseStreamingPreference,
  RESPONSE_STREAMING_STORAGE_KEY,
} from "@krypton/core";
import { createStoredPreference } from "./stored-preference";

/** Saved choice wins. Nothing saved streams replies live. */
export const responseStreamingPreference = createStoredPreference({
  key: RESPONSE_STREAMING_STORAGE_KEY,
  parse: (raw) => normalizeResponseStreamingPreference(raw) === "on",
  serialize: (enabled) => (enabled ? "on" : "off"),
});
