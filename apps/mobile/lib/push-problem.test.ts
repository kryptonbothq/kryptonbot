// Krypton fork, October 2026: push registration failures are logged, reported and shown.
import { beforeEach, describe, expect, it, vi } from "vitest";

const constants = vi.hoisted(() => ({
  easConfig: { projectId: "fake-project" as string | undefined },
}));
vi.mock("expo-constants", () => ({ default: constants }));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-notifications", () => ({
  getPermissionsAsync: vi.fn(async () => ({ granted: true })),
  requestPermissionsAsync: vi.fn(async () => ({ granted: true })),
  getExpoPushTokenAsync: vi.fn(async () => ({ data: "ExponentPushToken[fake]" })),
}));
vi.mock("./api/api", () => ({
  rpc: vi.fn(async () => ({})),
  currentApiBase: () => "https://api.test",
  selectedSpaceId: () => "space-1",
}));
vi.mock("./notifications/live-notifications", () => ({ resumeLiveNotifications: vi.fn(async () => true) }));
vi.mock("./platform/monitoring", () => ({ reportMobileError: vi.fn() }));
// Call push (native call handling) is off in these builds; the session module needs a device.
vi.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-secure-store", () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn() }));
vi.mock("./api/session", () => ({
  currentSessionGeneration: () => 0,
  loadSessionToken: async () => "session-token",
}));

import * as Notifications from "expo-notifications";
import { rpc } from "./api/api";
import { reportMobileError } from "./platform/monitoring";
import * as push from "./notifications/push";

// The once-per-launch report set lives in the module, so these cases run in order.

beforeEach(() => {
  constants.easConfig.projectId = "fake-project";
  vi.mocked(reportMobileError).mockClear();
  vi.mocked(rpc).mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("push registration problems", () => {
  it("reports a build without an EAS project id once and remembers it", async () => {
    constants.easConfig.projectId = undefined;

    await expect(push.registerPushToken()).resolves.toBe("not-configured");
    await expect(push.registerPushToken()).resolves.toBe("not-configured");

    expect(push.pushProblem()).toBe("not-configured");
    expect(rpc).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledTimes(2);
    expect(reportMobileError).toHaveBeenCalledTimes(1);
    expect(reportMobileError).toHaveBeenCalledWith(expect.any(Error), "mobile.push", {
      "push.problem": "not-configured",
    });
  });

  it("treats a missing Firebase config on Android as not configured", async () => {
    vi.mocked(Notifications.getExpoPushTokenAsync).mockRejectedValueOnce(
      new Error("Default FirebaseApp is not initialized in this process"),
    );

    await expect(push.registerPushToken()).resolves.toBe("not-configured");
  });

  it("reports a failed server registration and clears it after a later success", async () => {
    vi.mocked(rpc).mockRejectedValueOnce(new Error("503"));

    await expect(push.registerPushToken()).resolves.toBe("failed");
    expect(reportMobileError).toHaveBeenCalledWith(expect.any(Error), "mobile.push", {
      "push.problem": "failed",
    });

    await expect(push.registerPushToken()).resolves.toBeNull();
    expect(push.pushProblem()).toBeNull();
  });

  it("stays quiet when the user did not allow notifications", async () => {
    vi.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce({ granted: false } as never);
    vi.mocked(Notifications.requestPermissionsAsync).mockResolvedValueOnce({
      granted: false,
    } as never);

    await expect(push.registerPushToken()).resolves.toBeNull();
    expect(reportMobileError).not.toHaveBeenCalled();
  });
});
