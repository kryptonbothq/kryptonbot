import type { ThreadContextUsage } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import {
  chatContextTone,
  chatContextView,
  formatTokenCount,
  providerUsageUrl,
} from "./chat-context-usage.js";

const usage = (over: Partial<NonNullable<ThreadContextUsage>> = {}): ThreadContextUsage => ({
  provider: "openrouter",
  model: "anthropic/claude-sonnet-4.5",
  runProvider: null,
  runModel: null,
  modelCredentialId: null,
  usedTokens: 50_000,
  recordedAt: "2026-10-30T10:00:00.000Z",
  ...over,
});
const catalog = [
  { provider: "openrouter", id: "anthropic/claude-sonnet-4.5", contextWindow: 200_000 },
  { provider: "anthropic", id: "claude-opus-4-1", contextWindow: 200_000 },
  { provider: "openai-codex", id: "gpt-5", contextWindow: 400_000 },
  { provider: "openai", id: "gpt-5", contextWindow: 400_000 },
  { provider: "google", id: "gemini-x" },
];

describe("chatContextView", () => {
  it("maps the deployment's own model onto the catalog window", () => {
    expect(chatContextView(usage(), catalog, [])).toEqual({
      usedTokens: 50_000,
      contextWindow: 200_000,
      percent: 25,
      tone: "normal",
      limits: { kind: "included" },
    });
  });

  it("hides the ring when nothing is recorded or the window is unknown", () => {
    expect(chatContextView(null, catalog, [])).toBeNull();
    expect(chatContextView(undefined, catalog, [])).toBeNull();
    expect(
      chatContextView(usage({ provider: "google", model: "gemini-x" }), catalog, []),
    ).toBeNull();
    expect(chatContextView(usage({ model: "unknown" }), catalog, [])).toBeNull();
    expect(chatContextView(usage(), undefined, [])).toBeNull();
  });

  it("hides the ring for a connection that was removed", () => {
    expect(chatContextView(usage({ modelCredentialId: "gone" }), catalog, [])).toBeNull();
  });

  it("falls back to the run's model when the served id is not in the catalog", () => {
    const view = chatContextView(
      usage({
        model: "anthropic/claude-sonnet-4.5:beta",
        runProvider: "openrouter",
        runModel: "anthropic/claude-sonnet-4.5",
      }),
      catalog,
      [],
    );
    expect(view?.contextWindow).toBe(200_000);
  });

  it("uses a subscription sign-in's plan windows", () => {
    const view = chatContextView(
      usage({
        provider: "anthropic",
        model: "claude-opus-4-1",
        modelCredentialId: "c1",
        usedTokens: 170_000,
      }),
      catalog,
      [{ id: "c1", provider: "anthropic", authKind: "oauth" }],
    );
    expect(view).toMatchObject({ percent: 85, tone: "warning" });
    expect(view?.limits).toEqual({
      kind: "subscription",
      credentialId: "c1",
      provider: "anthropic",
    });
  });

  it("points an API key at the provider's usage page", () => {
    const view = chatContextView(
      usage({ provider: "openai", model: "gpt-5", modelCredentialId: "k1", usedTokens: 396_000 }),
      catalog,
      [{ id: "k1", provider: "openai", authKind: "api_key" }],
    );
    expect(view).toMatchObject({ percent: 99, tone: "critical" });
    expect(view?.limits).toEqual({
      kind: "provider",
      provider: "openai",
      url: "https://platform.openai.com/usage",
    });
  });

  it("prefers a custom server's own window and links no provider page", () => {
    const view = chatContextView(
      usage({
        provider: "openai-compatible",
        model: "llama",
        modelCredentialId: "s1",
        usedTokens: 8_192,
      }),
      catalog,
      [
        {
          id: "s1",
          provider: "openai-compatible",
          authKind: "openai_compatible",
          contextWindow: 32_768,
        },
      ],
    );
    expect(view).toMatchObject({ contextWindow: 32_768, percent: 25 });
    expect(view?.limits).toEqual({ kind: "provider", provider: "openai-compatible", url: null });
  });

  it("caps an overfull reading at 100%", () => {
    expect(chatContextView(usage({ usedTokens: 250_000 }), catalog, [])?.percent).toBe(100);
  });
});

describe("helpers", () => {
  it("shifts tone above 80% and 95%", () => {
    expect([80, 81, 95, 96].map(chatContextTone)).toEqual([
      "normal",
      "warning",
      "warning",
      "critical",
    ]);
  });

  it("knows sign-in and key usage pages", () => {
    expect(providerUsageUrl("anthropic", true)).toBe("https://claude.ai/settings/usage");
    expect(providerUsageUrl("anthropic")).toBe("https://console.anthropic.com/settings/usage");
    expect(providerUsageUrl("unknown")).toBeNull();
  });

  it("formats compact token counts", () => {
    expect(formatTokenCount(12_345)).toBe("12.3K");
    expect(formatTokenCount(200_000)).toBe("200K");
  });
});
