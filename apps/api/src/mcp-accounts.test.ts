import { mcpAccountLabel } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import {
  accountNamePrefix,
  accountSlug,
  accountSource,
  firstAccountLabel,
} from "./mcp-accounts.js";

const row = {
  id: "s1",
  spaceId: "sp",
  userId: "me",
  slug: "stripe-0123456789ab",
  name: "stripe: stripe",
  description: "Installed from plugin stripe",
  transport: "streamable_http",
  endpoint: "https://mcp.stripe.com",
  headers: {},
  installId: "i1",
  allSpaces: true,
};

describe("connector accounts", () => {
  it("keeps the app's slug stem so its plan gate and meter still recognise it", () => {
    const slug = accountSlug(row.slug);
    expect(slug).toMatch(/^stripe-[0-9a-f]{12}$/);
    expect(slug).not.toBe(row.slug);
    expect(accountSlug("ledger")).toMatch(/^ledger-[0-9a-f]{12}$/);
  });

  it("names accounts under the app's prefix and calls an unnamed first account Account 1", () => {
    expect(accountNamePrefix("stripe: stripe")).toBe("stripe: ");
    expect(accountNamePrefix("Ledger")).toBe("Ledger: ");
    expect(firstAccountLabel({ name: "stripe: stripe" })).toBe("Account 1");
    expect(firstAccountLabel({ name: "Ledger" })).toBe("Account 1");
    expect(firstAccountLabel({ name: "notes: Work" })).toBe("Work");
  });

  it("reads the account name back from the description only when it is one", () => {
    expect(mcpAccountLabel("Account: Shop EU")).toBe("Shop EU");
    expect(mcpAccountLabel("Installed from plugin stripe")).toBeNull();
    expect(mcpAccountLabel("Account: ")).toBeNull();
    expect(mcpAccountLabel(undefined)).toBeNull();
  });

  it("only adds beside the caller's own remote connector", () => {
    expect(accountSource(row, { userId: "me" })).toBe(row);
    expect(() => accountSource(row, { userId: "someone-else" })).toThrow(/not found/i);
    expect(() => accountSource(null, { userId: "me" })).toThrow(/not found/i);
    expect(() =>
      accountSource({ ...row, transport: "stdio", endpoint: null }, { userId: "me" }),
    ).toThrow(/remote/i);
  });
});
