// Krypton fork test, October 2026: upstream's own-key fee is off unless the deployment opts in.
import { describe, expect, it } from "vitest";
import { kryptonByokFeeCents } from "./krypton-byok.js";

describe("kryptonByokFeeCents", () => {
  it("keeps the fee off by default", () => {
    expect(kryptonByokFeeCents(1000, {})).toBeNull();
    expect(kryptonByokFeeCents(1000, { KRYPTON_BYOK_FEE_ENABLED: "false" })).toBeNull();
    expect(kryptonByokFeeCents(1000, { KRYPTON_BYOK_FEE_ENABLED: "1" })).toBeNull();
  });

  it("restores upstream's price only when explicitly enabled", () => {
    expect(kryptonByokFeeCents(1000, { KRYPTON_BYOK_FEE_ENABLED: "true" })).toBe(1000);
    expect(kryptonByokFeeCents(null, { KRYPTON_BYOK_FEE_ENABLED: "true" })).toBeNull();
  });
});
