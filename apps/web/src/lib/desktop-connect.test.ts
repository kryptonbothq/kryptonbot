// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { desktopConnect, openConnectWindow } from "./desktop-connect";

vi.mock("@lingui/core/macro", () => ({ t: (strings: TemplateStringsArray) => strings.join("") }));
vi.mock("./auth/auth", () => ({ authClient: {} }));
vi.mock("./auth/browser-sign-in", () => ({ runSsoFlow: vi.fn() }));

type Cb = (c: { code: string; state?: string; error?: string }) => void;
const callbacks = new Set<Cb>();
const cancel = vi.fn();
const open = vi.fn(async (_url: string) => undefined);
const fetchMock = vi.fn();
const OPEN = "https://app.test/api/v1/krypton/desktop-connect/open?state=H1&redirect_uri=x";

beforeEach(() => {
  callbacks.clear();
  cancel.mockClear();
  open.mockReset().mockResolvedValue(undefined);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  (window as unknown as { kryptonDesktop: unknown }).kryptonDesktop = {
    oauth: {
      open,
      cancel,
      onCallback: (cb: Cb) => {
        callbacks.add(cb);
        return () => callbacks.delete(cb);
      },
    },
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as { kryptonDesktop?: unknown }).kryptonDesktop;
});

const reply = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
const send = (callback: Parameters<Cb>[0]) => {
  for (const cb of [...callbacks]) cb(callback);
};

it("registers a loopback, opens the browser and redeems the ticket for the answer", async () => {
  fetchMock
    .mockReturnValueOnce(reply({ url: OPEN, state: "H1" }))
    .mockReturnValueOnce(reply({ answer: { github_code: "c", github_state: "s" } }));
  const { answer } = await desktopConnect("github", "https://github.com/login?state=s");
  expect(open).toHaveBeenCalledWith(OPEN);
  const registered = JSON.parse(fetchMock.mock.calls[0]![1].body);
  expect(registered).toMatchObject({ kind: "github", url: "https://github.com/login?state=s" });
  expect(registered.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  send({ code: "other", state: "H0" }); // another attempt's callback is ignored
  send({ code: "T", state: "H1" });
  expect((await answer)?.toString()).toBe("github_code=c&github_state=s");
  expect(fetchMock.mock.calls[1]![0]).toBe("/api/v1/krypton/desktop-connect/redeem");
  expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ state: "H1", ticket: "T" });
});

it("rejects when the server refuses the ticket; answers null when the person cancels", async () => {
  fetchMock
    .mockReturnValueOnce(reply({ url: OPEN, state: "H1" }))
    .mockReturnValueOnce(reply({ error: "expired" }, 400));
  const refused = await desktopConnect("ads", "https://accounts.google.com/?state=m.x");
  send({ code: "T", state: "H1" });
  await expect(refused.answer).rejects.toThrow();

  fetchMock.mockReturnValueOnce(reply({ url: OPEN, state: "H2" }));
  const controller = new AbortController();
  const cancelled = await desktopConnect("mcp", "https://auth.test/?state=m.y", controller.signal);
  controller.abort();
  expect(await cancelled.answer).toBeNull();
  expect(cancel).toHaveBeenCalledWith(OPEN);
});

it("tries another port when the bridge cannot listen, then gives up", async () => {
  fetchMock.mockImplementation(() => reply({ url: OPEN, state: "H1" }));
  open.mockRejectedValue(new Error("EADDRINUSE"));
  await expect(desktopConnect("ads", "https://accounts.google.com/?state=m.x")).rejects.toThrow();
  expect(open).toHaveBeenCalledTimes(3);
  expect(callbacks.size).toBe(0);
});

it("opens a catalog vendor page in the system browser on desktop", () => {
  const windowOpen = vi.spyOn(window, "open").mockReturnValue(null);
  openConnectWindow("https://vendor.test/connect", "krypton-plugin-connect", "popup");
  expect(windowOpen).toHaveBeenCalledWith(
    "https://vendor.test/connect",
    "_blank",
    "noopener,noreferrer",
  );
  delete (window as { kryptonDesktop?: unknown }).kryptonDesktop;
  openConnectWindow("https://vendor.test/connect", "krypton-plugin-connect", "popup");
  expect(windowOpen).toHaveBeenLastCalledWith(
    "https://vendor.test/connect",
    "krypton-plugin-connect",
    "popup",
  );
});
