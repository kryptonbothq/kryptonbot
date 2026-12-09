// Krypton fork, November 2026: desktop integration sign-ins in the system browser. Registration
// by the signed-in renderer, one open, the provider's answer diverted to the loopback with a
// one-time ticket, and a redeem only for the user and workspace that started it, once.
import type { Actor } from "@krypton/contracts";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { mountGitHubOAuthCallback } from "./github-oauth.js";
import { mountKryptonAppReturn } from "./krypton-app-return.js";
import {
  KRYPTON_DESKTOP_CONNECT_TTL_MS,
  kryptonDesktopConnectMinted,
  kryptonDesktopRedirectValid,
  mountKryptonDesktopConnect,
} from "./krypton-desktop-connect.js";

const WEB = "https://app.krypton.test";
const LOOPBACK = "http://127.0.0.1:51234/callback";
const ADS_STATE = "m.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const ADS_URL = `https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=${ADS_STATE}`;
const MCP_STATE = "m.0b6f3a51-3c7e-4bb4-9a59-2d2f1c1f6a10";
const actor = (userId: string, spaceId: string): Actor => ({
  userId,
  spaceId,
  email: "customer@krypton.test",
  isDeploymentOwner: false,
});

let who: Actor | null;
let clock: number;

function mount() {
  const app = new Hono();
  const desktop = mountKryptonDesktopConnect(app, {
    sessionActor: async () => who,
    webOrigin: WEB,
    now: () => clock,
  });
  mountGitHubOAuthCallback(app, WEB, desktop);
  mountKryptonAppReturn(app, desktop);
  return app;
}

const post = (app: Hono, path: string, body: unknown, origin = WEB) =>
  app.request(`/api/v1/krypton/desktop-connect${path}`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** As the flow's start route does: this server made `url` for the member signed in now. */
const mint = (url: string) => who && kryptonDesktopConnectMinted(who, url);

async function register(app: Hono, kind = "ads", url = ADS_URL, redirectUri = LOOPBACK) {
  mint(url);
  return registerOnly(app, kind, url, redirectUri);
}

async function registerOnly(app: Hono, kind = "ads", url = ADS_URL, redirectUri = LOOPBACK) {
  const response = await post(app, "", { kind, url, redirectUri });
  return { response, body: (await response.json()) as { url: string; state: string } };
}

/** Register, open in the "browser", and have the provider answer on the app-return link. */
async function signIn(app: Hono) {
  const { body } = await register(app);
  const member = who;
  who = null; // the system browser has no Krypton session
  const opened = await app.request(new URL(body.url).pathname + new URL(body.url).search);
  expect(opened.status).toBe(303);
  expect(opened.headers.get("location")).toBe(ADS_URL);
  const back = await app.request(
    `/api/v1/krypton/app-return/integrations?${new URLSearchParams({ ads: "google", state: ADS_STATE, relay: "sealed" })}`,
  );
  expect(back.status).toBe(303);
  const loopback = new URL(back.headers.get("location")!);
  who = member;
  return { handle: body.state, loopback };
}

beforeEach(() => {
  who = actor("user-1", "space-1");
  clock = 1_000_000;
});

describe("desktop connect", () => {
  it("hands the browser's answer to the loopback and only the starting member redeems it", async () => {
    const app = mount();
    const { body } = await register(app);
    const open = new URL(body.url);
    // The shape every installed desktop build's browser bridge accepts.
    expect(open.origin).toBe(WEB);
    expect(open.searchParams.get("redirect_uri")).toBe(LOOPBACK);
    expect(open.searchParams.get("state")).toBe(body.state);
    const { handle, loopback } = await signIn(app);
    expect(`${loopback.origin}${loopback.pathname}`).toBe(LOOPBACK);
    expect(loopback.searchParams.get("state")).toBe(handle);
    const ticket = loopback.searchParams.get("code")!;
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(loopback.search).not.toContain("sealed");

    const redeemed = await post(app, "/redeem", { state: handle, ticket });
    expect(redeemed.status).toBe(200);
    expect(await redeemed.json()).toEqual({
      answer: { ads: "google", state: ADS_STATE, relay: "sealed" },
    });
  });

  it("refuses a replayed ticket", async () => {
    const app = mount();
    const { handle, loopback } = await signIn(app);
    const ticket = loopback.searchParams.get("code")!;
    expect((await post(app, "/redeem", { state: handle, ticket })).status).toBe(200);
    const again = await post(app, "/redeem", { state: handle, ticket });
    expect(again.status).toBe(400);
    expect(await again.json()).toEqual({ error: "expired" });
  });

  it("refuses another user or workspace, and leaves the ticket to its owner", async () => {
    const app = mount();
    const { handle, loopback } = await signIn(app);
    const ticket = loopback.searchParams.get("code")!;
    who = actor("user-2", "space-1");
    expect((await post(app, "/redeem", { state: handle, ticket })).status).toBe(400);
    who = actor("user-1", "space-2");
    expect((await post(app, "/redeem", { state: handle, ticket })).status).toBe(400);
    who = null;
    expect((await post(app, "/redeem", { state: handle, ticket })).status).toBe(401);
    who = actor("user-1", "space-1");
    expect((await post(app, "/redeem", { state: handle, ticket })).status).toBe(200);
  });

  it("refuses a wrong ticket, a cross-site caller and an expired answer", async () => {
    const app = mount();
    const { handle, loopback } = await signIn(app);
    const ticket = loopback.searchParams.get("code")!;
    expect((await post(app, "/redeem", { state: handle, ticket: "B".repeat(43) })).status).toBe(
      400,
    );
    expect(
      (await post(app, "/redeem", { state: handle, ticket }, "https://evil.test")).status,
    ).toBe(403);
    clock += KRYPTON_DESKTOP_CONNECT_TTL_MS;
    expect((await post(app, "/redeem", { state: handle, ticket })).status).toBe(400);
  });

  it("opens each link once, so it never works as a redirector", async () => {
    const app = mount();
    const { body } = await register(app);
    const path = new URL(body.url).pathname + new URL(body.url).search;
    expect((await app.request(path)).status).toBe(303);
    const again = await app.request(path);
    expect(again.status).toBe(410);
    expect(again.headers.get("location")).toBeNull();
    expect((await app.request("/api/v1/krypton/desktop-connect/open?state=nope")).status).toBe(410);
  });

  it("takes one answer per sign-in; a second callback for the state never reaches a loopback", async () => {
    const app = mount();
    await signIn(app);
    const second = await app.request(
      `/api/v1/krypton/app-return/integrations?${new URLSearchParams({ ads: "google", state: ADS_STATE, relay: "other" })}`,
    );
    expect(second.headers.get("location")).not.toContain("127.0.0.1");
  });

  it("leaves returns it did not register as they were (mobile and web)", async () => {
    const app = mount();
    const mobile = await app.request(
      `/api/v1/krypton/app-return/integrations?${new URLSearchParams({ ads: "google", state: ADS_STATE, relay: "x" })}`,
    );
    expect(mobile.status).toBe(200);
    const github = await app.request("/api/v1/krypton/github/callback?code=c&state=s");
    expect(github.headers.get("location")).toBe(
      `${WEB}/app?integrations&github_code=c&github_state=s`,
    );
  });

  it("diverts GitHub's callback and an MCP return for registered states", async () => {
    const app = mount();
    const gitHubUrl = "https://github.com/login/oauth/authorize?client_id=x&state=signed.gh";
    const { body } = await register(app, "github", gitHubUrl);
    await app.request(new URL(body.url).pathname + new URL(body.url).search);
    const github = await app.request("/api/v1/krypton/github/callback?code=c&state=signed.gh");
    const loopback = new URL(github.headers.get("location")!);
    expect(loopback.origin).toBe("http://127.0.0.1:51234");
    const redeemed = await post(app, "/redeem", {
      state: body.state,
      ticket: loopback.searchParams.get("code"),
    });
    expect(await redeemed.json()).toEqual({
      answer: { github_code: "c", github_state: "signed.gh" },
    });

    const mcpUrl = `https://auth.vendor.test/authorize?state=${MCP_STATE}`;
    const mcp = await register(app, "mcp", mcpUrl);
    expect(mcp.response.status).toBe(200);
    await app.request(new URL(mcp.body.url).pathname + new URL(mcp.body.url).search);
    const back = await app.request(
      `/api/v1/krypton/app-return/integrations?mcp_code=k&mcp_state=${MCP_STATE}`,
    );
    expect(back.headers.get("location")).toMatch(/^http:\/\/127\.0\.0\.1:51234\/callback\?code=/);
  });

  it("registers only a URL this server made for the same member, never one chosen by a caller", async () => {
    const app = mount();
    // The MCP open redirect: a real session's state on a URL the caller picked.
    kryptonDesktopConnectMinted(who!, `https://auth.vendor.test/authorize?state=${MCP_STATE}`);
    expect(
      (await registerOnly(app, "mcp", `https://evil.test/?state=${MCP_STATE}`)).response.status,
    ).toBe(400);
    expect(
      (await registerOnly(app, "ads", `https://evil.test/?state=${ADS_STATE}`)).response.status,
    ).toBe(400);
    // Minted for another member or workspace.
    who = actor("user-2", "space-1");
    mint(ADS_URL);
    who = actor("user-1", "space-1");
    expect((await registerOnly(app)).response.status).toBe(400);
    who = actor("user-1", "space-2");
    mint(ADS_URL);
    who = actor("user-1", "space-1");
    expect((await registerOnly(app)).response.status).toBe(400);
    expect(
      (await register(app, "ads", ADS_URL, "http://evil.test:5000/callback")).response.status,
    ).toBe(400);
    expect((await register(app, "nope")).response.status).toBe(400);
    mint(ADS_URL);
    expect(
      (
        await post(
          app,
          "",
          { kind: "ads", url: ADS_URL, redirectUri: LOOPBACK },
          "https://evil.test",
        )
      ).status,
    ).toBe(403);
    who = null;
    expect((await registerOnly(app)).response.status).toBe(401);
  });

  it("a newer sign-in replaces one still waiting, so abandoned ones never pile up", async () => {
    const app = mount();
    const first = await register(app);
    for (let index = 0; index < 12; index += 1) {
      const state = `m.${String(index).padStart(32, "A")}`;
      const url = `https://www.facebook.com/v26.0/dialog/oauth?state=${state}`;
      expect((await register(app, "ads", url)).response.status).toBe(200);
    }
    const path = new URL(first.body.url).pathname + new URL(first.body.url).search;
    expect((await app.request(path)).status).toBe(410);
  });

  it("carries on only the answer's known values, each bounded", async () => {
    const app = mount();
    const { body } = await register(app);
    await app.request(new URL(body.url).pathname + new URL(body.url).search);
    const back = await app.request(
      `/api/v1/krypton/app-return/integrations?${new URLSearchParams({ ads: "google", state: ADS_STATE, relay: "r".repeat(5000), junk: "x".repeat(5000) })}`,
    );
    const ticket = new URL(back.headers.get("location")!).searchParams.get("code");
    const { answer } = (await (
      await post(app, "/redeem", { state: body.state, ticket })
    ).json()) as {
      answer: Record<string, string>;
    };
    expect(Object.keys(answer).sort()).toEqual(["ads", "relay", "state"]);
    expect(answer.relay).toHaveLength(2048);
  });

  it("accepts only the desktop's loopback callback", () => {
    expect(kryptonDesktopRedirectValid(LOOPBACK)).toBe(true);
    expect(kryptonDesktopRedirectValid("http://localhost:49152/callback")).toBe(true);
    for (const bad of [
      "https://127.0.0.1:51234/callback",
      "http://127.0.0.1:80/callback",
      "http://127.0.0.1:51234/other",
      "http://127.0.0.1:51234/callback?x=1",
      "http://user@127.0.0.1:51234/callback",
      "http://192.168.1.2:51234/callback",
      42,
    ])
      expect(kryptonDesktopRedirectValid(bad), String(bad)).toBe(false);
  });
});
