// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { RemoteImagesPreference } from "@krypton/core";
import { normalizeRemoteImagesPreference, REMOTE_IMAGES_STORAGE_KEY } from "@krypton/core";
import { createDevicePreference } from "./device-preference";

export type { RemoteImagesPreference };

const preference = createDevicePreference<RemoteImagesPreference>({
  key: REMOTE_IMAGES_STORAGE_KEY,
  // Wait for SecureStore before making requests the reader may have disabled.
  initialValue: "off",
  parse: normalizeRemoteImagesPreference,
  serialize: (value) => value,
});

export const loadRemoteImagesPreference = preference.load;
export const setRemoteImagesPreference = preference.set;
export const subscribeRemoteImages = preference.subscribe;

export function getCachedRemoteImagesEnabled(): boolean {
  return preference.get() === "on";
}
