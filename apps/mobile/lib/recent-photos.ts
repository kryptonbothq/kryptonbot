// Krypton fork, October 2026: recent photos strip in the chat composer (attach a screenshot in one tap).
import type * as MediaLibraryModule from "expo-media-library/legacy";
import { requireOptionalNativeModule } from "expo-modules-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import type { PickedAttachment, PickSkip } from "./composer/pick-attachments";
import { readImageAssets } from "./composer/pick-attachments";

export const RECENT_PHOTO_LIMIT = 12;
const PHOTO_ONLY: ["photo"] = ["photo"];
const PROMPT_DISMISSED_KEY = "krypton.recentPhotos.promptDismissed";

export type RecentPhoto = {
  id: string;
  uri: string;
  filename: string;
  width: number;
  height: number;
  creationTime: number;
};

/** What the app may read: nothing yet, nothing, every photo, or the photos the person picked. */
export type RecentPhotosAccess = "unavailable" | "undetermined" | "denied" | "all" | "limited";
export type RecentPhotosMode = "hidden" | "prompt" | "photos";

type MediaLibrary = typeof MediaLibraryModule;
let mediaLibrary: MediaLibrary | null | undefined;

/** Null on web, on Android, and on binaries built before the media library shipped (1.0.4 and older). */
export function loadMediaLibrary(): MediaLibrary | null {
  if (mediaLibrary !== undefined) return mediaLibrary;
  mediaLibrary = null;
  // Android: Google Play only allows broad photo access for apps whose core purpose is photos, so the
  // store build blocks READ_MEDIA_IMAGES and attachments go through the system photo picker instead.
  if (Platform.OS === "web" || Platform.OS === "android") return null;
  try {
    if (requireOptionalNativeModule("ExpoMediaLibrary")) {
      mediaLibrary = require("expo-media-library/legacy") as MediaLibrary;
    }
  } catch {
    // An over-the-air update on an older binary has no native module to load.
  }
  return mediaLibrary;
}

export function accessFromPermission(permission: {
  granted: boolean;
  status: string;
  accessPrivileges?: "all" | "limited" | "none";
}): RecentPhotosAccess {
  if (permission.granted) return permission.accessPrivileges === "limited" ? "limited" : "all";
  return permission.status === "undetermined" ? "undetermined" : "denied";
}

/** Asked once with a pre-prompt; a denial or "Not now" hides the strip and the + menu still works. */
export function recentPhotosMode(
  access: RecentPhotosAccess | null,
  promptDismissed: boolean,
  photoCount: number,
): RecentPhotosMode {
  if (access === "undetermined") return promptDismissed ? "hidden" : "prompt";
  if (access === "limited") return "photos";
  if (access === "all") return photoCount ? "photos" : "hidden";
  return "hidden";
}

/** Asset ids whose attachment is still in the draft, so removing the chip clears the tile too. */
export function selectedRecentPhotoIds(
  links: Readonly<Record<string, string>>,
  attachments: ReadonlyArray<{ id: string }>,
): Set<string> {
  const draft = new Set(attachments.map((attachment) => attachment.id));
  return new Set(
    Object.entries(links).flatMap(([assetId, attachmentId]) =>
      draft.has(attachmentId) ? [assetId] : [],
    ),
  );
}

export async function readRecentPhotosAccess(
  library: MediaLibrary | null = loadMediaLibrary(),
): Promise<RecentPhotosAccess> {
  if (!library) return "unavailable";
  try {
    return accessFromPermission(await library.getPermissionsAsync(false, PHOTO_ONLY));
  } catch {
    return "unavailable";
  }
}

export async function requestRecentPhotosAccess(
  library: MediaLibrary | null = loadMediaLibrary(),
): Promise<RecentPhotosAccess> {
  if (!library) return "unavailable";
  try {
    return accessFromPermission(await library.requestPermissionsAsync(false, PHOTO_ONLY));
  } catch {
    return "denied";
  }
}

/** Newest first, metadata only: thumbnails load from the asset uri at tile size. */
export async function loadRecentPhotos(
  library: MediaLibrary | null = loadMediaLibrary(),
  limit = RECENT_PHOTO_LIMIT,
): Promise<RecentPhoto[]> {
  if (!library) return [];
  const page = await library.getAssetsAsync({
    first: limit,
    mediaType: library.MediaType.photo,
    sortBy: [[library.SortBy.creationTime, false]],
  });
  return page.assets.map((asset) => ({
    id: asset.id,
    uri: asset.uri,
    filename: asset.filename,
    width: asset.width,
    height: asset.height,
    creationTime: asset.creationTime,
  }));
}

/** Reads the full image only now, through the same resize and limits as the photo picker. */
export async function readRecentPhoto(
  photo: RecentPhoto,
  existingCount: number,
  maxBytes: number,
  maxCount: number,
  library: MediaLibrary | null = loadMediaLibrary(),
): Promise<{ attachments: PickedAttachment[]; skipped: PickSkip[] }> {
  let uri = photo.uri;
  try {
    // iOS hands out ph:// ids; the file (downloaded from iCloud if needed) has a file:// uri.
    if (library && !uri.startsWith("file:")) {
      const info = await library.getAssetInfoAsync(photo.id);
      uri = info.localUri ?? uri;
    }
    return await readImageAssets(
      [
        {
          uri,
          fileName: photo.filename,
          assetId: photo.id,
          width: photo.width,
          height: photo.height,
        },
      ],
      existingCount,
      maxBytes,
      maxCount,
    );
  } catch {
    return { attachments: [], skipped: [{ name: photo.filename, reason: "could not read" }] };
  }
}

let promptDismissedCache: boolean | undefined;

async function readPromptDismissed(): Promise<boolean> {
  if (promptDismissedCache !== undefined) return promptDismissedCache;
  try {
    const SecureStore = await import("expo-secure-store");
    promptDismissedCache = (await SecureStore.getItemAsync(PROMPT_DISMISSED_KEY)) === "1";
  } catch {
    promptDismissedCache = false;
  }
  return promptDismissedCache;
}

async function writePromptDismissed(): Promise<void> {
  promptDismissedCache = true;
  try {
    const SecureStore = await import("expo-secure-store");
    await SecureStore.setItemAsync(PROMPT_DISMISSED_KEY, "1");
  } catch {
    // The choice still holds for this session.
  }
}

/** Test-only. */
export function resetRecentPhotosForTests(library?: MediaLibrary | null): void {
  mediaLibrary = library;
  promptDismissedCache = undefined;
}

/**
 * Recent photos while the composer is open. Reads on open and when the app returns to the
 * foreground (a screenshot was just taken); nothing runs while the composer is closed.
 */
export function useRecentPhotos(active: boolean) {
  const [access, setAccess] = useState<RecentPhotosAccess | null>(null);
  const [photos, setPhotos] = useState<RecentPhoto[]>([]);
  const [promptDismissed, setPromptDismissed] = useState(true);
  const generation = useRef(0);

  const show = useCallback(async (next: RecentPhotosAccess) => {
    const run = ++generation.current;
    const list =
      next === "all" || next === "limited" ? await loadRecentPhotos().catch(() => []) : [];
    if (run !== generation.current) return;
    setAccess(next);
    setPhotos(list);
  }, []);

  const refresh = useCallback(async () => {
    const [next, dismissed] = await Promise.all([readRecentPhotosAccess(), readPromptDismissed()]);
    setPromptDismissed(dismissed);
    await show(next);
  }, [show]);

  useEffect(() => {
    if (!active) return;
    void refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      generation.current += 1;
      subscription.remove();
    };
  }, [active, refresh]);

  // A screenshot taken while the composer is open (no trip to the background) shows up too.
  // Only once access is granted: observing the library earlier would raise the iOS prompt.
  const granted = access === "all" || access === "limited";
  useEffect(() => {
    if (!active || !granted) return;
    let changes: { remove: () => void } | undefined;
    try {
      changes = loadMediaLibrary()?.addListener(() => void refresh());
    } catch {
      // No change events here; focus and foreground still refresh.
    }
    return () => changes?.remove();
  }, [active, granted, refresh]);

  return {
    mode: recentPhotosMode(access, promptDismissed, photos.length),
    access,
    photos,
    allow: async () => show(await requestRecentPhotosAccess()),
    dismissPrompt: () => {
      setPromptDismissed(true);
      void writePromptDismissed();
    },
    manageAccess: async () => {
      try {
        await loadMediaLibrary()?.presentPermissionsPickerAsync(PHOTO_ONLY);
      } catch {
        // Not offered on this OS version; the system settings still apply.
      }
      await refresh();
    },
  };
}
