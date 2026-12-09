// Krypton fork, October 2026: public client config route.
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  KRYPTON_CLIENT_CONFIG_PATH,
  kryptonClientConfig,
  mountKryptonClientConfig,
} from "./krypton-client-config.js";

describe("krypton client config", () => {
  it("defaults to no support link and the krypton.bot cloud", () => {
    expect(kryptonClientConfig({})).toEqual({
      cloud: false,
      supportUrl: null,
      submitPluginUrl: null,
      cloudUrl: "https://krypton.bot",
      onboardingSteps: true,
      githubSignIn: false,
    });
  });

  it("turns the onboarding steps off only when asked", () => {
    expect(kryptonClientConfig({ KRYPTON_ONBOARDING_STEPS: "off" }).onboardingSteps).toBe(false);
    expect(kryptonClientConfig({ KRYPTON_ONBOARDING_STEPS: "on" }).onboardingSteps).toBe(true);
  });

  it("accepts only https links", () => {
    expect(
      kryptonClientConfig({
        KRYPTON_SUPPORT_URL: "https://discord.gg/example",
        KRYPTON_CLOUD_URL: "https://cloud.example.com/",
      }),
    ).toEqual({
      cloud: false,
      supportUrl: "https://discord.gg/example",
      submitPluginUrl: null,
      cloudUrl: "https://cloud.example.com",
      onboardingSteps: true,
      githubSignIn: false,
    });
    for (const bad of ["http://discord.gg/example", "javascript:alert(1)", "not a url", "  "]) {
      const config = kryptonClientConfig({ KRYPTON_SUPPORT_URL: bad, KRYPTON_CLOUD_URL: bad });
      expect(config.supportUrl, bad).toBeNull();
      expect(config.cloudUrl, bad).toBe("https://krypton.bot");
    }
  });

  it("reads the submit-plugin channel link, https only", () => {
    const channel = "https://discord.com/channels/1/2";
    expect(kryptonClientConfig({ KRYPTON_SUBMIT_PLUGIN_URL: channel }).submitPluginUrl).toBe(
      channel,
    );
    expect(
      kryptonClientConfig({ KRYPTON_SUBMIT_PLUGIN_URL: "http://discord.com/x" }).submitPluginUrl,
    ).toBeNull();
  });

  it("serves the config without a session", async () => {
    const app = new Hono();
    mountKryptonClientConfig(app, { KRYPTON_SUPPORT_URL: "https://discord.gg/example" });
    const response = await app.request(KRYPTON_CLIENT_CONFIG_PATH);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      cloud: false,
      supportUrl: "https://discord.gg/example",
      submitPluginUrl: null,
      cloudUrl: "https://krypton.bot",
      onboardingSteps: true,
      githubSignIn: false,
    });
  });
});
