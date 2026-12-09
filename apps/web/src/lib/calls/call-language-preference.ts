// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { callAutoLanguagePreference } from "@krypton/core";
import { createStoredPreference } from "../preferences/stored-preference";

export const callAutoLanguage = createStoredPreference(callAutoLanguagePreference);
