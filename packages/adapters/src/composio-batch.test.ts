import { describe, expect, it } from "vitest";
import { abilityToolBatch, composioToolBatch } from "./providers/integration/composio/composio-batch.js";

describe("abilityToolBatch", () => {
  it.each([
    "mcp-adapter-execute-ability",
    "mcp-adapter/execute-ability",
    "execute-ability",
    "mcp_adapter_execute_ability",
  ])("finds the execute-ability tool %s", (name) => {
    expect(abilityToolBatch(name)).toEqual({
      items: "",
      action: "ability_name",
      arguments: "parameters",
    });
  });

  it.each([
    "mcp-adapter-discover-abilities",
    "mcp-adapter-get-ability-info",
    "execute-abilities",
    "run",
  ])("leaves %s alone", (name) => {
    expect(abilityToolBatch(name)).toBeUndefined();
    expect(composioToolBatch(name)).toBeUndefined();
  });
});
