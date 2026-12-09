// Krypton fork, October 2026: large computer files move in fixed-size chunks (home restores and
// host-to-host moves), so neither the API nor the supervisor holds a whole large file. The
// supervisor's side is infra/sandboxes/supervisor/src/file-chunks.ts.

/** Raw bytes per chunk request; the supervisor accepts at most this much in one. */
export const SANDBOX_FILE_CHUNK_BYTES = 8 * 1024 * 1024;
/** The /health feature a supervisor advertises when it takes chunked writes and range reads. */
export const SANDBOX_FILE_CHUNKS_FEATURE = "file-chunks";

/**
 * Thrown when a file is too large for one request and the supervisor is older than chunked
 * writes. Nothing was replaced on the computer; callers keep their source copy.
 */
export class SandboxChunkedWritesUnsupportedError extends Error {
  readonly code = "supervisor_chunked_writes_unsupported";
  constructor(path: string) {
    super(
      `sandbox supervisor is too old to take ${path} in chunks: update the supervisor and retry`,
    );
    this.name = "SandboxChunkedWritesUnsupportedError";
  }
}

/** Name prefix of an unfinished chunked write's part file (the supervisor's FILE_CHUNK_PART_PREFIX). */
export const SANDBOX_FILE_CHUNK_PART_PREFIX = ".krypton-part-";

/** True for an unfinished chunked write's part file, which no export or archive keeps. */
export function isFileChunkPart(relative: string) {
  return (relative.split("/").at(-1) ?? "").startsWith(SANDBOX_FILE_CHUNK_PART_PREFIX);
}

/** Regroups a byte stream into pieces of exactly `size` bytes (the last may be shorter). */
export async function* rechunk(
  source: AsyncIterable<Uint8Array>,
  size = SANDBOX_FILE_CHUNK_BYTES,
): AsyncIterable<Buffer> {
  let parts: Buffer[] = [];
  let length = 0;
  for await (const chunk of source) {
    let rest = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    while (length + rest.length >= size) {
      const take = size - length;
      parts.push(rest.subarray(0, take));
      yield Buffer.concat(parts, size);
      rest = rest.subarray(take);
      parts = [];
      length = 0;
    }
    if (rest.length) {
      // Copied: a source may reuse its buffer for the next chunk.
      parts.push(Buffer.from(rest));
      length += rest.length;
    }
  }
  if (length) yield Buffer.concat(parts, length);
}

/** Slices an in-memory file into chunk-sized views (no copies). */
export function* slices(content: Uint8Array, size = SANDBOX_FILE_CHUNK_BYTES): Iterable<Buffer> {
  const all = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  for (let offset = 0; offset < all.length; offset += size)
    yield all.subarray(offset, offset + size);
}
