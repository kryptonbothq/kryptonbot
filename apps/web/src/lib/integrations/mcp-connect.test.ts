// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
// Krypton fork, October 2026: a closed-looking sign-in popup is not a cancelled sign-in.
// @vitest-environment jsdom
import type {
  KryptonDesktopMcpOAuthCallback,
  KryptonDesktopOAuthCallback,
} from "@krypton/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  begin: vi.fn(),
  complete: vi.fn(),
  list: vi.fn(),
  connect: vi.fn(),
}));
const rpcMock = vi.hoisted(() => ({
  selection: "first",
  mcp: {
    oauth: { begin: api.begin, complete: api.complete },
    servers: { list: api.list, connect: api.connect },
  },
}));
vi.mock("../query/rpc", () => ({
  rpc: rpcMock,
  createSpaceRpc: () => rpcMock,
  selectedSpaceId: () => rpcMock.selection,
}));

const authorizationUrl = "https://provider.example.com/authorize?state=session-1";

function openPopup() {
  const value = { closed: false, close: vi.fn(() => (value.closed = true)) };
  vi.spyOn(window, "open").mockReturnValue(value as unknown as Window);
  return value;
}

const { connectMcpEndpoint, connectMcpOauth, mcpSignInWaiting, MCP_OAUTH_CHANNEL } = await import(
  "./mcp-connect"
);

const popup = { closed: false, close: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  popup.closed = false;
  popup.close.mockReset();
  api.begin.mockReset().mockResolvedValue({
    status: "authorization_required",
    sessionId: "session-1",
    authorizationUrl: "https://auth.example.test/authorize",
  });
  api.complete.mockReset().mockResolvedValue({ ok: true });
  api.list.mockResolvedValue([{ id: "srv", oauthStatus: "none" }]);
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
});
afterEach(() => {
  mcpSignInWaiting()?.cancel();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Lets the begin() promise settle so the popup and timers are set up. */
const started = () => vi.advanceTimersByTimeAsync(0);

describe("connectMcpOauth", () => {
  it("keeps waiting when the popup reads closed, and finishes once the server has the grant", async () => {
    const result = connectMcpOauth("srv");
    await started();
    expect(mcpSignInWaiting()?.serverId).toBe("srv");
    // COOP pages make popup.closed read true while the window is still open.
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mcpSignInWaiting()).not.toBeNull();
    api.list.mockResolvedValue([{ id: "srv", oauthStatus: "connected" }]);
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(result).resolves.toBe("connected");
    expect(mcpSignInWaiting()).toBeNull();
  });

  it("finishes on the callback page's message", async () => {
    const result = connectMcpOauth("srv");
    await started();
    const channel = new BroadcastChannel(MCP_OAUTH_CHANNEL);
    channel.postMessage({ type: "mcp-oauth-complete", sessionId: "session-1" });
    channel.close();
    await vi.advanceTimersByTimeAsync(50);
    await expect(result).resolves.toBe("connected");
  });

  it("is cancelled only by Cancel or after two minutes", async () => {
    const cancelled = connectMcpOauth("srv");
    await started();
    mcpSignInWaiting()?.cancel();
    await expect(cancelled).resolves.toBe("cancelled");
    expect(popup.close).toHaveBeenCalled();
    expect(mcpSignInWaiting()).toBeNull();

    const timedOut = connectMcpOauth("srv");
    await started();
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(119_000);
    expect(mcpSignInWaiting()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(timedOut).resolves.toBe("cancelled");
  });

  it("leaves the page alone when a sign-in without its own click is blocked", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      assign,
    } as Location);
    await expect(connectMcpOauth("srv", { redirectIfBlocked: false })).resolves.toBe("cancelled");
    expect(assign).not.toHaveBeenCalled();
    await expect(connectMcpOauth("srv")).resolves.toBe("cancelled");
    expect(assign).toHaveBeenCalledWith("https://auth.example.test/authorize");
  });

  it("returns at once when no sign-in is needed", async () => {
    api.begin.mockResolvedValue({ status: "already_connected" });
    await expect(connectMcpOauth("srv")).resolves.toBe("already_connected");
    expect(window.open).not.toHaveBeenCalled();
  });
});

describe("connectMcpOauth in the desktop shell and browser", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    api.begin.mockReset().mockResolvedValue({
      status: "authorization_required",
      sessionId: "session-1",
      authorizationUrl,
    });
    api.complete.mockReset().mockResolvedValue({ ok: true });
    api.connect.mockReset().mockResolvedValue({
      server: { id: "clx456" },
      signIn: { status: "authorization_required", sessionId: "session-1", authorizationUrl },
    });
  });

  function openPopup() {
    const value = { closed: false, close: vi.fn(() => (value.closed = true)) };
    vi.spyOn(window, "open").mockReturnValue(value as unknown as Window);
    return value;
  }

  it("gives the desktop shell a per-server sign-in window and completes its captured code once", async () => {
    let captured: ((callback: KryptonDesktopMcpOAuthCallback) => void) | undefined;
    const unsubscribe = vi.fn();
    window.kryptonDesktop = {
      platform: "darwin",
      mcpBrowser: {
        clear: vi.fn(),
        onOAuthCallback: (listener: (callback: KryptonDesktopMcpOAuthCallback) => void) => {
          captured = listener;
          return unsubscribe;
        },
      },
    } as unknown as NonNullable<Window["kryptonDesktop"]>;
    openPopup();

    try {
      const connecting = connectMcpOauth("clx123");
      await vi.waitFor(() => expect(captured).toBeTypeOf("function"));
      expect(window.open).toHaveBeenCalledWith(
        authorizationUrl,
        "krypton-mcp-signin:clx123",
        "popup,width=560,height=720",
      );

      // Another server's code, and a stale attempt's state, are not this sign-in.
      captured?.({ serverId: "other", code: "code-0", state: "session-1" });
      captured?.({ serverId: "clx123", code: "code-0", state: "session-0" });
      expect(api.complete).not.toHaveBeenCalled();

      captured?.({ serverId: "clx123", code: "code-1", state: "session-1" });
      // The shell can report one callback twice; the session completes only once.
      captured?.({ serverId: "clx123", code: "code-1", state: "session-1" });
      await expect(connecting).resolves.toBe("connected");
      expect(api.complete).toHaveBeenCalledOnce();
      expect(api.complete).toHaveBeenCalledWith({
        sessionId: "session-1",
        code: "code-1",
        state: "session-1",
      });
      expect(unsubscribe).toHaveBeenCalled();
    } finally {
      delete window.kryptonDesktop;
    }
  });

  it("keeps the browser flow's session-named window and callback page", async () => {
    openPopup();

    const connecting = connectMcpOauth("clx123");
    await vi.waitFor(() =>
      expect(window.open).toHaveBeenCalledWith(
        authorizationUrl,
        `${MCP_OAUTH_CHANNEL}:session-1`,
        "popup,width=560,height=720",
      ),
    );
    const callbackPage = new BroadcastChannel(MCP_OAUTH_CHANNEL);
    callbackPage.postMessage({ type: "mcp-oauth-complete", sessionId: "session-1" });
    callbackPage.close();

    await expect(connecting).resolves.toBe("connected");
    expect(api.complete).not.toHaveBeenCalled();
  });

  it("treats a refusal of this attempt as a cancel and ignores a stale one", async () => {
    let captured: ((callback: KryptonDesktopMcpOAuthCallback) => void) | undefined;
    window.kryptonDesktop = {
      platform: "linux",
      mcpBrowser: {
        clear: vi.fn(),
        onOAuthCallback: (listener: (callback: KryptonDesktopMcpOAuthCallback) => void) => {
          captured = listener;
          return () => undefined;
        },
      },
    } as unknown as NonNullable<Window["kryptonDesktop"]>;
    openPopup();

    try {
      const connecting = connectMcpOauth("clx123");
      await vi.waitFor(() => expect(captured).toBeTypeOf("function"));
      captured?.({ serverId: "clx123", code: null, state: "session-0" });
      captured?.({ serverId: "clx123", code: null, state: "session-1" });

      await expect(connecting).resolves.toBe("cancelled");
      expect(api.complete).not.toHaveBeenCalled();
    } finally {
      delete window.kryptonDesktop;
    }
  });

  it("opens a catalog server's desktop sign-in window once the server exists", async () => {
    let captured: ((callback: KryptonDesktopMcpOAuthCallback) => void) | undefined;
    window.kryptonDesktop = {
      platform: "darwin",
      mcpBrowser: {
        clear: vi.fn(),
        onOAuthCallback: (listener: (callback: KryptonDesktopMcpOAuthCallback) => void) => {
          captured = listener;
          return () => undefined;
        },
      },
    } as unknown as NonNullable<Window["kryptonDesktop"]>;
    openPopup();

    try {
      const connecting = connectMcpEndpoint({
        name: "Tracker",
        endpoint: "https://mcp.tracker.example/mcp",
        botId: "bot-1",
      });
      await vi.waitFor(() => expect(captured).toBeTypeOf("function"));
      expect(api.connect).toHaveBeenCalledWith({
        name: "Tracker",
        endpoint: "https://mcp.tracker.example/mcp",
        botId: "bot-1",
        redirectUri: `${window.location.origin}/mcp/oauth/callback`,
      });
      expect(window.open).toHaveBeenCalledWith(
        authorizationUrl,
        "krypton-mcp-signin:clx456",
        "popup,width=560,height=720",
      );

      captured?.({ serverId: "clx456", code: "code-1", state: "session-1" });
      await expect(connecting).resolves.toBe("connected");
    } finally {
      delete window.kryptonDesktop;
    }
  });

  it("returns a catalog server that needs no sign-in without opening a window", async () => {
    api.connect.mockResolvedValue({
      server: { id: "clx456" },
      signIn: { status: "authorization_not_requested" },
    });
    const open = vi.spyOn(window, "open");

    await expect(
      connectMcpEndpoint({ name: "Docs", endpoint: "https://docs.example/mcp" }),
    ).resolves.toBe("authorization_not_requested");
    expect(open).not.toHaveBeenCalled();
  });

  it("lets the desktop shell finish a sign-in the provider sent to a loopback address", async () => {
    let loopback: ((callback: KryptonDesktopOAuthCallback) => void) | undefined;
    const releaseLoopback = vi.fn();
    const releaseCallback = vi.fn();
    window.kryptonDesktop = {
      platform: "win32",
      mcpBrowser: { clear: vi.fn(), onOAuthCallback: () => releaseCallback },
      oauth: {
        onCallback: (listener: (callback: KryptonDesktopOAuthCallback) => void) => {
          loopback = listener;
          return releaseLoopback;
        },
      },
    } as unknown as NonNullable<Window["kryptonDesktop"]>;
    openPopup();

    try {
      const connecting = connectMcpOauth("clx123");
      await vi.waitFor(() => expect(loopback).toBeTypeOf("function"));
      expect(api.begin).toHaveBeenCalledWith({
        serverId: "clx123",
        redirectUri: `${window.location.origin}/mcp/oauth/callback`,
        capturesLoopback: true,
      });

      // Another sign-in's loopback code, or one without a state, is not this session's.
      loopback?.({ code: "code-0", state: "session-0" });
      loopback?.({ code: "code-0" });
      expect(api.complete).not.toHaveBeenCalled();

      loopback?.({ code: "code-1", state: "session-1" });
      loopback?.({ code: "code-1", state: "session-1" });
      await expect(connecting).resolves.toBe("connected");
      expect(api.complete).toHaveBeenCalledOnce();
      expect(api.complete).toHaveBeenCalledWith({
        sessionId: "session-1",
        code: "code-1",
        state: "session-1",
      });
      expect(releaseLoopback).toHaveBeenCalled();
      expect(releaseCallback).toHaveBeenCalled();
    } finally {
      delete window.kryptonDesktop;
    }
  });

  it("does not offer a loopback redirect from a browser or an older desktop app", async () => {
    openPopup();
    void connectMcpOauth("clx123").catch(() => undefined);
    await vi.waitFor(() => expect(api.begin).toHaveBeenCalledOnce());
    expect(api.begin.mock.calls[0]?.[0].capturesLoopback).toBeUndefined();

    window.kryptonDesktop = {
      platform: "darwin",
      mcpBrowser: { clear: vi.fn(), onOAuthCallback: () => () => undefined },
    } as unknown as NonNullable<Window["kryptonDesktop"]>;
    try {
      void connectMcpOauth("clx123").catch(() => undefined);
      await vi.waitFor(() => expect(api.begin).toHaveBeenCalledTimes(2));
      expect(api.begin.mock.calls[1]?.[0].capturesLoopback).toBeUndefined();
    } finally {
      delete window.kryptonDesktop;
    }
  });
});

it("opens MCP OAuth in the regular system browser on desktop when mcpBrowser.open is available", async () => {
  let captured: ((callback: KryptonDesktopMcpOAuthCallback) => void) | undefined;
  const open = vi.fn(async () => undefined);
  const cancel = vi.fn(async () => undefined);
  const unsubscribe = vi.fn();
  const windowOpen = vi.spyOn(window, "open");
  rpcMock.mcp.oauth.begin.mockResolvedValueOnce({
    status: "authorization_required",
    sessionId: "desktop-session-1",
    authorizationUrl: "https://provider.example.com/authorize?state=desktop-session-1",
  });
  window.kryptonDesktop = {
    platform: "darwin",
    oauth: { onCallback: () => () => undefined },
    mcpBrowser: {
      clear: vi.fn(),
      open,
      cancel,
      onOAuthCallback: (listener: (callback: KryptonDesktopMcpOAuthCallback) => void) => {
        captured = listener;
        return unsubscribe;
      },
    },
  } as unknown as NonNullable<Window["kryptonDesktop"]>;

  try {
    const connecting = connectMcpOauth("clx123");
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
    expect(windowOpen).not.toHaveBeenCalled();
    expect(rpcMock.mcp.oauth.begin).toHaveBeenCalledWith({
      serverId: "clx123",
      card: undefined,
      client: "desktop",
      redirectUri: `${window.location.origin}/mcp/oauth/callback`,
      capturesLoopback: true,
    });
    expect(open).toHaveBeenCalledWith(
      "clx123",
      "https://provider.example.com/authorize?state=desktop-session-1",
      "desktop-session-1",
    );

    captured?.({ serverId: "clx123", code: "code-1", state: "desktop-session-1" });
    await expect(connecting).resolves.toBe("connected");
    expect(rpcMock.mcp.oauth.complete).toHaveBeenCalledWith({
      sessionId: "desktop-session-1",
      code: "code-1",
      state: "desktop-session-1",
    });
    expect(cancel).not.toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalled();
  } finally {
    delete window.kryptonDesktop;
  }
});

it.each([
  { endpoint: true, spaceId: null },
  { endpoint: true, spaceId: undefined },
  { endpoint: false, spaceId: undefined },
])("keeps the initiating space for OAuth %o", async ({ endpoint, spaceId }) => {
  openPopup();
  const controller = new AbortController();
  const { signal } = controller;
  try {
    const connecting = endpoint
      ? connectMcpEndpoint({ name: "Docs", endpoint: "https://docs.example/mcp", spaceId, signal })
      : connectMcpOauth("clx123", spaceId, undefined, { signal });
    rpcMock.selection = "second";
    await vi.waitFor(() => expect(window.open).toHaveBeenCalledOnce());
    controller.abort();
    await connecting;
    expect(localStorage.getItem(`${MCP_OAUTH_CHANNEL}:session-1`)).toBe(
      spaceId === null ? "" : "first",
    );
  } finally {
    controller.abort();
    rpcMock.selection = "first";
    localStorage.removeItem(`${MCP_OAUTH_CHANNEL}:session-1`);
  }
});
