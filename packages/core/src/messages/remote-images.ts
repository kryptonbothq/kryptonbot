// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
export const REMOTE_IMAGES_STORAGE_KEY = "krypton.loadRemoteImages";
export type RemoteImagesPreference = "on" | "off";

export function normalizeRemoteImagesPreference(
  raw: string | null | undefined,
): RemoteImagesPreference {
  return raw == null || raw.trim().toLowerCase() === "on" ? "on" : "off";
}
