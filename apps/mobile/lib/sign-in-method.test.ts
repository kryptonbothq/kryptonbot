import * as SecureStore from "expo-secure-store";
import { beforeEach, expect, it, vi } from "vitest";
import { loadSignInMethod, SIGN_IN_METHOD_KEY, saveSignInMethod } from "./sign-in-method";

const store = new Map<string, string>();

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (key: string) => store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    store.set(key, value);
  }),
}));

beforeEach(() => store.clear());

it("starts with the emailed code on a new device", async () => {
  expect(await loadSignInMethod()).toBe("code");
});

it("remembers the password once it signed in", async () => {
  saveSignInMethod("password");
  await vi.waitFor(() => expect(store.get(SIGN_IN_METHOD_KEY)).toBe("password"));
  expect(await loadSignInMethod()).toBe("password");
  saveSignInMethod("code");
  await vi.waitFor(() => expect(store.get(SIGN_IN_METHOD_KEY)).toBe("code"));
  expect(await loadSignInMethod()).toBe("code");
});

it("falls back to the code when the stored value is unknown or storage fails", async () => {
  store.set(SIGN_IN_METHOD_KEY, "sms");
  expect(await loadSignInMethod()).toBe("code");
  vi.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error("locked"));
  expect(await loadSignInMethod()).toBe("code");
  vi.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error("locked"));
  expect(() => saveSignInMethod("password")).not.toThrow();
});
