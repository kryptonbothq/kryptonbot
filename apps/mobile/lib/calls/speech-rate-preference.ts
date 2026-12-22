// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { speechRatePreference } from "@krypton/core";
import { createDevicePreference } from "../preferences/device-preference";

export const {
  get: speechRate,
  load: loadSpeechRate,
  set: saveSpeechRate,
  subscribe: subscribeSpeechRate,
} = createDevicePreference(speechRatePreference);
