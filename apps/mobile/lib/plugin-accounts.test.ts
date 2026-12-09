// Krypton fork, November 2026: more than one account of an installed app.
import type { McpServer } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import { accountName, addAccountReady, canAddAccount, nextAccountLabel } from "./plugin-accounts";

const server = (extra: Partial<McpServer> = {}) =>
  ({
    id: "s1",
    name: "Stripe: Main",
    transport: "streamable_http",
    endpoint: "https://mcp.stripe.com",
    ...extra,
  }) as McpServer;

describe("connector accounts", () => {
  it("names an account by its label, else the part after the app's name", () => {
    expect(accountName(server({ accountLabel: "Shop EU" }), "Stripe")).toBe("Shop EU");
    expect(accountName(server(), "Stripe")).toBe("Main");
    expect(accountName(server({ name: "Other" }), "Stripe")).toBe("Other");
  });

  it("adds only beside a remote, unmanaged connector", () => {
    expect(canAddAccount(server())).toBe(true);
    expect(canAddAccount(server({ transport: "sse" }))).toBe(true);
    expect(canAddAccount(server({ managed: true }))).toBe(false);
    expect(canAddAccount(server({ transport: "stdio", endpoint: null }))).toBe(false);
    expect(canAddAccount(undefined)).toBe(false);
  });

  it("starts the form with the next free Account N", () => {
    expect(nextAccountLabel(["Main"])).toBe("Account 2");
    expect(nextAccountLabel(["Main", "Account 3"])).toBe("Account 4");
    expect(nextAccountLabel(["Account 2", "Main"])).toBe("Account 3");
  });

  it("is ready with a name and, for a connector that takes keys, every key", () => {
    expect(addAccountReady("Shop", [], {})).toBe(true);
    expect(addAccountReady("  ", [], {})).toBe(false);
    expect(addAccountReady("Shop", ["Authorization"], {})).toBe(false);
    expect(addAccountReady("Shop", ["Authorization"], { Authorization: "k" })).toBe(true);
  });
});
