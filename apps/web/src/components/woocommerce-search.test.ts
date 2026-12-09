// Added for the Krypton fork, November 2026: when Integrations lists the WooCommerce row.
import { describe, expect, it } from "vitest";
import { wooCommerceListed } from "./woocommerce-search";

describe("wooCommerceListed", () => {
  it("lists the row when browsing", () => {
    expect(wooCommerceListed("", null)).toBe(true);
    expect(wooCommerceListed("  ", "sales")).toBe(true);
  });

  it("lists it for store searches only", () => {
    expect(wooCommerceListed("woo", null)).toBe(true);
    expect(wooCommerceListed("shopify store", null)).toBe(true);
    expect(wooCommerceListed("slack", null)).toBe(false);
  });

  it("hides it under other category chips", () => {
    expect(wooCommerceListed("", "marketing")).toBe(false);
  });
});
