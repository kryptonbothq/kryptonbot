import { validateToolArguments } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { builtinAgentTools } from "./tools/builtin.tool-definition.js";

const tool = builtinAgentTools.find((entry) => entry.name === "schedule_update")!;
const piTool = {
  name: tool.name,
  description: tool.description,
  parameters: tool.inputSchema,
} as never;
const validate = (args: Record<string, unknown>) =>
  validateToolArguments(piTool, {
    type: "toolCall",
    id: "t1",
    name: tool.name,
    arguments: args,
  } as never);

describe("schedule_update arguments", () => {
  it("accepts a prompt-only edit", () => {
    expect(() => validate({ routineId: "r1", prompt: "Check the queue." })).not.toThrow();
  });

  it("accepts unused timing fields a model sends as null or empty", () => {
    expect(() =>
      validate({
        routineId: "r1",
        prompt: "Check.",
        cron: null,
        every: null,
        unit: "",
        runAt: "",
        startAt: null,
        watch: null,
      }),
    ).not.toThrow();
  });

  it("still rejects a real value of the wrong kind", () => {
    expect(() => validate({ routineId: "r1", unit: "weeks", every: 2 })).toThrow(/unit/);
  });
});
