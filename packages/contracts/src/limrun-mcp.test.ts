import { describe, expect, it } from "vitest";
import { isLimrunMcpEndpoint, LIMRUN_MCP_ENDPOINT, LimrunConnectInput } from "./limrun-mcp.js";

describe("LimrunConnectInput", () => {
  it.each([
    "lim_abcdefghijklmnopqrstuvwxyz0123456789",
    "abcdefghijklmnopqrstuvwxyz0123456789",
    "  a1b2c3d4e5f6g7h8i9j0.k-l_m  ",
  ])("accepts %j", (apiKey) => {
    expect(LimrunConnectInput.parse({ apiKey }).apiKey).toBe(apiKey.trim());
  });

  it.each([
    "",
    "short",
    "Bearer abcdefghijklmnopqrstuvwxyz0123456789",
    "abcdefghijklmnopqrstuvwxyz\r\n0123456789",
    "abcdefghijklmnopqrstuvwxyz:0123456789",
    "a".repeat(257),
  ])("refuses %j", (apiKey) => {
    expect(LimrunConnectInput.safeParse({ apiKey }).success).toBe(false);
  });
});

describe("Limrun endpoint", () => {
  it("matches Limrun's hosted MCP server, and nothing that only looks like it", () => {
    expect(isLimrunMcpEndpoint(new URL(LIMRUN_MCP_ENDPOINT))).toBe(true);
    expect(isLimrunMcpEndpoint(new URL("https://mcp.limrun.com./mcp"))).toBe(true);
    expect(isLimrunMcpEndpoint(new URL("https://MCP.LIMRUN.COM/mcp"))).toBe(true);
    expect(isLimrunMcpEndpoint(new URL("https://limrun.com/mcp"))).toBe(false);
    expect(isLimrunMcpEndpoint(new URL("https://evil.test/mcp.limrun.com/mcp"))).toBe(false);
  });
});
