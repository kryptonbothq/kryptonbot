// Krypton fork, October 2026: files larger than one request are written and read in chunks, so a
// home restore or a host-to-host move never puts a whole large file in one request or in memory.
// A chunked write lands in a hidden ".krypton-part-<upload id>" file next to the target (one per
// upload, so two writers never share one) and replaces the target only after the final chunk's
// size and sha256 match what the API sent. Exports skip part files; a failed upload removes its own.
import { z } from "zod";

/** Raw bytes one chunk request may carry (the API sends at most this much per request). */
export const FILE_CHUNK_MAX_BYTES = 8 * 1024 * 1024;
/** Advertised on /health so an API can tell this supervisor takes chunked file writes. */
export const FILE_CHUNKS_FEATURE = "file-chunks";
export const FILE_CHUNK_PART_PREFIX = ".krypton-part-";

export const FILE_CHUNK_OFFSET_MISMATCH = 43;
export const FILE_CHUNK_VERIFY_FAILED = 44;

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const byteCount = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** The API's random id for one upload; it names the part file, so it stays a plain token. */
const uploadId = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);

export const fileChunkQuerySchema = z
  .object({
    path: z.string().min(1),
    upload: uploadId,
    offset: byteCount,
    /** "1" removes this upload's part file (the API gave up on it); nothing else happens. */
    abort: z.enum(["0", "1"]).default("0"),
    final: z.enum(["0", "1"]).default("0"),
    executable: z.enum(["0", "1"]).default("0"),
    sha256: sha256Hex.optional(),
    size: byteCount.optional(),
  })
  .refine((query) => query.final === "0" || (query.sha256 && query.size !== undefined), {
    message: "the final chunk needs sha256 and size",
  });

export type FileChunkQuery = z.infer<typeof fileChunkQuerySchema>;

/**
 * Appends stdin to this upload's part file at `offset` (0 starts it over). The final chunk checks
 * the whole part file's size and sha256, then chmods it and renames it over the target. A wrong
 * offset, a mismatch or a failed rename removes the part file. Never follows a symlink at the part
 * path.
 */
export const FILE_CHUNK_SCRIPT = [
  "import hashlib, json, os, sys",
  "target, offset, final, expected, size, mode, upload, abort = sys.argv[1], int(sys.argv[2]), sys.argv[3] == '1', sys.argv[4], int(sys.argv[5]), int(sys.argv[6], 8), sys.argv[7], sys.argv[8] == '1'",
  `part = os.path.join(os.path.dirname(target), '${FILE_CHUNK_PART_PREFIX}' + upload)`,
  "def drop():",
  "  try: os.unlink(part)",
  "  except FileNotFoundError: pass",
  "if abort:",
  "  drop()",
  "  print(json.dumps({'size': 0}))",
  "  sys.exit(0)",
  "os.makedirs(os.path.dirname(target), exist_ok=True)",
  "flags = os.O_WRONLY | os.O_CREAT | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_BINARY', 0)",
  "if offset == 0: flags |= os.O_TRUNC",
  "fd = os.open(part, flags, 0o600)",
  "try:",
  "  have = os.fstat(fd).st_size",
  "  if have != offset:",
  "    os.close(fd)",
  "    fd = -1",
  "    drop()",
  "    sys.stderr.write('chunk offset %d does not match the %d bytes written so far' % (offset, have))",
  `    sys.exit(${FILE_CHUNK_OFFSET_MISMATCH})`,
  "  os.lseek(fd, offset, 0)",
  "  view = memoryview(sys.stdin.buffer.read())",
  "  written = len(view)",
  "  while view:",
  "    view = view[os.write(fd, view):]",
  "  if final: os.fsync(fd)",
  "finally:",
  "  if fd >= 0: os.close(fd)",
  "total = offset + written",
  "if not final:",
  "  print(json.dumps({'size': total}))",
  "  sys.exit(0)",
  "digest = hashlib.sha256()",
  "with open(part, 'rb') as source:",
  "  for block in iter(lambda: source.read(1 << 20), b''): digest.update(block)",
  "actual = digest.hexdigest()",
  "if total != size or os.path.getsize(part) != size or actual != expected:",
  "  os.unlink(part)",
  "  sys.stderr.write('chunked write does not match: %d bytes %s, expected %d bytes %s' % (total, actual, size, expected))",
  `  sys.exit(${FILE_CHUNK_VERIFY_FAILED})`,
  "try:",
  "  os.chmod(part, mode)",
  "  os.replace(part, target)",
  "except BaseException:",
  "  drop()",
  "  raise",
  "print(json.dumps({'size': total, 'sha256': actual}))",
].join("\n");

export function fileChunkArgv(target: string, query: FileChunkQuery): string[] {
  return [
    "python3",
    "-c",
    FILE_CHUNK_SCRIPT,
    target,
    String(query.offset),
    query.final,
    query.sha256 ?? "",
    String(query.size ?? -1),
    query.executable === "1" ? "700" : "600",
    query.upload,
    query.abort,
  ];
}

/** Reads `length` bytes at `offset` (fewer at the end of the file), base64 on stdout. */
export const FILE_RANGE_READ_SCRIPT = [
  "import base64, sys",
  "target, offset, length = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])",
  "with open(target, 'rb') as source:",
  "  source.seek(offset)",
  "  sys.stdout.write(base64.b64encode(source.read(length)).decode())",
].join("\n");

export const fileRangeQuerySchema = z.object({
  offset: byteCount,
  length: z.coerce.number().int().min(0).max(FILE_CHUNK_MAX_BYTES),
});
