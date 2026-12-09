import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ndjsonLine, readNdjson } from "./ndjson.js";
import { archivePathKey, normalizeArchivePath } from "./paths.js";
import {
  dataTransferReadme,
  decideConflict,
  fitBotsToPlan,
  importedName,
  progressPercent,
} from "./plan.js";
import type { ZipLimits } from "./zip.js";
import { bufferSource, concat, openZip, writeZip, ZipReadError } from "./zip.js";

async function* chunksOf(bytes: Uint8Array, size = 7) {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}

async function zipToBuffer(entries: { name: string; text: string }[]): Promise<Uint8Array> {
  const out: Uint8Array[] = [];
  await writeZip(
    entries.map((entry) => ({ name: entry.name, data: chunksOf(strToU8(entry.text), 1000) })),
    async (chunk) => {
      out.push(chunk);
    },
  );
  return concat(out);
}

async function text(reader: Awaited<ReturnType<typeof openZip>>, path: string) {
  const entry = reader.get(path);
  if (!entry) throw new Error(`missing ${path}`);
  return new TextDecoder().decode(await reader.readAll(entry, 10_000_000));
}

/** Rewrites one field of every central directory record. */
function patchCentral(bytes: Uint8Array, offset: number, value: number, width: 2 | 4) {
  const copy = bytes.slice();
  const view = new DataView(copy.buffer);
  for (let at = 0; at + 46 < copy.length; at += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) continue;
    if (width === 2) view.setUint16(at + offset, value, true);
    else view.setUint32(at + offset, value, true);
  }
  return copy;
}

describe("normalizeArchivePath", () => {
  const hostile = [
    "",
    "/etc/passwd",
    "../secret",
    "a/../../b",
    "a/./b",
    "./a",
    "a//b",
    "a/",
    "C:\\Windows\\x",
    "C:/x",
    "c:x",
    "\\\\?\\C:\\x",
    "a\\b",
    "a\u0000b",
    "a\nb",
    "a\u007fb",
    "CON",
    "con.txt",
    "files/PRN",
    "aux.md",
    "NUL.json",
    "com1",
    "LPT9.txt",
    "a/b./c",
    "trailing ",
    "dir/name.",
    "~/x",
    "~",
    "a<b",
    "a>b",
    'a"b',
    "a|b",
    "a?b",
    "a*b",
    "a:b",
    "..",
    ".",
    "x/".repeat(40),
    "y".repeat(513),
    `${"s/".repeat(32)}z`,
    "messages/../../../etc",
  ];
  it.each(hostile)("refuses %j", (path) => {
    expect(normalizeArchivePath(path)).toBeNull();
  });

  it("keeps ordinary nested paths and normalises unicode to NFC", () => {
    expect(normalizeArchivePath("messages/abc.ndjson")).toBe("messages/abc.ndjson");
    expect(normalizeArchivePath("files/bot/notes.md")).toBe("files/bot/notes.md");
    const decomposed = "cafe\u0301.md";
    expect(normalizeArchivePath(decomposed)).toBe("caf\u00e9.md");
  });

  it("folds case for duplicate detection", () => {
    expect(archivePathKey("A.md")).toBe(archivePathKey("a.md"));
  });
});

describe("writeZip / openZip", () => {
  it("round-trips entries in order with manifest first", async () => {
    const bytes = await zipToBuffer([
      { name: "manifest.json", text: '{"format":"krypton-export"}' },
      { name: "bots.ndjson", text: '{"a":1}\n{"a":2}\n' },
      { name: "messages/t1.ndjson", text: "x".repeat(50_000) },
    ]);
    const reader = await openZip(bufferSource(bytes));
    expect(reader.entries.map((entry) => entry.path)).toEqual([
      "manifest.json",
      "bots.ndjson",
      "messages/t1.ndjson",
    ]);
    expect(await text(reader, "bots.ndjson")).toBe('{"a":1}\n{"a":2}\n');
    expect((await text(reader, "messages/t1.ndjson")).length).toBe(50_000);
  });

  it("refuses something that is not a zip", async () => {
    await expect(
      openZip(bufferSource(strToU8("hello world, not a zip file at all"))),
    ).rejects.toThrow(ZipReadError);
  });

  it("refuses traversal, duplicates by case, encryption and links", async () => {
    const traversal = zipSync({ "../evil.txt": strToU8("x") });
    await expect(openZip(bufferSource(traversal))).rejects.toMatchObject({
      reason: "unsafe_entry",
    });
    const dupes = zipSync({ "A.md": strToU8("1"), "a.md": strToU8("2") });
    await expect(openZip(bufferSource(dupes))).rejects.toMatchObject({ reason: "unsafe_entry" });
    const plain = zipSync({ "a.txt": strToU8("x") });
    const encrypted = patchCentral(plain, 8, 1, 2);
    await expect(openZip(bufferSource(encrypted))).rejects.toMatchObject({
      reason: "unsafe_entry",
    });
    const link = patchCentral(plain, 38, 0o120777 << 16, 4);
    await expect(openZip(bufferSource(link))).rejects.toMatchObject({ reason: "unsafe_entry" });
  });

  it("refuses bombs by ratio, entry count and total size", async () => {
    const bomb = zipSync({ "zeros.bin": new Uint8Array(40_000_000) });
    await expect(openZip(bufferSource(bomb))).rejects.toMatchObject({ reason: "too_large" });
    const many = zipSync(
      Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}`, strToU8("x")])),
    );
    const tight: ZipLimits = { entries: 10, inflatedBytes: 1e9, entryBytes: 1e9, ratio: 1e9 };
    await expect(openZip(bufferSource(many), tight)).rejects.toMatchObject({ reason: "too_large" });
    const big = zipSync({ a: strToU8("a".repeat(100)), b: strToU8("b".repeat(100)) });
    const small: ZipLimits = { entries: 10, inflatedBytes: 150, entryBytes: 1e9, ratio: 1e9 };
    await expect(openZip(bufferSource(big), small)).rejects.toMatchObject({ reason: "too_large" });
  });

  it("stops an entry that inflates past its declared size", async () => {
    const real = zipSync({ "a.txt": strToU8("a".repeat(10_000)) });
    const lying = patchCentral(real, 24, 100, 4);
    const reader = await openZip(bufferSource(lying), {
      entries: 10,
      inflatedBytes: 1e9,
      entryBytes: 1e9,
      ratio: 1e9,
    });
    await expect(reader.readAll(reader.entries[0]!, 1e9)).rejects.toMatchObject({
      reason: "too_large",
    });
  });
});

describe("readNdjson", () => {
  it("yields values per line across chunk boundaries and reports bad lines alone", async () => {
    const body = strToU8('{"a":1}\n\nnot json\n{"b":"x\\ny"}\n{"c":3}');
    const lines = [];
    for await (const line of readNdjson(chunksOf(body, 3))) lines.push(line);
    expect(lines).toEqual([
      { line: 1, value: { a: 1 } },
      { line: 3, error: "not_json" },
      { line: 4, value: { b: "x\ny" } },
      { line: 5, value: { c: 3 } },
    ]);
  });

  it("reports an oversized line without holding it and keeps reading", async () => {
    const body = strToU8(`{"a":"${"x".repeat(100)}"}\n{"b":1}\n`);
    const lines = [];
    for await (const line of readNdjson(chunksOf(body, 10), 50)) lines.push(line);
    expect(lines).toEqual([
      { line: 1, error: "too_long" },
      { line: 2, value: { b: 1 } },
    ]);
  });

  it("writes lines that read back", async () => {
    const line = ndjsonLine({ text: "multi\nline" });
    const out = [];
    for await (const value of readNdjson(chunksOf(line))) out.push(value);
    expect(out).toEqual([{ line: 1, value: { text: "multi\nline" } }]);
  });
});

describe("decideConflict", () => {
  const at = (iso: string) => new Date(iso);
  const mapped = (sourceUpdatedAt: string | null, targetExists = true) => ({
    targetExists,
    sourceUpdatedAt: sourceUpdatedAt ? at(sourceUpdatedAt) : null,
  });
  it.each([
    // mapping, policy, incoming, nameTaken, expected
    [null, "skip", "2026-01-02", false, { action: "create" }],
    [null, "update", "2026-01-02", false, { action: "create" }],
    [null, "duplicate", "2026-01-02", false, { action: "duplicate" }],
    [null, "skip", "2026-01-02", true, { action: "duplicate" }],
    [null, "update", "2026-01-02", true, { action: "duplicate" }],
    [mapped("2026-01-01", false), "update", "2026-01-02", false, { action: "create" }],
    [mapped("2026-01-01"), "skip", "2026-01-02", false, { action: "skip", reason: "unchanged" }],
    [mapped("2026-01-01"), "update", "2026-01-02", false, { action: "update" }],
    [mapped("2026-01-02"), "update", "2026-01-02", false, { action: "skip", reason: "unchanged" }],
    [
      mapped("2026-01-03"),
      "update",
      "2026-01-02",
      false,
      { action: "skip", reason: "destination_newer" },
    ],
    [mapped(null), "update", "2026-01-02", false, { action: "update" }],
    [mapped("2026-01-01"), "duplicate", "2026-01-02", false, { action: "duplicate" }],
    [mapped("2026-01-01"), "update", null, false, { action: "update" }],
  ] as const)(
    "mapping %j policy %s incoming %s clash %s",
    (mapping, policy, incoming, nameTaken, expected) => {
      expect(
        decideConflict({
          mapping,
          policy,
          sourceUpdatedAt: incoming ? at(incoming) : null,
          nameTaken,
        }),
      ).toEqual(expected);
    },
  );
});

describe("plan helpers", () => {
  it("names clashes with an (imported) suffix that stays unique", () => {
    expect(importedName("Sales", new Set(["Other"]))).toBe("Sales");
    expect(importedName("Sales", new Set(["sales"]))).toBe("Sales (imported)");
    expect(importedName("Sales", new Set(["Sales", "Sales (imported)"]))).toBe(
      "Sales (imported 2)",
    );
    expect(importedName("x".repeat(80), new Set(["x".repeat(80)])).length).toBeLessThanOrEqual(80);
  });

  it("fits bots to a plan: most recent first, or the user's pick", () => {
    const bots = [
      { sid: "a", updatedAt: "2026-01-01T00:00:00Z" },
      { sid: "b", updatedAt: "2026-03-01T00:00:00Z" },
      { sid: "c", updatedAt: "2026-02-01T00:00:00Z" },
    ];
    expect([...fitBotsToPlan(bots, 2)]).toEqual(["b", "c"]);
    expect([...fitBotsToPlan(bots, null)]).toEqual(["a", "b", "c"]);
    expect([...fitBotsToPlan(bots, 1, ["a", "c"])]).toEqual(["a"]);
    expect([...fitBotsToPlan(bots, 0)]).toEqual([]);
  });

  it("computes progress from entity counts", () => {
    expect(progressPercent({})).toBe(0);
    expect(progressPercent({ bots: { total: 4, done: 2 }, messages: { total: 6, done: 6 } })).toBe(
      80,
    );
  });

  it("writes a README that explains what is and isn't inside", () => {
    const readme = dataTransferReadme({
      createdAt: "2026-10-28T21:10:00Z",
      edition: "free",
      incremental: true,
      counts: { bots: 3, messages: 0 },
    });
    expect(readme).toContain("bots: 3");
    expect(readme).not.toContain("messages: 0");
    expect(readme).toContain("catch-up file");
    expect(readme).toContain("API keys");
  });
});
