// Krypton fork, November 2026: integration sign-ins in the in-app auth session. Only the server's
// verified HTTPS return with the started state counts, never krypton://; a changed session or
// server drops it; a device or server without the verified return keeps the web fallback.
import { openAuthSessionAsync } from "expo-web-browser";
import { Linking } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureApiRequestContext, rpc } from "./api/api";
import { passwordResetCapabilities } from "./auth/api-auth";
import {
  gitHubStateIsMobile,
  inAppConnectionDeps,
  integrationReturnParams,
  runInAppSignIn,
  signInMcp,
} from "./integration-sign-in";

vi.mock("expo-web-browser", () => ({ openAuthSessionAsync: vi.fn() }));
const device = vi.hoisted(() => ({ OS: "ios", Version: "18.2" }));
vi.mock("react-native", () => ({
  Linking: { openURL: vi.fn(async () => true) },
  Platform: device,
}));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { passkeyRpIds: ["krypton.bot"] } } },
}));
vi.mock("./i18n/i18n", () => ({ t: (message: string) => message }));
vi.mock("./api/api", () => ({
  captureApiRequestContext: vi.fn(),
  currentApiBase: () => "https://krypton.bot",
  rpc: vi.fn(),
}));
vi.mock("./auth/api-auth", () => ({ passwordResetCapabilities: vi.fn() }));

const context = {
  apiBase: "https://krypton.bot",
  headers: { authorization: "Bearer app", "x-krypton-space-id": "space-1" },
  sessionGeneration: 1,
};
const RETURN = "https://krypton.bot/api/v1/krypton/app-return/integrations";
const returnedTo = (url: string) =>
  vi.mocked(openAuthSessionAsync).mockResolvedValueOnce({ type: "success", url } as never);
const b64 = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

beforeEach(() => {
  vi.mocked(captureApiRequestContext).mockResolvedValue(context);
  vi.mocked(passwordResetCapabilities).mockResolvedValue({
    passkeyRpId: "krypton.bot",
    nativePasskeys: { ios: true, android: false },
  } as never);
  Object.assign(device, { OS: "ios", Version: "18.2" });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe("return link", () => {
  it("accepts only the server's HTTPS return carrying the started state", () => {
    expect(
      integrationReturnParams(`${RETURN}?state=m.a&relay=r`, "m.a", RETURN)?.get("relay"),
    ).toBe("r");
    expect(
      integrationReturnParams(`${RETURN}?github_state=s&github_code=c`, "s", RETURN),
    ).not.toBeNull();
    expect(
      integrationReturnParams(`${RETURN}?mcp_state=m.b&mcp_code=c`, "m.b", RETURN),
    ).not.toBeNull();
    for (const url of [
      `${RETURN}?state=m.other&relay=r`,
      `${RETURN}?relay=r`,
      `${RETURN}/more?state=m.a`,
      "https://evil.test/api/v1/krypton/app-return/integrations?state=m.a",
      "http://krypton.bot/api/v1/krypton/app-return/integrations?state=m.a",
      "https://krypton.bot/integrations?state=m.a",
      "krypton://integrations?state=m.a&relay=r",
      "not a url",
    ])
      expect(integrationReturnParams(url, "m.a", RETURN), url).toBeNull();
    // krypton:// never carries an answer, even when a session was opened on it.
    expect(
      integrationReturnParams(
        "krypton://integrations?state=m.a&relay=r",
        "m.a",
        "krypton://integrations",
      ),
    ).toBeNull();
    // A connector's link has no state: its poll decides, the link only closes the session.
    expect(
      integrationReturnParams("krypton://integrations?connected=1", null, "krypton://integrations"),
    ).not.toBeNull();
    expect(integrationReturnParams(`${RETURN}?status=success`, null, RETURN)).not.toBeNull();
  });

  it("reads the mobile claim of a GitHub state", () => {
    expect(gitHubStateIsMobile(`${b64({ u: "u", a: 1 })}.sig`)).toBe(true);
    expect(gitHubStateIsMobile(`${b64({ u: "u" })}.sig`)).toBe(false);
    expect(gitHubStateIsMobile("garbage")).toBe(false);
  });
});

describe("MCP in the app", () => {
  it("drops the return when the session or the server changed meanwhile", async () => {
    for (const later of [
      { ...context, sessionGeneration: 2 },
      { ...context, apiBase: "https://other.example" },
    ]) {
      vi.mocked(rpc).mockResolvedValueOnce({
        status: "authorization_required",
        sessionId: "m.0b6f3a51",
        authorizationUrl: "https://auth.example/authorize?state=m.0b6f3a51",
      } as never);
      vi.mocked(openAuthSessionAsync).mockImplementationOnce(async () => {
        vi.mocked(captureApiRequestContext).mockResolvedValue(later);
        return { type: "success", url: `${RETURN}?mcp_code=code&mcp_state=m.0b6f3a51` } as never;
      });
      await expect(signInMcp("server-1")).rejects.toThrow("Sign-in expired. Try again.");
      vi.mocked(captureApiRequestContext).mockResolvedValue(context);
    }
  });
});

describe("devices without the verified return", () => {
  it.each([
    { OS: "ios", Version: "17.3" },
    { OS: "ios", Version: "16.7.10" },
    { OS: "android", Version: 35 },
  ])(
    "keep the web sign-in for MCP on $OS $Version, sending nothing to krypton://",
    async (next) => {
      Object.assign(device, next);
      vi.mocked(rpc).mockResolvedValueOnce({
        status: "authorization_required",
        sessionId: "0b6f3a51",
        authorizationUrl: "https://auth.example/authorize?state=0b6f3a51",
      } as never);
      await expect(signInMcp("server-1")).resolves.toBe("opened");
      expect(rpc).toHaveBeenCalledWith(
        "mcp/oauth/begin",
        { serverId: "server-1" },
        { requestContext: context },
      );
      expect(openAuthSessionAsync).not.toHaveBeenCalled();
    },
  );

  it("keeps the web sign-in while the server serves no association file for iOS", async () => {
    vi.mocked(passwordResetCapabilities).mockResolvedValue({
      passkeyRpId: "krypton.bot",
      nativePasskeys: { ios: false, android: false },
    } as never);
    await expect(runInAppSignIn("https://p/a", "m.a")).resolves.toBeNull();
    vi.mocked(passwordResetCapabilities).mockRejectedValue(new Error("offline"));
    await expect(runInAppSignIn("https://p/a", "m.a")).resolves.toBeNull();
    expect(openAuthSessionAsync).not.toHaveBeenCalled();
  });

  it("keeps the web sign-in on a server this binary is not associated with", async () => {
    await expect(
      runInAppSignIn("https://p/a", "m.a", "https://self-hosted.example"),
    ).resolves.toBeNull();
    expect(openAuthSessionAsync).not.toHaveBeenCalled();
  });

  it("closes a catalog connect on the plain app link where HTTPS is not caught", async () => {
    Object.assign(device, { OS: "android", Version: 35 });
    vi.mocked(openAuthSessionAsync).mockResolvedValueOnce({
      type: "success",
      url: "krypton://integrations?connected=1",
    } as never);
    await expect(runInAppSignIn("https://v/a", null)).resolves.not.toBeNull();
    expect(openAuthSessionAsync).toHaveBeenCalledWith("https://v/a", "krypton://integrations", {
      preferEphemeralSession: false,
      preferUniversalLinks: false,
    });
    // A sign-in with an answer never opens on krypton://.
    await expect(runInAppSignIn("https://p/a", "m.a")).resolves.toBeNull();
    expect(openAuthSessionAsync).toHaveBeenCalledOnce();
  });
});

describe("MCP", () => {
  it("MCP finishes an m. session in the app and opens the browser for an older server", async () => {
    vi.mocked(rpc).mockResolvedValueOnce({
      status: "authorization_required",
      sessionId: "m.0b6f3a51",
      authorizationUrl: "https://auth.example/authorize?state=m.0b6f3a51",
    } as never);
    returnedTo(`${RETURN}?mcp_code=code&mcp_state=m.0b6f3a51`);
    await expect(signInMcp("server-1")).resolves.toBe("connected");
    expect(rpc).toHaveBeenLastCalledWith(
      "mcp/oauth/complete",
      { sessionId: "m.0b6f3a51", code: "code", state: "m.0b6f3a51" },
      { requestContext: context },
    );
    vi.mocked(rpc).mockResolvedValueOnce({
      status: "authorization_required",
      sessionId: "0b6f3a51",
      authorizationUrl: "https://auth.example/authorize?state=0b6f3a51",
    } as never);
    await expect(signInMcp("server-1")).resolves.toBe("opened");
    expect(Linking.openURL).toHaveBeenCalledWith("https://auth.example/authorize?state=0b6f3a51");
    vi.mocked(rpc).mockResolvedValueOnce({ status: "already_connected" } as never);
    await expect(signInMcp("server-1")).resolves.toBe("already_connected");
  });
});

describe("catalog connectors", () => {
  it("opens the in-app session only when the server returns the vendor to the app", async () => {
    const deps = inAppConnectionDeps();
    vi.mocked(rpc).mockResolvedValueOnce({
      connectionId: "c",
      authorizationUrl: "https://v/a",
      appReturn: true,
    } as never);
    await deps.begin({ connectorId: "composio", provider: "gmail", displayName: "Gmail" });
    expect(rpc).toHaveBeenCalledWith(
      "connections/begin",
      { connectorId: "composio", provider: "gmail", displayName: "Gmail", client: "mobile" },
      {},
    );
    vi.mocked(openAuthSessionAsync).mockResolvedValueOnce({ type: "dismiss" } as never);
    await deps.openUrl("https://v/a");
    expect(openAuthSessionAsync).toHaveBeenCalledOnce();
    vi.mocked(rpc).mockResolvedValueOnce({
      connectionId: "c",
      authorizationUrl: "https://v/a",
    } as never);
    await deps.begin({ connectorId: "composio", provider: "gmail", displayName: "Gmail" });
    await deps.openUrl("https://v/a");
    expect(Linking.openURL).toHaveBeenCalledWith("https://v/a");
    expect(openAuthSessionAsync).toHaveBeenCalledOnce();
  });
});
