// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Krypton fork, October 2026: keep narrow Docker contexts aligned with canonical legal notices.
import { readFileSync, writeFileSync } from "node:fs";

const check = process.argv.includes("--check");
for (const name of ["LICENSE", "NOTICE"]) {
  const source = new URL(`../${name}`, import.meta.url);
  const destination = new URL(`../infra/sandboxes/computer/${name}`, import.meta.url);
  const canonical = readFileSync(source);
  if (check) {
    if (!canonical.equals(readFileSync(destination))) {
      throw new Error(`${name} in the computer build context differs from the canonical notice.`);
    }
  } else {
    writeFileSync(destination, canonical);
  }
}
console.log(
  check
    ? "Canonical distribution notice copies match."
    : "Synchronized canonical distribution notice copies.",
);
