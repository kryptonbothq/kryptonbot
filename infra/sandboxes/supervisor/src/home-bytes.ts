// Krypton fork, October 2026: size of a computer's home measured on the host disk, so it works
// while the computer sleeps (a stopped container cannot exec) and costs no exec per directory.
import { lstat, readdir } from "node:fs/promises";
import path from "node:path";

/** Rebuildable tool caches never count toward the plan's storage (same list as the app server). */
export const UNMETERED_HOME_DIRS = [".cache", ".npm", path.join(".local", "share", "pnpm")];

/** Bytes of regular files under `root`, without following links. Missing paths count 0. */
export async function homeBytes(root: string): Promise<number> {
  const skipped = new Set(UNMETERED_HOME_DIRS.map((dir) => path.join(root, dir)));
  let total = 0;
  const pending = [root];
  while (pending.length > 0) {
    const dir = pending.pop()!;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipped.has(full)) pending.push(full);
      } else if (entry.isFile()) total += (await lstat(full).catch(() => ({ size: 0 }))).size;
    }
  }
  return total;
}
