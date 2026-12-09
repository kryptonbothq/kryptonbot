// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { describe, expect, it } from "vitest";
import { launchedPageAppId, launcherExecutable, pageAppArgument } from "./page-app-launch.js";

describe("launchedPageAppId", () => {
  it("reads the app a launcher started on Windows and Linux", () => {
    const argv = ["C:\\Krypton\\Krypton.exe", pageAppArgument("app_1-B")];
    expect(launchedPageAppId(argv, "win32")).toBe("app_1-B");
    expect(launchedPageAppId(argv, "linux")).toBe("app_1-B");
  });

  it("starts Krypton itself on macOS and for an id that is not plain", () => {
    expect(launchedPageAppId(["Krypton", "--page-app=app1"], "darwin")).toBeNull();
    expect(launchedPageAppId(["krypton", "--page-app=../app1"], "linux")).toBeNull();
    expect(launchedPageAppId(["krypton", "--page-app="], "linux")).toBeNull();
    expect(launchedPageAppId(["krypton"], "win32")).toBeNull();
  });
});

describe("launcherExecutable", () => {
  it("runs the AppImage when there is one, otherwise Krypton's own executable", () => {
    expect(launcherExecutable({ APPIMAGE: "/home/a/Krypton.AppImage" }, "/tmp/.mount/krypton")).toBe(
      "/home/a/Krypton.AppImage",
    );
    expect(launcherExecutable({}, "/opt/krypton/krypton")).toBe("/opt/krypton/krypton");
  });
});
