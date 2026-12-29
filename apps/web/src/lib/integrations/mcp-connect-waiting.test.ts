// Krypton fork, November 2026: sign-in popup waiting, Cancel and timeout (kept from the free edition's mcp-connect tests).
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ begin: vi.fn(), complete: vi.fn(), list: vi.fn() }));
const rpcMock = vi.hoisted(() => ({
  mcp: { oauth: { begin: api.begin, complete: api.complete }, servers: { list: api.list } },
}));
vi.mock("../query/rpc", () => ({
  rpc: rpcMock,
  rpcForSpace: () => rpcMock,
  createSpaceRpc: () => rpcMock,
  selectedSpaceId: () => null,
}));

const { connectMcpOauth, mcpSignInWaiting, MCP_OAUTH_CHANNEL } = await import("./mcp-connect");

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

describe("connectMcpOauth waiting", () => {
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
