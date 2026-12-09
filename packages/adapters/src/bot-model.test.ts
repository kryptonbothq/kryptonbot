// Added for the Krypton fork, October 2026: set_bot_model planning rules.
import { describe, expect, it } from "vitest";
import { planBotModelChange } from "./bot-model.js";

const catalog = [
  {
    provider: "anthropic",
    id: "claude-opus-5-5",
    thinkingLevels: ["off", "medium", "high"] as never,
  },
  { provider: "anthropic", id: "claude-haiku", thinkingLevels: ["off"] as never },
  { provider: "openai", id: "gpt-x", thinkingLevels: ["off", "high"] as never },
  { provider: "other", id: "claude-opus-5-5", thinkingLevels: ["off"] as never },
];
const unset = { modelProvider: null, modelId: null, thinkingLevel: null };

describe("planBotModelChange", () => {
  it("sets model and level from a connected provider", () => {
    expect(
      planBotModelChange({ model: "claude-opus-5-5", thinking_level: "high" }, unset, catalog, [
        "anthropic",
      ]),
    ).toEqual({
      patch: { modelProvider: "anthropic", modelId: "claude-opus-5-5", thinkingLevel: "high" },
    });
  });

  it("rejects a model whose provider is not connected", () => {
    const result = planBotModelChange({ model: "gpt-x" }, unset, catalog, ["anthropic"]);
    expect(result).toHaveProperty("error");
  });

  it("asks for provider when two connected providers share the id", () => {
    const result = planBotModelChange({ model: "claude-opus-5-5" }, unset, catalog, [
      "anthropic",
      "other",
    ]);
    expect(result).toEqual({ error: expect.stringContaining("Pass provider") });
    expect(
      planBotModelChange({ model: "claude-opus-5-5", provider: "other" }, unset, catalog, [
        "anthropic",
        "other",
      ]),
    ).toEqual({
      patch: { modelProvider: "other", modelId: "claude-opus-5-5", thinkingLevel: null },
    });
  });

  it("rejects a level the model cannot use and unknown levels", () => {
    const current = { modelProvider: "anthropic", modelId: "claude-haiku", thinkingLevel: null };
    expect(planBotModelChange({ thinking_level: "high" }, current, catalog, ["anthropic"])).toEqual(
      {
        error: expect.stringContaining("off"),
      },
    );
    expect(planBotModelChange({ thinking_level: "huge" }, current, catalog, ["anthropic"])).toEqual(
      {
        error: expect.stringContaining("thinking_level must be one of"),
      },
    );
  });

  it("drops a kept level the new model cannot use", () => {
    const current = {
      modelProvider: "anthropic",
      modelId: "claude-opus-5-5",
      thinkingLevel: "high",
    };
    expect(planBotModelChange({ model: "claude-haiku" }, current, catalog, ["anthropic"])).toEqual({
      patch: { modelProvider: "anthropic", modelId: "claude-haiku", thinkingLevel: null },
    });
  });

  it("default clears back to the space default", () => {
    const current = {
      modelProvider: "anthropic",
      modelId: "claude-opus-5-5",
      thinkingLevel: "high",
    };
    expect(
      planBotModelChange({ model: "default", thinking_level: "default" }, current, catalog, []),
    ).toEqual({ patch: unset });
  });

  it("needs model or thinking_level", () => {
    expect(planBotModelChange({}, unset, catalog, ["anthropic"])).toHaveProperty("error");
  });
});

describe("set_bot_model listing", () => {
  it("shows connections, the main model and its fallbacks without secrets", async () => {
    const { setBotModel } = await import("./bot-model.js");
    const prisma = {
      userModelCredential: {
        findMany: async () => [{ provider: "anthropic", label: "Work key" }],
      },
      bot: { findMany: async () => [] },
      spaceSettingOverride: { findUnique: async () => null },
      userModelRoleChoice: {
        findMany: async () => [
          {
            role: "main",
            position: 0,
            provider: "anthropic",
            modelId: "claude-opus-5-5",
            thinkingLevel: "high",
            credentialId: null,
          },
          {
            role: "main",
            position: 1,
            provider: "openai",
            modelId: "gpt-6-luna",
            thinkingLevel: null,
            credentialId: null,
          },
        ],
      },
    };
    const listing = (await setBotModel(
      prisma as never,
      { spaceId: "s", userId: "u", botId: "b" },
      {},
    )) as Record<string, unknown>;
    expect(listing.connections).toEqual([
      expect.objectContaining({ provider: "anthropic", label: "Work key" }),
    ]);
    expect(JSON.stringify(listing.connections)).not.toContain("secret");
    expect(listing.mainModel).toBe("anthropic/claude-opus-5-5, thinking high");
    expect(listing.fallbacks).toEqual(["openai/gpt-6-luna, thinking default"]);
  });
});
