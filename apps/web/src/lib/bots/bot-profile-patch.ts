// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { BOT_DESCRIPTION_MAX_LENGTH } from "@krypton/contracts";
import { sliceWellFormed } from "@krypton/core";

/** Instructions are edited separately; profile edits must preserve them. */
export function botProfilePatch(stored: string, next: string): { description?: string } {
  if (next === stored.trim()) return {};
  return { description: sliceWellFormed(next, BOT_DESCRIPTION_MAX_LENGTH) };
}
