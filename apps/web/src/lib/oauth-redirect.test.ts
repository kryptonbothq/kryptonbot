import { afterEach, expect, it, vi } from "vitest";
import { goToOAuth, relayOAuthReturn } from "./oauth-redirect";

afterEach(() => vi.unstubAllGlobals());

const ELECTRON = "Mozilla/5.0 Chrome/140.0 Electron/38.0.0 Safari/537.36";

function page({ desktop = false, href = "https://example.com/app", agent = "Chrome/140" } = {}) {
  const view = {
    location: { href, origin: new URL(href).origin, search: new URL(href).search, assign: vi.fn() },
    navigator: { userAgent: agent },
    open: vi.fn(() => ({})),
    close: vi.fn(),
    ...(desktop ? { kryptonDesktop: {} } : {}),
  };
  vi.stubGlobal("window", view);
  return view;
}

class FakeChannel {
  static sent: unknown[] = [];
  static last: FakeChannel | undefined;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor() {
    FakeChannel.last = this;
  }
  postMessage(data: unknown) {
    FakeChannel.sent.push(data);
  }
  close() {}
}

it("leaves the page on the web", () => {
  const view = page();
  goToOAuth("https://github.com/login/oauth/authorize");
  expect(view.location.assign).toHaveBeenCalledWith("https://github.com/login/oauth/authorize");
  expect(view.open).not.toHaveBeenCalled();
});

it("opens the in-app sign-in window on desktop, else the page", () => {
  const view = page({ desktop: true });
  goToOAuth("https://github.com/login/oauth/authorize");
  expect(view.open).toHaveBeenCalledWith(
    "https://github.com/login/oauth/authorize",
    "krypton-app-connect",
    "popup,width=560,height=720",
  );
  expect(view.location.assign).not.toHaveBeenCalled();
  view.open.mockReturnValue(null as never);
  goToOAuth("https://github.com/login/oauth/authorize");
  expect(view.location.assign).toHaveBeenCalledOnce();
});

it("the desktop sign-in window hands its return page to the app and closes", () => {
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  FakeChannel.sent = [];
  const href = "https://example.com/app?github_code=c&github_state=s";
  const popup = page({ href, agent: ELECTRON });
  relayOAuthReturn(popup as never);
  expect(FakeChannel.sent).toEqual([{ url: href }]);
  expect(popup.close).toHaveBeenCalled();

  const main = page({ desktop: true });
  relayOAuthReturn(main as never);
  FakeChannel.last?.onmessage?.({ data: { url: href } });
  expect(main.location.assign).toHaveBeenCalledWith(href);
  FakeChannel.last?.onmessage?.({ data: { url: "https://evil.example/app" } });
  expect(main.location.assign).toHaveBeenCalledOnce();
});

it("leaves ordinary pages alone", () => {
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  FakeChannel.sent = [];
  const web = page({ href: "https://example.com/app?github_code=c&github_state=s" });
  relayOAuthReturn(web as never);
  const electronOther = page({ href: "https://example.com/app?settings=models", agent: ELECTRON });
  relayOAuthReturn(electronOther as never);
  expect(FakeChannel.sent).toEqual([]);
  expect(web.close).not.toHaveBeenCalled();
  expect(electronOther.close).not.toHaveBeenCalled();
});
