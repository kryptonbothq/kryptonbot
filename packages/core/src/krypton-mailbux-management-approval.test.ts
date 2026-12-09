// Krypton fork, November 2026: the Mailbux Management API tools against the run's approval check.
import { describe, expect, it } from "vitest";
import { connectorToolRequiresApproval, toolAlwaysAsksPerson } from "./runs/action-approval.js";

type GatewayTool = {
  name: string;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean };
};
const load = async () =>
  (await import(new URL("../../../infra/mailbux/management.mjs", import.meta.url).href)) as {
    MANAGEMENT_TOOLS: GatewayTool[];
    DELETE_TOOL_NAMES: string[];
    ALWAYS_ASK_TOOL_NAMES: string[];
  };
const full = (name: string) => `mcp__krypton-mailbux-management__${name}`;

describe("Mailbux Management API approvals", () => {
  it("every delete tool always asks a person, in every approval mode", async () => {
    const { DELETE_TOOL_NAMES } = await load();
    expect(DELETE_TOOL_NAMES).toHaveLength(6);
    for (const name of DELETE_TOOL_NAMES) expect(toolAlwaysAsksPerson(full(name))).toBe(true);
  });

  it("exactly the gateway's always-ask tools ask a person: deletes, mail redirects, attach", async () => {
    const { MANAGEMENT_TOOLS, ALWAYS_ASK_TOOL_NAMES } = await load();
    const asks = MANAGEMENT_TOOLS.filter((tool) => toolAlwaysAsksPerson(full(tool.name))).map(
      (t) => t.name,
    );
    expect(asks.sort()).toEqual([...ALWAYS_ASK_TOOL_NAMES].sort());
    for (const name of [
      "attach_mailbox",
      "create_forwarder",
      "replace_forwarder",
      "update_domain",
      "update_mailbox",
      "create_mailing_list",
      "update_mailing_list",
    ])
      expect(toolAlwaysAsksPerson(full(`mailbux_admin_${name}`)), name).toBe(true);
  });

  it("every write asks like a connector write; every read runs without asking", async () => {
    const { MANAGEMENT_TOOLS } = await load();
    for (const tool of MANAGEMENT_TOOLS) {
      const readOnly = tool.annotations.readOnlyHint;
      expect(connectorToolRequiresApproval(full(tool.name), readOnly), tool.name).toBe(!readOnly);
    }
  });
});
