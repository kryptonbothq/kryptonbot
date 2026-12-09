// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { RESPONSE_STREAMING_STORAGE_KEY } from "@krypton/core";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("response streaming preference", () => {
  it("streams live until a saved choice turns it off", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    });
    const { responseStreamingPreference } = await import("./response-streaming");
    expect(responseStreamingPreference.get()).toBe(true);
    responseStreamingPreference.set(false);
    expect(store.get(RESPONSE_STREAMING_STORAGE_KEY)).toBe("off");
    responseStreamingPreference.set(true);
    expect(store.get(RESPONSE_STREAMING_STORAGE_KEY)).toBe("on");
  });

  it("reads a saved choice", async () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === RESPONSE_STREAMING_STORAGE_KEY ? "off" : null),
      setItem: () => undefined,
    });
    const { responseStreamingPreference } = await import("./response-streaming");
    expect(responseStreamingPreference.get()).toBe(false);
  });
});
