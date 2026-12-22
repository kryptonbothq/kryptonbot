// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { MessageBlock } from "@krypton/contracts";

/** Undo empties the checklist as well as marking it, so older clients hide it too. */
export function isRetiredImportSetup(block: MessageBlock): boolean {
  return block.kind === "import_setup" && (block.undone === true || block.items.length === 0);
}

export function isToolActivityBlock(block: MessageBlock): boolean {
  return (
    block.kind === "steps" ||
    block.kind === "thinking" ||
    (block.kind === "progress" && block.activity === true)
  );
}
