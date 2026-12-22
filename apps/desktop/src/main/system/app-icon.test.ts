// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { APP_ICONS } from "@krypton/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appIconFile, createAppIconSetHandler, currentAppIcon, loadAppIcon } from "./app-icon.js";

// Krypton ships a single app icon, so the serialization test borrows two extra names.
vi.mock("@krypton/contracts", async (original) => {
  const actual = await original<typeof import("@krypton/contracts")>();
  return {
    ...actual,
    isAppIcon: (value: unknown) => value === "cap" || value === "tie" || actual.isAppIcon(value),
  };
});

let userData: string;

beforeEach(async () => {
  userData = await mkdtemp(path.join(tmpdir(), "krypton-app-icon-"));
});

afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

describe("app icon", () => {
  it("commits one window's icon before applying the next window's choice", async () => {
    await loadAppIcon(userData);
    const previous: string[] = [];
    const set = createAppIconSetHandler(userData, () => previous.push(currentAppIcon()), vi.fn());

    await Promise.all([set(null, "cap"), set(null, "tie")]);

    expect(previous).toEqual(["default", "cap"]);
    expect(currentAppIcon()).toBe("tie");
    expect(await loadAppIcon(userData)).toBe("tie");
  });

  it("keeps the picked icon across launches", async () => {
    const apply = vi.fn();
    await expect(createAppIconSetHandler(userData, apply, vi.fn())(null, "default")).resolves.toBe(
      true,
    );
    expect(apply).toHaveBeenCalledWith("default");
    await expect(loadAppIcon(userData)).resolves.toBe("default");
    expect(currentAppIcon()).toBe("default");
  });

  it("refuses an icon the app does not ship", async () => {
    const apply = vi.fn();
    await expect(createAppIconSetHandler(userData, apply, vi.fn())(null, "../icon")).resolves.toBe(
      false,
    );
    expect(apply).not.toHaveBeenCalled();
    await expect(loadAppIcon(userData)).resolves.toBe("default");
  });

  it("keeps the last saved icon when the new one cannot be shown", async () => {
    await createAppIconSetHandler(userData, vi.fn(), vi.fn())(null, "default");
    const report = vi.fn();
    const apply = vi.fn(() => {
      throw new Error("bad icon file");
    });
    await expect(createAppIconSetHandler(userData, apply, report)(null, "default")).resolves.toBe(
      false,
    );
    expect(report).toHaveBeenCalled();
    await expect(loadAppIcon(userData)).resolves.toBe("default");
  });

  it("bundles every icon for each platform", () => {
    const dir = path.join(import.meta.dirname, "../../../assets/app-icons");
    for (const icon of APP_ICONS) {
      for (const platform of ["darwin", "win32"] as const) {
        expect(existsSync(appIconFile(dir, icon, platform)), `${icon} on ${platform}`).toBe(true);
      }
    }
  });
});
