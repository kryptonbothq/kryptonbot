// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { useSyncExternalStore } from "react";
import { createDeviceBooleanPreference } from "./device-boolean-preference";

const preference = createDeviceBooleanPreference("krypton.botposerEnterToSend", true);

export const { load: loadComposerEnterToSendPreference, set: setComposerEnterToSendPreference } =
  preference;

export function useComposerHardwareEnterPreference(): boolean {
  return useSyncExternalStore(preference.subscribe, preference.get, preference.get);
}
