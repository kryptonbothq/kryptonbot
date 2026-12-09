// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DESKTOP_SIGN_IN_TIMEOUT_MS, startSocialSignIn } from "./krypton-social-sign-in";

vi.mock("@lingui/core/macro", () => ({ t: (strings: TemplateStringsArray) => strings.join("") }));
vi.mock("./auth/auth", () => ({ authClient: {} }));
vi.mock("./auth/sso-flow", () => ({ runSsoFlow: vi.fn() }));

type Cb = (c: { code: string; state?: string; error?: string }) => void;
let callback: Cb = () => undefined;
const cancel = vi.fn();
let openedUrl = "";

beforeEach(() => {
  vi.useFakeTimers();
  cancel.mockClear();
  openedUrl = "";
  vi.stubGlobal("location", {
    ...window.location,
    protocol: "https:",
    origin: "https://app.test",
    assign: vi.fn(),
  });
  (window as unknown as { kryptonDesktop: unknown }).kryptonDesktop = {
    oauth: {
      open: vi.fn(async (url: string) => {
        openedUrl = url;
      }),
      cancel,
      onCallback: (cb: Cb) => {
        callback = cb;
        return () => undefined;
      },
    },
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as { kryptonDesktop?: unknown }).kryptonDesktop;
});

async function begin() {
  const result = startSocialSignIn("google", null);
  await vi.waitFor(() => expect(openedUrl).not.toBe(""));
  return { result, state: new URL(openedUrl).searchParams.get("state")! };
}

it("does not cancel when focus returns; gives up only at the long timeout", async () => {
  const { result } = await begin();
  let settled = false;
  void result.then(() => (settled = true));
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(settled).toBe(false);
  expect(cancel).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(DESKTOP_SIGN_IN_TIMEOUT_MS);
  expect((await result).error?.message).toContain("did not finish");
  expect(cancel).toHaveBeenCalled();
});

it("cancels from the pending handle without an error", async () => {
  let cancelPending: (() => void) | null = null;
  const result = startSocialSignIn("google", null, (c) => (cancelPending = c));
  await vi.waitFor(() => expect(openedUrl).not.toBe(""));
  expect(cancelPending).toBeTypeOf("function");
  cancelPending!();
  expect((await result).error).toBeNull();
  expect(cancel).toHaveBeenCalledWith(openedUrl);
  expect(cancelPending).toBeNull();
});

it("does not stall when focus returns after the callback and the exchange is slow", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 3 * 4000))),
  );
  const { result, state } = await begin();
  callback({ code: "c", state });
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(3 * 4000 + 10);
  expect((await result).error).toBeNull();
  expect(cancel).not.toHaveBeenCalled();
});
