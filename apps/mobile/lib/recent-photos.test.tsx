// @vitest-environment jsdom
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readImageAssets } from "./composer/pick-attachments";
import {
  accessFromPermission,
  loadRecentPhotos,
  readRecentPhoto,
  readRecentPhotosAccess,
  recentPhotosMode,
  resetRecentPhotosForTests,
  selectedRecentPhotoIds,
  useRecentPhotos,
} from "./recent-photos";

const appState = vi.hoisted(() => ({ listener: null as null | ((state: string) => void) }));
const store = vi.hoisted(() => new Map<string, string>());

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      appState.listener = listener;
      return {
        remove: () => {
          appState.listener = null;
        },
      };
    },
  },
}));
vi.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => store.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    store.set(key, value);
  },
}));
vi.mock("./composer/pick-attachments", () => ({
  readImageAssets: vi.fn(async () => ({
    attachments: [{ id: "att-1", name: "shot.png", mimeType: "image/png", contentBase64: "x" }],
    skipped: [],
  })),
}));

const granted = { granted: true, status: "granted", accessPrivileges: "all" } as const;
const undetermined = { granted: false, status: "undetermined" } as const;

function asset(id: string, creationTime = 1_700_000_000_000) {
  return { id, uri: `ph://${id}`, filename: `${id}.png`, width: 1170, height: 2532, creationTime };
}

function fakeLibrary(permission: object = granted, assets = [asset("a"), asset("b")]) {
  return {
    MediaType: { photo: "photo" },
    SortBy: { creationTime: "creationTime" },
    getPermissionsAsync: vi.fn(async () => permission),
    requestPermissionsAsync: vi.fn(async () => granted),
    getAssetsAsync: vi.fn(async () => ({ assets })),
    getAssetInfoAsync: vi.fn(async (id: string) => ({ localUri: `file:///photos/${id}.png` })),
    presentPermissionsPickerAsync: vi.fn(async () => {}),
    changes: null as null | (() => void),
    addListener: vi.fn(function (this: { changes: null | (() => void) }, listener: () => void) {
      this.changes = listener;
      return {
        remove: () => {
          this.changes = null;
        },
      };
    }),
  };
}

type Library = ReturnType<typeof fakeLibrary>;
const install = (library: Library | null) => resetRecentPhotosForTests(library as never);

describe("recent photos logic", () => {
  it("maps permission responses to access states", () => {
    expect(accessFromPermission(granted)).toBe("all");
    expect(accessFromPermission({ ...granted, accessPrivileges: "limited" })).toBe("limited");
    expect(accessFromPermission(undetermined)).toBe("undetermined");
    expect(accessFromPermission({ granted: false, status: "denied" })).toBe("denied");
  });

  it("pre-prompts once, hides on denial, and keeps Manage access for limited access", () => {
    expect(recentPhotosMode("undetermined", false, 0)).toBe("prompt");
    expect(recentPhotosMode("undetermined", true, 0)).toBe("hidden");
    expect(recentPhotosMode("denied", false, 5)).toBe("hidden");
    expect(recentPhotosMode("unavailable", false, 5)).toBe("hidden");
    expect(recentPhotosMode(null, false, 0)).toBe("hidden");
    expect(recentPhotosMode("all", false, 3)).toBe("photos");
    expect(recentPhotosMode("all", false, 0)).toBe("hidden");
    expect(recentPhotosMode("limited", false, 0)).toBe("photos");
  });

  it("selects only tiles whose attachment is still in the draft", () => {
    const links = { a: "att-1", b: "att-2" };
    expect([...selectedRecentPhotoIds(links, [{ id: "att-1" }, { id: "att-2" }])]).toEqual([
      "a",
      "b",
    ]);
    // Removing the chip from the attachment row clears the tile.
    expect([...selectedRecentPhotoIds(links, [{ id: "att-2" }])]).toEqual(["b"]);
    expect(selectedRecentPhotoIds(links, []).size).toBe(0);
  });

  it("is unavailable without the native module and when the check throws", async () => {
    expect(await readRecentPhotosAccess(null)).toBe("unavailable");
    const broken = fakeLibrary();
    broken.getPermissionsAsync.mockRejectedValueOnce(new Error("no"));
    expect(await readRecentPhotosAccess(broken as never)).toBe("unavailable");
  });

  it("asks for photos only and loads the newest twelve", async () => {
    const library = fakeLibrary();
    await readRecentPhotosAccess(library as never);
    expect(library.getPermissionsAsync).toHaveBeenCalledWith(false, ["photo"]);
    const photos = await loadRecentPhotos(library as never);
    expect(library.getAssetsAsync).toHaveBeenCalledWith({
      first: 12,
      mediaType: "photo",
      sortBy: [["creationTime", false]],
    });
    expect(photos.map((photo) => photo.id)).toEqual(["a", "b"]);
  });
});

describe("attaching a recent photo", () => {
  beforeEach(() => vi.mocked(readImageAssets).mockClear());

  it("reads the local file through the picker's resize and limits", async () => {
    const library = fakeLibrary();
    const result = await readRecentPhoto(asset("a"), 2, 1000, 5, library as never);
    expect(library.getAssetInfoAsync).toHaveBeenCalledWith("a");
    expect(readImageAssets).toHaveBeenCalledWith(
      [
        {
          uri: "file:///photos/a.png",
          fileName: "a.png",
          assetId: "a",
          width: 1170,
          height: 2532,
        },
      ],
      2,
      1000,
      5,
    );
    expect(result.attachments[0]?.id).toBe("att-1");
  });

  it("uses an Android file uri as is", async () => {
    const library = fakeLibrary();
    await readRecentPhoto(
      { ...asset("a"), uri: "file:///sdcard/a.png" },
      0,
      1000,
      5,
      library as never,
    );
    expect(library.getAssetInfoAsync).not.toHaveBeenCalled();
    expect(vi.mocked(readImageAssets).mock.calls[0]?.[0][0]?.uri).toBe("file:///sdcard/a.png");
  });

  it("reports an unreadable photo instead of throwing", async () => {
    const library = fakeLibrary();
    library.getAssetInfoAsync.mockRejectedValueOnce(new Error("iCloud offline"));
    expect(await readRecentPhoto(asset("a"), 0, 1000, 5, library as never)).toEqual({
      attachments: [],
      skipped: [{ name: "a.png", reason: "could not read" }],
    });
  });
});

describe("useRecentPhotos", () => {
  let root: Root;
  let container: HTMLDivElement;
  let state: ReturnType<typeof useRecentPhotos>;

  function Harness({ active }: { active: boolean }) {
    state = useRecentPhotos(active);
    return null;
  }

  async function render(active: boolean) {
    await act(async () => {
      root.render(createElement(Harness, { active }));
    });
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    store.clear();
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    install(undefined as never);
  });

  it("reads nothing while the composer is closed", async () => {
    const library = fakeLibrary();
    install(library);
    await render(false);
    expect(library.getPermissionsAsync).not.toHaveBeenCalled();
    expect(appState.listener).toBeNull();
    expect(state.mode).toBe("hidden");
  });

  it("shows recent photos on open and refreshes when the app returns", async () => {
    const library = fakeLibrary();
    install(library);
    await render(true);
    expect(state.mode).toBe("photos");
    expect(state.photos.map((photo) => photo.id)).toEqual(["a", "b"]);

    library.getAssetsAsync.mockResolvedValueOnce({ assets: [asset("new"), asset("a")] });
    await act(async () => appState.listener?.("active"));
    expect(state.photos[0]?.id).toBe("new");

    await render(false);
    expect(appState.listener).toBeNull();
  });

  it("pre-prompts, then requests photo access on Allow", async () => {
    const library = fakeLibrary(undetermined);
    install(library);
    await render(true);
    expect(state.mode).toBe("prompt");
    expect(library.requestPermissionsAsync).not.toHaveBeenCalled();
    await act(async () => state.allow());
    expect(library.requestPermissionsAsync).toHaveBeenCalledWith(false, ["photo"]);
    expect(state.mode).toBe("photos");
  });

  it("hides quietly after Not now and remembers it", async () => {
    install(fakeLibrary(undetermined));
    await render(true);
    act(() => state.dismissPrompt());
    expect(state.mode).toBe("hidden");
    await vi.waitFor(() => expect(store.get("krypton.recentPhotos.promptDismissed")).toBe("1"));

    // A new session reads the stored choice.
    install(fakeLibrary(undetermined));
    await render(false);
    await render(true);
    expect(state.mode).toBe("hidden");
  });

  it("hides when access is denied", async () => {
    const library = fakeLibrary({ granted: false, status: "denied" });
    install(library);
    await render(true);
    expect(state.mode).toBe("hidden");
    expect(library.addListener).not.toHaveBeenCalled();
  });

  it("picks up a screenshot taken while open, and stops watching on close", async () => {
    const library = fakeLibrary();
    install(library);
    await render(true);
    expect(library.changes).not.toBeNull();
    library.getAssetsAsync.mockResolvedValueOnce({ assets: [asset("shot"), asset("a")] });
    await act(async () => library.changes?.());
    expect(state.photos[0]?.id).toBe("shot");
    await render(false);
    expect(library.changes).toBeNull();
  });

  it("does not watch the library before access is granted", async () => {
    const library = fakeLibrary(undetermined);
    install(library);
    await render(true);
    expect(library.addListener).not.toHaveBeenCalled();
  });

  it("offers Manage access for limited access and re-reads after it", async () => {
    const library = fakeLibrary({ ...granted, accessPrivileges: "limited" }, []);
    install(library);
    await render(true);
    expect(state.mode).toBe("photos");
    expect(state.access).toBe("limited");
    await act(async () => state.manageAccess());
    expect(library.presentPermissionsPickerAsync).toHaveBeenCalledWith(["photo"]);
    expect(library.getPermissionsAsync).toHaveBeenCalledTimes(2);
  });
});
