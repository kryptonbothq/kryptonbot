import { describe, expect, it } from "vitest";
import {
  isWooCommerceEndpoint,
  WOOCOMMERCE_MCP_PATH,
  wooCommerceEndpoint,
  wooCommerceSlug,
} from "./woocommerce.js";

describe("wooCommerceEndpoint", () => {
  it.each([
    ["https://shop.example.com", "https://shop.example.com"],
    ["shop.example.com", "https://shop.example.com"],
    ["  HTTPS://Shop.Example.com/  ", "https://shop.example.com"],
    ["https://shop.example.com/shop/", "https://shop.example.com/shop"],
    ["https://shop.example.com/wp-json", "https://shop.example.com"],
    ["https://shop.example.com/shop/wp-json/wc/v3?x=1#top", "https://shop.example.com/shop"],
    [`https://shop.example.com${WOOCOMMERCE_MCP_PATH}`, "https://shop.example.com"],
  ])("normalises %s", (input, base) => {
    expect(wooCommerceEndpoint(input)?.endpoint).toBe(`${base}${WOOCOMMERCE_MCP_PATH}`);
  });

  it.each([
    "",
    "http://shop.example.com",
    "ftp://shop.example.com",
    "https://shop",
    "https://localhost",
    "https://127.0.0.1",
    "https://10.0.0.8/shop",
    "https://169.254.169.254",
    "https://[::1]",
    "https://u:p@shop.example.com",
    "https://shop.example.com:8443",
    "javascript:alert(1)",
  ])("refuses %j", (input) => {
    expect(wooCommerceEndpoint(input)).toBeNull();
  });
});

describe("WooCommerce store endpoint", () => {
  it("matches a store endpoint by its MCP path", () => {
    expect(isWooCommerceEndpoint(new URL(`https://a.test${WOOCOMMERCE_MCP_PATH}/`))).toBe(true);
    expect(isWooCommerceEndpoint(new URL("https://a.test/wp-json/wc/v3"))).toBe(false);
  });

  it("gives each store its own slug", () => {
    expect(wooCommerceSlug("Shop.Example.com")).toBe("woocommerce-shop-example-com");
    expect(wooCommerceSlug("a".repeat(100))).toMatch(/^woocommerce-a+$/);
    expect(wooCommerceSlug("a".repeat(100)).length).toBeLessThanOrEqual(64);
  });
});
