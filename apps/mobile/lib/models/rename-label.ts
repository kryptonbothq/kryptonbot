// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { MAX_MODEL_CONNECTION_LABEL } from "@krypton/contracts";
import { sliceWellFormed } from "@krypton/core";

export function renameLabel(value: string | undefined) {
  return value ? sliceWellFormed(value.trim(), MAX_MODEL_CONNECTION_LABEL) : undefined;
}
