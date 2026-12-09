import type { ModelRoleChoice } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import { withSameProviderFallbacks } from "./models/model-roles.js";

const connection = (
  id: string,
  priority: number,
  provider = "anthropic",
  kind: string | undefined = "oauth",
) => ({
  id,
  provider,
  priority,
  kind,
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

describe("withSameProviderFallbacks", () => {
  const active = {
    provider: "anthropic",
    modelId: "claude-opus",
    thinkingLevel: "high",
    credentialId: "work",
  };
  const otherModel: ModelRoleChoice = {
    provider: "openai",
    modelId: "gpt",
    thinkingLevel: null,
  };

  it("tries the same model and effort on the provider's other connections before other backups", () => {
    const fallbacks = withSameProviderFallbacks([otherModel], active, [
      connection("work3", 2),
      connection("work", 0),
      connection("work2", 1),
      connection("work-openai", 3, "openai"),
    ]);
    expect(fallbacks).toEqual([
      {
        provider: "anthropic",
        modelId: "claude-opus",
        thinkingLevel: "high",
        credentialId: "work2",
      },
      {
        provider: "anthropic",
        modelId: "claude-opus",
        thinkingLevel: "high",
        credentialId: "work3",
      },
      otherModel,
    ]);
  });

  it("never moves up the order from a pinned connection", () => {
    const fallbacks = withSameProviderFallbacks([], { ...active, credentialId: "pinned" }, [
      connection("primary", 0),
      connection("pinned", 1),
      connection("last", 2),
    ]);
    expect(fallbacks.map((choice) => choice.credentialId)).toEqual(["last"]);
  });

  it("does not list one connection twice when the role already names it", () => {
    const listed: ModelRoleChoice = {
      provider: "anthropic",
      modelId: "claude-opus",
      thinkingLevel: null,
      credentialId: "work2",
    };
    const fallbacks = withSameProviderFallbacks([listed, otherModel], active, [
      connection("work", 0),
      connection("work2", 1),
    ]);
    expect(fallbacks.map((choice) => choice.credentialId ?? choice.provider)).toEqual([
      "work2",
      "openai",
    ]);
  });

  it("keeps the backups as they are with one connection", () => {
    expect(withSameProviderFallbacks([otherModel], active, [connection("work", 0)])).toEqual([
      otherModel,
    ]);
  });

  it("hands a subscription over to the next connection of any kind, in the member's order", () => {
    const fallbacks = withSameProviderFallbacks([otherModel], active, [
      connection("work", 0),
      connection("paid-key", 1, "anthropic", "api_key"),
      { ...connection("unreadable", 2), kind: undefined },
      connection("work2", 3),
    ]);
    // A connection whose secret cannot be read is skipped.
    expect(fallbacks.map((choice) => choice.credentialId ?? choice.provider)).toEqual([
      "paid-key",
      "work2",
      "openai",
    ]);
    // An API key hands over only to the connections below it.
    expect(
      withSameProviderFallbacks([], { ...active, credentialId: "key1" }, [
        connection("work", 0),
        connection("key1", 1, "anthropic", "api_key"),
        connection("key2", 2, "anthropic", "api_key"),
      ]).map((choice) => choice.credentialId),
    ).toEqual(["key2"]);
  });

  it("offers nothing when the run has no other connection", () => {
    expect(withSameProviderFallbacks([], active, [connection("work", 0)])).toEqual([]);
  });
});
