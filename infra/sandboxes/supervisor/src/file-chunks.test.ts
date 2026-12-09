// Krypton fork, October 2026: the chunked write script, run against a real folder.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FILE_CHUNK_OFFSET_MISMATCH,
  FILE_CHUNK_PART_PREFIX,
  FILE_CHUNK_VERIFY_FAILED,
  FILE_RANGE_READ_SCRIPT,
  fileChunkArgv,
  fileChunkQuerySchema,
} from "./file-chunks.js";

const python = process.platform === "win32" ? "python" : "python3";
const hasPython = spawnSync(python, ["--version"]).status === 0;
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const UPLOAD = "upload-1234";

function writeChunk(target: string, query: Record<string, string>, body: Buffer) {
  const argv = fileChunkArgv(
    target,
    fileChunkQuerySchema.parse({ path: "x", upload: UPLOAD, ...query }),
  );
  const result = spawnSync(python, argv.slice(1), { input: body });
  return {
    code: result.status,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

describe.skipIf(!hasPython)("chunked file write script", () => {
  const setup = () => {
    const root = mkdtempSync(path.join(tmpdir(), "krypton-chunks-"));
    roots.push(root);
    return path.join(root, "deep", "big.bin");
  };

  it("appends chunks in order and replaces the target only after size and sha256 match", () => {
    const target = setup();
    const data = randomBytes(3 * 1024 * 1024 + 17);
    const sha256 = createHash("sha256").update(data).digest("hex");
    const pieces = [
      data.subarray(0, 1 << 20),
      data.subarray(1 << 20, 2 << 20),
      data.subarray(2 << 20),
    ];
    expect(writeChunk(target, { offset: "0" }, pieces[0]!).code).toBe(0);
    expect(writeChunk(target, { offset: String(1 << 20) }, pieces[1]!).code).toBe(0);
    expect(existsSync(target)).toBe(false);
    const last = writeChunk(
      target,
      { offset: String(2 << 20), final: "1", sha256, size: String(data.length) },
      pieces[2]!,
    );
    expect(last.code).toBe(0);
    expect(JSON.parse(last.stdout)).toEqual({ size: data.length, sha256 });
    expect(readFileSync(target).equals(data)).toBe(true);
    expect(partFiles(target)).toEqual([]);
    // Range reads give the same bytes back.
    const range = spawnSync(python, ["-c", FILE_RANGE_READ_SCRIPT, target, "1048576", "100"]);
    expect(Buffer.from(range.stdout.toString(), "base64").equals(pieces[1]!.subarray(0, 100))).toBe(
      true,
    );
  });

  it("refuses a chunk that does not follow what was written and drops the part file", () => {
    const target = setup();
    expect(writeChunk(target, { offset: "0" }, Buffer.from("abc")).code).toBe(0);
    expect(partFiles(target)).toEqual([`${FILE_CHUNK_PART_PREFIX}${UPLOAD}`]);
    expect(writeChunk(target, { offset: "5" }, Buffer.from("def")).code).toBe(
      FILE_CHUNK_OFFSET_MISMATCH,
    );
    expect(partFiles(target)).toEqual([]);
  });

  it("keeps a user file whose name looks like a part file", () => {
    const target = setup();
    mkdirSync(path.dirname(target), { recursive: true });
    const lookalike = `${target}.krypton-part`;
    writeFileSync(lookalike, "mine");
    expect(
      writeChunk(
        target,
        { offset: "0", final: "1", sha256: sha("new"), size: "3" },
        Buffer.from("new"),
      ).code,
    ).toBe(0);
    expect(readFileSync(lookalike, "utf8")).toBe("mine");
  });

  it("gives each upload its own part file, so two writers never mix bytes", () => {
    const target = setup();
    const other = (query: Record<string, string>, body: Buffer) =>
      writeChunk(target, { ...query, upload: "upload-5678" }, body);
    expect(writeChunk(target, { offset: "0" }, Buffer.from("aaa")).code).toBe(0);
    expect(other({ offset: "0" }, Buffer.from("bbb")).code).toBe(0);
    expect(
      writeChunk(
        target,
        { offset: "3", final: "1", sha256: sha("aaaAAA"), size: "6" },
        Buffer.from("AAA"),
      ).code,
    ).toBe(0);
    expect(readFileSync(target, "utf8")).toBe("aaaAAA");
    expect(
      other({ offset: "3", final: "1", sha256: sha("bbbBBB"), size: "6" }, Buffer.from("BBB")).code,
    ).toBe(0);
    expect(readFileSync(target, "utf8")).toBe("bbbBBB");
    expect(partFiles(target)).toEqual([]);
  });

  it("removes the part file when the API aborts the upload", () => {
    const target = setup();
    expect(writeChunk(target, { offset: "0" }, Buffer.from("abc")).code).toBe(0);
    const aborted = writeChunk(target, { offset: "0", abort: "1" }, Buffer.alloc(0));
    expect(aborted.code).toBe(0);
    expect(partFiles(target)).toEqual([]);
    expect(existsSync(target)).toBe(false);
    // Aborting an upload that never started is fine too.
    expect(writeChunk(setup(), { offset: "0", abort: "1" }, Buffer.alloc(0)).code).toBe(0);
  });

  it("removes the part file when the target cannot be replaced", () => {
    const target = setup();
    mkdirSync(path.join(target, "inside"), { recursive: true });
    const result = writeChunk(
      target,
      { offset: "0", final: "1", sha256: sha("new"), size: "3" },
      Buffer.from("new"),
    );
    expect(result.code).not.toBe(0);
    expect(partFiles(target)).toEqual([]);
  });

  it("only takes a plain upload id", () => {
    for (const upload of ["", "short", "../../etc", "a/b-12345678", "x".repeat(65)])
      expect(fileChunkQuerySchema.safeParse({ path: "x", upload, offset: "0" }).success).toBe(
        false,
      );
  });

  it("removes the part file and keeps the old target when the checksum is wrong", () => {
    const target = setup();
    writeChunk(
      target,
      { offset: "0", final: "1", sha256: sha("old"), size: "3" },
      Buffer.from("old"),
    );
    const bad = writeChunk(
      target,
      { offset: "0", final: "1", sha256: sha("other"), size: "3" },
      Buffer.from("new"),
    );
    expect(bad.code).toBe(FILE_CHUNK_VERIFY_FAILED);
    expect(readFileSync(target, "utf8")).toBe("old");
    expect(partFiles(target)).toEqual([]);
  });
});

function partFiles(target: string) {
  const directory = path.dirname(target);
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((name) => name.startsWith(FILE_CHUNK_PART_PREFIX));
}

function sha(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
