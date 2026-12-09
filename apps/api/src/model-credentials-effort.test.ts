// Krypton fork: a new provider connection starts Chief (the main model) at the mapped effort.
import { describe, expect, it } from "vitest";
import { startingThinking } from "./models/model-credentials.js";

describe("startingThinking", () => {
  const base = { requested: undefined, isNewConnection: true } as const;

  it("uses the mapped effort for a new connection's recommended model", () => {
    expect(
      startingThinking({
        ...base,
        provider: "openrouter",
        defaultModel: "deepseek/deepseek-v4.1-flash",
      }),
    ).toBe("high");
    expect(
      startingThinking({ ...base, provider: "anthropic", defaultModel: "claude-haiku-5-5" }),
    ).toBe("low");
    expect(startingThinking({ ...base, provider: "xai", defaultModel: "grok-4.7" })).toBe("medium");
  });

  it("starts a Claude sign-in's Sonnet 5.5 at medium", () => {
    expect(
      startingThinking({ ...base, provider: "anthropic", defaultModel: "claude-sonnet-5-5" }),
    ).toBe("medium");
  });

  it("keeps an effort the caller chose, including none", () => {
    expect(
      startingThinking({
        ...base,
        requested: "max",
        provider: "openai",
        defaultModel: "gpt-6-luna",
      }),
    ).toBe("max");
    expect(
      startingThinking({
        ...base,
        requested: null,
        provider: "openai",
        defaultModel: "gpt-6-luna",
      }),
    ).toBeNull();
  });

  it("leaves a reconnect, a non-recommended model and an unmapped provider alone", () => {
    expect(
      startingThinking({
        ...base,
        isNewConnection: false,
        provider: "openai",
        defaultModel: "gpt-6-luna",
      }),
    ).toBeUndefined();
    expect(
      startingThinking({ ...base, provider: "openai", defaultModel: "gpt-4" }),
    ).toBeUndefined();
    expect(
      startingThinking({ ...base, provider: "openai-compatible", defaultModel: "m" }),
    ).toBeUndefined();
    expect(startingThinking({ ...base, provider: "openai", defaultModel: null })).toBeUndefined();
  });
});
