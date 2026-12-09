import { DATA_TRANSFER_LIMITS } from "@krypton/contracts";
import { concat } from "./zip.js";

export type NdjsonLine =
  | { line: number; value: unknown }
  | { line: number; error: "too_long" | "not_json" };

const NEWLINE = 0x0a;

/**
 * One JSON value per line, streamed: a corrupt or oversized line is reported for that line only
 * and the rest of the file still reads. Blank lines are skipped.
 */
export async function* readNdjson(
  chunks: AsyncIterable<Uint8Array>,
  maxLineBytes: number = DATA_TRANSFER_LIMITS.lineBytes,
): AsyncGenerator<NdjsonLine> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let parts: Uint8Array[] = [];
  let length = 0;
  let overflow = false;
  let line = 0;
  const finish = (): NdjsonLine | null => {
    line += 1;
    if (overflow) {
      overflow = false;
      parts = [];
      length = 0;
      return { line, error: "too_long" };
    }
    const bytes = concat(parts);
    parts = [];
    length = 0;
    let text: string;
    try {
      text = decoder.decode(bytes).trim();
    } catch {
      return { line, error: "not_json" };
    }
    if (!text) return null;
    try {
      return { line, value: JSON.parse(text) };
    } catch {
      return { line, error: "not_json" };
    }
  };
  for await (const chunk of chunks) {
    let start = 0;
    for (let index = chunk.indexOf(NEWLINE); index >= 0; index = chunk.indexOf(NEWLINE, start)) {
      if (!overflow) {
        parts.push(chunk.subarray(start, index));
        length += index - start;
        if (length > maxLineBytes) overflow = true;
      }
      start = index + 1;
      const result = finish();
      if (result) yield result;
    }
    if (start < chunk.length && !overflow) {
      parts.push(chunk.slice(start));
      length += chunk.length - start;
      if (length > maxLineBytes) {
        overflow = true;
        parts = [];
      }
    }
  }
  if (length > 0 || overflow) {
    const result = finish();
    if (result) yield result;
  }
}

const encoder = new TextEncoder();

/** One archive line: JSON with no raw newlines (JSON.stringify escapes them). */
export function ndjsonLine(value: unknown): Uint8Array {
  return encoder.encode(`${JSON.stringify(value)}\n`);
}
