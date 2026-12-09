// Krypton, 2026-11-12: the account's "Protect the computer's browser and screen" switch (owner
// ruling 2026-11-12, off by default). GET/PUT /api/v1/krypton/computer-protection.
import { z } from "zod";

export const KryptonComputerProtectionChangeSchema = z.object({ enabled: z.boolean() }).strict();

export interface KryptonComputerProtectionView {
  enabled: boolean;
  /** The account owner or an admin switches it; other members see it read-only. */
  canManage: boolean;
}
