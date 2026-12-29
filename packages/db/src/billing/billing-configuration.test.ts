import { describe, expect, it, vi } from "vitest";
import { billingConfiguration, customerPriceUsd } from "./billing-configuration.js";

describe("billing configuration", () => {
  const valid = billingConfiguration()!;
  const load = (value: unknown) =>
    billingConfiguration({ BILLING_CONFIGURATION: JSON.stringify(value) });

  // Krypton fork: paid services keep their margin where no configuration sets one.
  it("charges paid services 1.2 times the provider price without a configuration", () => {
    vi.stubEnv("BILLING_CONFIGURATION", undefined);
    expect(customerPriceUsd("paid_service", 10)).toBe(12);
    expect(customerPriceUsd("model", 10)).toBe(10);
  });

  it("sells no plans when unset", () => {
    expect(billingConfiguration({})).toBeUndefined();
  });

  it.each([
    ["empty", ""],
    ["not JSON", "{"],
    ["an empty object", "{}"],
  ])("refuses to start when %s", (_name, raw) => {
    expect(() => billingConfiguration({ BILLING_CONFIGURATION: raw })).toThrow(
      "Invalid BILLING_CONFIGURATION configuration",
    );
  });

  it("refuses a kind without a price and units a kind is not priced in", () => {
    const { video: _video, ...kinds } = valid.kinds;
    expect(() => load({ ...valid, kinds })).toThrow();
    expect(() =>
      load({ ...valid, kinds: { ...valid.kinds, image: { unitPricesUsd: { minute: 1 } } } }),
    ).toThrow();
    expect(
      load({ ...valid, kinds: { ...valid.kinds, meeting: { unitPricesUsd: { minute: 0.02 } } } })
        ?.kinds.meeting,
    ).toEqual({ unitPricesUsd: { minute: 0.02 } });
  });
});
