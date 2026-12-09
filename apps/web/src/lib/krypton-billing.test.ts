// Krypton fork test, October 2026: no own-key countdown or Upgrade without the own-key fee.
import type { BillingStatus } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import { kryptonByokFreeUntil } from "./krypton-billing";

const now = new Date("2026-10-26T12:00:00.000Z");
const later = "2026-11-25T12:00:00.000Z";
type Billing = Pick<BillingStatus, "funding" | "byokPriceCents" | "byokFreeUntil">;
const status = (patch: Partial<Billing>): Billing => ({
  funding: "byok",
  byokPriceCents: null,
  byokFreeUntil: later,
  ...patch,
});

describe("kryptonByokFreeUntil", () => {
  it("hides the countdown when billing is off", () => {
    expect(kryptonByokFreeUntil(null, now)).toBeNull();
    expect(kryptonByokFreeUntil(undefined, now)).toBeNull();
  });

  it("hides the countdown and Upgrade when the own-key fee is off", () => {
    expect(kryptonByokFreeUntil(status({ byokPriceCents: null }), now)).toBeNull();
  });

  it("keeps upstream's countdown when a deployment turns the fee on", () => {
    expect(kryptonByokFreeUntil(status({ byokPriceCents: 1000 }), now)).toBe(later);
    expect(
      kryptonByokFreeUntil(status({ byokPriceCents: 1000, byokFreeUntil: "2026-10-01" }), now),
    ).toBeNull();
    expect(
      kryptonByokFreeUntil(status({ byokPriceCents: 1000, funding: "credits" }), now),
    ).toBeNull();
  });
});
