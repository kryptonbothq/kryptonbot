import { DATA_TRANSFER_LIMITS } from "@krypton/contracts";
import { Inflate, Zip, ZipDeflate } from "fflate";
import { archivePathKey, normalizeArchivePath } from "./paths.js";

/**
 * Streaming zip for the portable archive. The writer never holds the archive in memory: each
 * pushed chunk is deflated and handed to `sink` before the next is read. The reader works on a
 * random-access source (a file on the server, a buffer in tests) through the central directory,
 * so it can read `manifest.json` first and inflate one entry at a time with bomb guards.
 */

export interface ZipInputEntry {
  name: string;
  data: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
  /** Files already compressed (images, archives) are stored rather than deflated again. */
  level?: 0 | 6;
}

export async function writeZip(
  entries: AsyncIterable<ZipInputEntry> | Iterable<ZipInputEntry>,
  sink: (chunk: Uint8Array) => Promise<void>,
): Promise<void> {
  const pending: Uint8Array[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else if (chunk.length) pending.push(chunk);
  });
  const flush = async () => {
    if (failure) throw failure;
    while (pending.length) await sink(pending.shift()!);
  };
  for await (const entry of entries) {
    const file = new ZipDeflate(entry.name, { level: entry.level ?? 6 });
    zip.add(file);
    for await (const chunk of entry.data) {
      file.push(chunk);
      await flush();
    }
    file.push(new Uint8Array(0), true);
    await flush();
  }
  zip.end();
  await flush();
}

/** Random access over the archive bytes. */
export interface RandomAccessSource {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface ZipLimits {
  entries: number;
  inflatedBytes: number;
  entryBytes: number;
  ratio: number;
}

export const DATA_TRANSFER_ZIP_LIMITS: ZipLimits = {
  entries: DATA_TRANSFER_LIMITS.entries,
  inflatedBytes: DATA_TRANSFER_LIMITS.inflatedBytes,
  entryBytes: DATA_TRANSFER_LIMITS.fileBytes,
  ratio: DATA_TRANSFER_LIMITS.ratio,
};

export type ZipErrorReason = "invalid_archive" | "too_large" | "unsafe_entry";

export class ZipReadError extends Error {
  constructor(
    readonly reason: ZipErrorReason,
    message: string,
  ) {
    super(message);
    this.name = "ZipReadError";
  }
}

export interface ZipEntry {
  path: string;
  method: 0 | 8;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const READ_CHUNK = 1024 * 1024;
const RATIO_FLOOR = 16 * 1024 * 1024;

const invalid = (message: string) => new ZipReadError("invalid_archive", message);

export interface ZipReader {
  entries: ZipEntry[];
  /** Warnings for entries that were skipped (directories). Unsafe entries refuse the archive. */
  get(path: string): ZipEntry | undefined;
  open(entry: ZipEntry): AsyncIterable<Uint8Array>;
  readAll(entry: ZipEntry, maxBytes: number): Promise<Uint8Array>;
}

/**
 * Lists the archive and refuses it outright when any entry is unsafe: traversal, links,
 * encryption, duplicates after case folding, ZIP64 or limits exceeded.
 */
export async function openZip(
  source: RandomAccessSource,
  limits: ZipLimits = DATA_TRANSFER_ZIP_LIMITS,
): Promise<ZipReader> {
  if (source.size < 22) throw invalid("Not a zip file");
  const head = await source.read(0, 4);
  if (head[0] !== 0x50 || head[1] !== 0x4b) throw invalid("Not a zip file");
  const tailLength = Math.min(source.size, 22 + 0xffff);
  const tail = await source.read(source.size - tailLength, tailLength);
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let end = -1;
  for (let at = tail.length - 22; at >= 0; at -= 1) {
    if (tailView.getUint32(at, true) === EOCD) {
      end = at;
      break;
    }
  }
  if (end < 0) throw invalid("Zip directory missing");
  const count = tailView.getUint16(end + 10, true);
  const dirSize = tailView.getUint32(end + 12, true);
  const dirOffset = tailView.getUint32(end + 16, true);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff)
    throw invalid("ZIP64 archives are not supported");
  if (count > limits.entries) throw new ZipReadError("too_large", "Too many files in the archive");
  if (dirOffset + dirSize > source.size) throw invalid("Zip directory out of range");
  const dir = await source.read(dirOffset, dirSize);
  const view = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries: ZipEntry[] = [];
  const byPath = new Map<string, ZipEntry>();
  const seen = new Set<string>();
  let declared = 0;
  let at = 0;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > dir.length || view.getUint32(at, true) !== CENTRAL)
      throw invalid("Zip directory is damaged");
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const compressedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const external = view.getUint32(at + 38, true);
    const localOffset = view.getUint32(at + 42, true);
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > dir.length || localOffset + 30 > dirOffset) throw invalid("Zip entry out of range");
    let name: string;
    try {
      name = decoder.decode(dir.subarray(at + 46, at + 46 + nameLength));
    } catch {
      throw new ZipReadError("unsafe_entry", "A file name in the archive is not valid text");
    }
    at = next;
    if (name.endsWith("/")) continue;
    const type = (external >>> 16) & 0o170000;
    if (flags & 1) throw new ZipReadError("unsafe_entry", "Encrypted entries are not supported");
    if (type !== 0 && type !== 0o100000)
      throw new ZipReadError("unsafe_entry", "Links and special files are not allowed");
    if (method !== 0 && method !== 8) throw invalid("Unsupported compression");
    if (size === 0xffffffff || compressedSize === 0xffffffff)
      throw invalid("ZIP64 entries are not supported");
    const path = normalizeArchivePath(name);
    if (!path) throw new ZipReadError("unsafe_entry", "An archive path is not allowed");
    const key = archivePathKey(path);
    if (seen.has(key)) throw new ZipReadError("unsafe_entry", "The archive repeats a file");
    seen.add(key);
    if (size > limits.entryBytes) throw new ZipReadError("too_large", "A file is too large");
    // Small entries compress well legitimately; the streaming caps still bound them.
    if (size > RATIO_FLOOR && size / Math.max(1, compressedSize) > limits.ratio)
      throw new ZipReadError("too_large", "A file is compressed suspiciously well");
    declared += size;
    if (declared > limits.inflatedBytes)
      throw new ZipReadError("too_large", "The archive is too large unpacked");
    const entry: ZipEntry = { path, method: method as 0 | 8, compressedSize, size, localOffset };
    entries.push(entry);
    byPath.set(path, entry);
  }
  let inflatedTotal = 0;
  const open = (entry: ZipEntry): AsyncIterable<Uint8Array> => ({
    async *[Symbol.asyncIterator]() {
      const header = await source.read(entry.localOffset, 30);
      const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
      if (headerView.getUint32(0, true) !== LOCAL) throw invalid("Zip entry is damaged");
      const start =
        entry.localOffset + 30 + headerView.getUint16(26, true) + headerView.getUint16(28, true);
      if (start + entry.compressedSize > dirOffset) throw invalid("Zip entry out of range");
      const out: Uint8Array[] = [];
      let produced = 0;
      // The declared size can lie; the counter stops a bomb while it inflates.
      const take = (chunk: Uint8Array) => {
        produced += chunk.length;
        inflatedTotal += chunk.length;
        if (produced > entry.size || produced > limits.entryBytes)
          throw new ZipReadError("too_large", "A file inflates past its declared size");
        if (inflatedTotal > limits.inflatedBytes)
          throw new ZipReadError("too_large", "The archive is too large unpacked");
        out.push(chunk);
      };
      const inflate = entry.method === 8 ? new Inflate((chunk) => take(chunk)) : null;
      for (let read = 0; read < entry.compressedSize; ) {
        const length = Math.min(READ_CHUNK, entry.compressedSize - read);
        const chunk = await source.read(start + read, length);
        read += length;
        const last = read >= entry.compressedSize;
        try {
          if (inflate) inflate.push(chunk, last);
          else take(chunk);
        } catch (error) {
          if (error instanceof ZipReadError) throw error;
          throw invalid("Zip entry is damaged");
        }
        while (out.length) yield out.shift()!;
      }
      if (entry.compressedSize === 0 && inflate) {
        try {
          inflate.push(new Uint8Array(0), true);
        } catch {
          throw invalid("Zip entry is damaged");
        }
        while (out.length) yield out.shift()!;
      }
      if (produced !== entry.size) throw invalid("Zip entry size does not match");
    },
  });
  return {
    entries,
    get: (path) => byPath.get(path),
    open,
    async readAll(entry, maxBytes) {
      if (entry.size > maxBytes) throw new ZipReadError("too_large", "A file is too large");
      const parts: Uint8Array[] = [];
      for await (const chunk of open(entry)) parts.push(chunk);
      return concat(parts);
    },
  };
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** A buffer as a random-access source, for tests and small archives. */
export function bufferSource(bytes: Uint8Array): RandomAccessSource {
  return {
    size: bytes.length,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
  };
}
