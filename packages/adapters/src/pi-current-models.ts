// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { Api, Model, MutableModels } from "@earendil-works/pi-ai";

/** Fill catalog gaps until the bundled provider library includes these releases. */
export function supplementPiModels(models: MutableModels): MutableModels {
  // ponytail: runtime tests stub builtinModels() without the provider API; nothing to correct there.
  if (typeof models.getProvider !== "function") return models;
  // Published API metadata, not ChatGPT subscription entitlement. Correct only
  // the bundled known-stale Responses rows; future upstream values win.
  // Sources: https://developers.openai.com/api/docs/models/gpt-6-{astra,sol,luna} and gpt-6.1-sol
  // Verified 2026-10-05: context 1,050,000, output 128,000.
  const openai = models.getProvider("openai");
  if (openai) {
    const originals = openai.getModels();
    const corrected = originals.map((model) =>
      ["gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-6.1-sol"].includes(model.id) &&
      model.provider === "openai" &&
      model.api === "openai-responses" &&
      model.contextWindow === 272000 &&
      model.maxTokens === 128000
        ? { ...model, contextWindow: 1050000 }
        : model,
    );
    models.setProvider({ ...openai, getModels: () => corrected });
  }
  function add(
    providerId: string,
    baseId: string,
    overrides: Partial<Model<Api>> & { id: string },
    replace = false, // Krypton fork: re-price a model the bundled catalog now ships
  ) {
    if (!replace && models.getModel(providerId, overrides.id)) return;
    const provider = models.getProvider(providerId);
    const base = models.getModel(providerId, baseId);
    if (!provider || !base) throw new Error(`Missing model baseline: ${providerId}/${baseId}`);
    const model = { ...base, ...overrides };
    models.setProvider({
      ...provider,
      getModels: () => [model, ...provider.getModels().filter((m) => m.id !== model.id)],
    });
  }
  add("anthropic", "claude-sonnet-5", {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    thinkingLevelMap: {
      off: null,
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    },
    compat: {
      forceAdaptiveThinking: true,
      supportsTemperature: false,
      supportsStrictTools: true,
      supportsMidConvoEffort: true,
      supportsMidConvoSystemMessages: true,
      supportsMidConvoToolChanges: true,
    },
  });
  const sol = models.getModel("openai-codex", "gpt-6-sol");
  // https://developers.openai.com/api/docs/models/gpt-6.1-sol (2026-10-05).
  add("openai", "gpt-6-sol", {
    id: "gpt-6.1-sol",
    name: "GPT-6.1 Sol",
    contextWindow: 1050000,
    maxTokens: 128000,
    thinkingLevelMap: {
      off: null,
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    },
  });
  add("openai-codex", "gpt-6-sol", {
    id: "gpt-6.1-sol",
    name: "GPT-6.1 Sol",
    thinkingLevelMap: {
      off: null,
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    },
    cost: {
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2.5,
      tiers: [{ inputTokensAbove: 272000, input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5 }],
    },
    // Subscription transport keeps its own window until account discovery.
    contextWindow: sol?.contextWindow ?? 272000,
  });
  return models;
}
