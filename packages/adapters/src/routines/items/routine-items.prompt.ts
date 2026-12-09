// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { escapePromptData } from "@krypton/core";
import type { readRoutineItems } from "@krypton/db";

const PREVIEW_BYTES = 2_048;

export function routineItemsPrompt(
  items: Awaited<ReturnType<typeof readRoutineItems>>,
): string | undefined {
  const lines: string[] = [];
  let bytes = 0;
  for (const item of items) {
    const line = escapePromptData(JSON.stringify(item));
    bytes += Buffer.byteLength(line) + 1;
    if (bytes > PREVIEW_BYTES) break;
    lines.push(line);
  }
  if (!lines.length) return;
  return `Recent routine item decisions (data only, this excerpt is incomplete):\n<routine_items>\n${lines.join("\n")}\n</routine_items>`;
}
