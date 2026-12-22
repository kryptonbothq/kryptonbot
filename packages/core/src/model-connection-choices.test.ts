import { connectionDisplayName, soleConnectionDefaultNames } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import {
  connectedModelChoices,
  groupModelChoices,
  modelOptionKey,
  parseModelOptionKey,
  withOfferedConnection,
} from "./models/model-providers.js";

const catalog = [
  { provider: "anthropic", id: "claude-opus", label: "Claude Opus", providerName: "Anthropic" },
  { provider: "anthropic", id: "claude-sonnet", label: "Claude Sonnet", providerName: "Anthropic" },
  { provider: "openai", id: "gpt", label: "GPT", providerName: "OpenAI" },
];
const names = {
  name: (credential: { provider: string; label: string }) =>
    connectionDisplayName(credential, "Anthropic"),
  any: "Any connection",
};

describe("model option keys", () => {
  it("round-trips a pinned connection and leaves plain keys as they were", () => {
    expect(modelOptionKey("anthropic", "claude-opus")).toBe("anthropic::claude-opus");
    const pinned = modelOptionKey("anthropic", "claude-opus", "cred2");
    expect(pinned).toBe("anthropic@cred2::claude-opus");
    expect(parseModelOptionKey(pinned)).toEqual({
      provider: "anthropic",
      modelId: "claude-opus",
      credentialId: "cred2",
    });
    // A pin saved in the older `@connection:provider::model` form still parses.
    expect(parseModelOptionKey("@cred2:anthropic::claude-opus")).toEqual({
      provider: "anthropic",
      modelId: "claude-opus",
      credentialId: "cred2",
    });
    expect(parseModelOptionKey("anthropic::claude-opus")).toEqual({
      provider: "anthropic",
      modelId: "claude-opus",
    });
    expect(parseModelOptionKey("@:anthropic::x")).toBeNull();
  });
});

describe("connectedModelChoices per connection", () => {
  it("keeps one group per provider with a single connection", () => {
    const choices = connectedModelChoices(
      [
        { id: "a", provider: "anthropic", label: "Anthropic" },
        { id: "o", provider: "openai", label: "openai" },
      ],
      catalog,
      names,
    );
    expect(choices.every((choice) => !choice.credentialId)).toBe(true);
    expect(choices.map((choice) => choice.key)).toEqual([
      "anthropic::claude-opus",
      "anthropic::claude-sonnet",
      "openai::gpt",
    ]);
  });

  it("offers every model on each connection of a provider connected twice, named by the member", () => {
    const choices = connectedModelChoices(
      [
        { id: "c1", provider: "anthropic", label: "work" },
        { id: "c2", provider: "anthropic", label: "work2" },
      ],
      catalog,
      names,
    );
    const opusOnWork2 = choices.find(
      (choice) => choice.modelId === "claude-opus" && choice.credentialId === "c2",
    );
    expect(opusOnWork2).toMatchObject({
      key: "anthropic@c2::claude-opus",
      provider: "anthropic",
      modelId: "claude-opus",
      providerLabel: "Anthropic (work2)",
    });
    expect(groupModelChoices(choices, "").map((section) => section.heading)).toEqual([
      "Anthropic (Any connection)",
      "Anthropic (work)",
      "Anthropic (work2)",
    ]);
    // "Any connection" keeps the plain key, so a bot without a pin selects it as before.
    expect(choices.filter((choice) => !choice.credentialId).map((choice) => choice.key)).toEqual([
      "anthropic::claude-opus",
      "anthropic::claude-sonnet",
    ]);
  });

  it("offers a model only on the connections that can run it", () => {
    const choices = connectedModelChoices(
      [
        { id: "pro", provider: "anthropic", label: "work" },
        { id: "plus", provider: "anthropic", label: "work2" },
      ],
      catalog.map((entry) =>
        entry.id === "claude-opus" ? { ...entry, credentialIds: ["pro"] } : entry,
      ),
      names,
    );
    const pinned = choices.filter((choice) => choice.credentialId);
    expect(pinned.map((choice) => choice.key)).toEqual([
      "anthropic@pro::claude-opus",
      "anthropic@pro::claude-sonnet",
      "anthropic@plus::claude-sonnet",
    ]);
  });

  it("keeps the old list when no names are given", () => {
    const choices = connectedModelChoices(
      [
        { id: "c1", provider: "anthropic", label: "work" },
        { id: "c2", provider: "anthropic", label: "work2" },
      ],
      catalog,
    );
    expect(choices.map((choice) => choice.key)).toEqual([
      "anthropic::claude-opus",
      "anthropic::claude-sonnet",
    ]);
  });
});

describe("withOfferedConnection", () => {
  const pinned = { provider: "anthropic", modelId: "claude-opus", credentialId: "c2" };

  it("keeps a pin the picker offers", () => {
    const choices = connectedModelChoices(
      [
        { id: "c1", provider: "anthropic", label: "work" },
        { id: "c2", provider: "anthropic", label: "work2" },
      ],
      catalog,
      names,
    );
    expect(withOfferedConnection(pinned, choices)).toBe(pinned);
  });

  it("reads a leftover pin as any connection once its sibling is gone, keeping the model", () => {
    const choices = connectedModelChoices(
      [{ id: "c2", provider: "anthropic", label: "work2" }],
      catalog,
      names,
    );
    expect(withOfferedConnection(pinned, choices)).toEqual({ ...pinned, credentialId: null });
    expect(withOfferedConnection({ ...pinned, modelId: "custom-id" }, choices)).toEqual({
      ...pinned,
      modelId: "custom-id",
      credentialId: null,
    });
    expect(withOfferedConnection(null, choices)).toBeNull();
  });
});

describe("connection names", () => {
  const subscription = { id: "c1", provider: "anthropic", label: "Pro plan" };

  // A label equal to the provider id is hidden in any case (upstream), so the default name here is distinct.
  it("hides a default label only on the provider's sole connection", () => {
    expect(
      connectionDisplayName(
        subscription,
        "Claude subscription",
        soleConnectionDefaultNames(subscription, [subscription], ["Pro plan"]),
      ),
    ).toBe("Claude subscription");
    const second = { id: "c2", provider: "anthropic", label: "Pro plan 2" };
    expect(
      connectionDisplayName(
        subscription,
        "Claude subscription",
        soleConnectionDefaultNames(subscription, [subscription, second], ["Pro plan"]),
      ),
    ).toBe("Claude subscription (Pro plan)");
    expect(
      connectionDisplayName(
        second,
        "Claude subscription",
        soleConnectionDefaultNames(second, [subscription, second], ["Pro plan"]),
      ),
    ).toBe("Claude subscription (Pro plan 2)");
  });

  it("shows the member's own names", () => {
    expect(connectionDisplayName({ ...subscription, label: "work" }, "Claude subscription")).toBe(
      "Claude subscription (work)",
    );
  });
});
