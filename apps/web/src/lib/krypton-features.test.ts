// Krypton fork, October 2026: public-mode fallback of the cloud feature probe.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CLIENT_CONFIG,
  fetchKryptonClientConfig,
  fetchKryptonFeatures,
  kryptonUpgradeTarget,
} from "./krypton-features";

function respond(status: number, body: unknown = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchKryptonFeatures", () => {
  it("is public mode when the cloud route is missing", async () => {
    respond(404);
    await expect(fetchKryptonFeatures()).resolves.toEqual({ cloud: false });
  });

  it("is public mode when the request fails or the body is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("offline"))),
    );
    await expect(fetchKryptonFeatures()).resolves.toEqual({ cloud: false });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>", { status: 200 })),
    );
    await expect(fetchKryptonFeatures()).resolves.toEqual({ cloud: false });
    respond(500);
    await expect(fetchKryptonFeatures()).resolves.toEqual({ cloud: false });
  });

  it("reads the plan and only true flags from the cloud", async () => {
    respond(200, { plan: "pro", features: { supermemory: true, mcpCatalog: "yes" } });
    await expect(fetchKryptonFeatures()).resolves.toEqual({
      cloud: true,
      plan: "pro",
      features: { supermemory: true, mcpCatalog: false, higgsfield: false, computers: false },
    });
  });
});

describe("fetchKryptonClientConfig", () => {
  it("falls back to the defaults on error", async () => {
    respond(404);
    await expect(fetchKryptonClientConfig()).resolves.toEqual(DEFAULT_CLIENT_CONFIG);
  });

  it("drops a support link that is not https", async () => {
    respond(200, {
      cloud: false,
      supportUrl: "http://discord.gg/x",
      cloudUrl: "https://krypton.bot/",
    });
    await expect(fetchKryptonClientConfig()).resolves.toEqual({
      cloud: false,
      supportUrl: null,
      submitPluginUrl: null,
      cloudUrl: "https://krypton.bot",
      onboardingSteps: true,
      githubSignIn: false,
    });
  });
});

describe("kryptonUpgradeTarget", () => {
  it("sends self-host to cloud sign-up and the cloud to billing", () => {
    expect(kryptonUpgradeTarget({ cloud: false }, DEFAULT_CLIENT_CONFIG)).toEqual({
      href: "https://krypton.bot/sign-up",
      external: true,
    });
    expect(
      kryptonUpgradeTarget(
        {
          cloud: true,
          plan: "free",
          features: { supermemory: false, mcpCatalog: false, higgsfield: false, computers: false },
        },
        DEFAULT_CLIENT_CONFIG,
      ),
    ).toEqual({ href: "/app?settings=billing", external: false });
  });

  it("opens the MCP only plan after sign-up for catalog apps on self-host", () => {
    expect(kryptonUpgradeTarget({ cloud: false }, DEFAULT_CLIENT_CONFIG, "mcp")).toEqual({
      href: "https://krypton.bot/sign-up?plan=mcp",
      external: true,
    });
  });
});
