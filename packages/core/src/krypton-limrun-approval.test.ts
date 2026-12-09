// Krypton fork, November 2026: Limrun's MCP tools against the run's approval check.
import { describe, expect, it } from "vitest";
import {
  connectorToolRequiresApproval,
  toolAlwaysAsksPerson,
  toolRequiresExplicitApproval,
} from "./runs/action-approval.js";

const full = (name: string) => `mcp__limrun__${name}`;

describe("Limrun approvals", () => {
  it("starting and deleting instances follow the approval mode like any connector write", () => {
    for (const name of ["create-ios-simulator", "create-android-emulator", "delete-instance"]) {
      expect(toolAlwaysAsksPerson(full(name)), name).toBe(false);
      expect(toolRequiresExplicitApproval(full(name)), name).toBe(false);
      expect(connectorToolRequiresApproval(full(name)), name).toBe(true);
    }
  });

  it("reads run without a card; driving a device asks like any connector write", () => {
    for (const name of ["list-instances", "get-instance-status", "list-apps"]) {
      expect(toolAlwaysAsksPerson(full(name)), name).toBe(false);
      expect(connectorToolRequiresApproval(full(name)), name).toBe(false);
    }
    for (const name of ["ios-use", "android-use", "ios-open-url", "stream-device"]) {
      expect(toolAlwaysAsksPerson(full(name)), name).toBe(false);
      expect(connectorToolRequiresApproval(full(name)), name).toBe(true);
    }
  });

  it("a second account of an app (slug with the account suffix) keeps the app's always-ask tools", () => {
    const tool = "mcp__krypton-mailbux-management-0123456789ab__mailbux_admin_delete_mailbox";
    expect(toolAlwaysAsksPerson(tool)).toBe(true);
    expect(toolRequiresExplicitApproval(tool)).toBe(true);
  });
});
