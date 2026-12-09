// Krypton fork module, October 2026: upstream's own-key fee countdown and Upgrade stay hidden unless the fee is on.
import type { BillingStatus } from "@krypton/contracts";

/**
 * End of upstream's own-key free period, or null when nothing should be shown. AI on your own
 * key is unlimited in Krypton, so without an own-key price there is no countdown and no Upgrade.
 */
export function kryptonByokFreeUntil(
  billing: Pick<BillingStatus, "funding" | "byokPriceCents" | "byokFreeUntil"> | null | undefined,
  now = new Date(),
): string | null {
  if (billing?.funding !== "byok" || !billing.byokPriceCents || !billing.byokFreeUntil) return null;
  return new Date(billing.byokFreeUntil) > now ? billing.byokFreeUntil : null;
}
