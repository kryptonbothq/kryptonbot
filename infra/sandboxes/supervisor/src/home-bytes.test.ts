import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { homeBytes } from "./home-bytes.js";

describe("homeBytes", () => {
  it("adds up files on disk and skips rebuildable caches", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "home-bytes-"));
    try {
      await mkdir(path.join(root, "src"));
      await mkdir(path.join(root, ".cache"));
      await writeFile(path.join(root, "a.txt"), "1234567890");
      await writeFile(path.join(root, "src", "b.ts"), "12345");
      await writeFile(path.join(root, ".cache", "big"), "x".repeat(5000));
      expect(await homeBytes(root)).toBe(15);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("counts a missing home as zero", async () => {
    expect(await homeBytes(path.join(tmpdir(), "no-such-home-dir-xyz"))).toBe(0);
  });
});
