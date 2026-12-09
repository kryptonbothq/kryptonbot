import { describe, expect, it, vi } from "vitest";
import { closesToTray, trayIconPath, trayMenuTemplate } from "./tray.js";

describe("tray", () => {
  it("hides to the tray on Windows and Linux, never on macOS or while quitting", () => {
    expect(closesToTray("win32", true, false)).toBe(true);
    expect(closesToTray("linux", true, false)).toBe(true);
    expect(closesToTray("darwin", true, false)).toBe(false);
    expect(closesToTray("win32", false, false)).toBe(false);
    expect(closesToTray("win32", true, true)).toBe(false);
  });

  it("offers open, check for updates and quit", () => {
    const actions = { open: vi.fn(), checkForUpdates: vi.fn(), quit: vi.fn() };
    const menu = trayMenuTemplate("Krypton Bot", actions);
    expect(menu.map((item: { label?: string }) => item.label ?? "-")).toEqual([
      "Open Krypton Bot",
      "Check for updates…",
      "-",
      "Quit Krypton Bot",
    ]);
    menu.at(-1)?.click?.();
    expect(actions.quit).toHaveBeenCalledOnce();
  });

  it("reads the packaged tray image from resources", () => {
    const join = (...parts: string[]) => parts.join("/");
    expect(trayIconPath("win32", true, "/res", "/app", join)).toBe("/res/tray.ico");
    expect(trayIconPath("linux", false, "/res", "/app", join)).toBe("/app/assets/icon.png");
  });
});
