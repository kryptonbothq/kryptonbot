// Krypton fork, October 2026: large computer files move in fixed-size chunks.
import { describe, expect, it } from "vitest";
import { rechunk, slices } from "./sandbox-file-chunks.js";

async function* from(items: Uint8Array[]) {
  yield* items;
}

async function collect(items: AsyncIterable<Buffer>) {
  const out: Buffer[] = [];
  for await (const item of items) out.push(item);
  return out;
}

describe("sandbox file chunks", () => {
  it("regroups odd-sized pieces into exact chunks without losing or reordering bytes", async () => {
    const data = Buffer.from(Array.from({ length: 1000 }, (_, index) => index % 256));
    const pieces = [3, 250, 1, 0, 500, 246].reduce<{ at: number; out: Uint8Array[] }>(
      ({ at, out }, size) => ({ at: at + size, out: [...out, data.subarray(at, at + size)] }),
      { at: 0, out: [] },
    ).out;
    const chunks = await collect(rechunk(from(pieces), 128));
    expect(chunks.map((chunk) => chunk.length)).toEqual([...Array(7).fill(128), 104]);
    expect(Buffer.concat(chunks).equals(data)).toBe(true);
  });

  it("copies held bytes, so a source that reuses its buffer cannot corrupt a chunk", async () => {
    const reused = new Uint8Array(3);
    async function* source() {
      for (const value of [1, 2, 3]) {
        reused.fill(value);
        yield reused;
      }
    }
    const chunks = await collect(rechunk(source(), 4));
    expect(Buffer.concat(chunks)).toEqual(Buffer.from([1, 1, 1, 2, 2, 2, 3, 3, 3]));
  });

  it("yields nothing for an empty stream and exact views for an in-memory file", async () => {
    expect(await collect(rechunk(from([]), 8))).toEqual([]);
    expect([...slices(new Uint8Array(20), 8)].map((slice) => slice.length)).toEqual([8, 8, 4]);
    expect([...slices(new Uint8Array(0), 8)]).toEqual([]);
  });
});
