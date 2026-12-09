import type { Actor } from "@krypton/contracts";

/**
 * Plan room for an import. The free edition is unlimited; Krypton Cloud supplies a
 * plan-based implementation. Create paths still enforce limits at write time.
 */
export interface DataTransferCapacity {
  /** Remaining room, or null for no limit. */
  room(actor: Actor): Promise<{ bots: number | null; workspaces: number | null }>;
  /** Billing needs attention: imports wait, exports stay allowed. */
  restricted(actor: Actor): Promise<boolean>;
}

export const unlimitedCapacity: DataTransferCapacity = {
  room: async () => ({ bots: null, workspaces: null }),
  restricted: async () => false,
};
