// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Audit tracked source plus new source files; generated and ignored outputs are excluded.
const root = fileURLToPath(new URL("../", import.meta.url));
const oldNames = ["raka" + "zo", "open" + "human", "bum" + "bi"];
const residual = new RegExp(oldNames.join("|"), "i");
const exceptions = JSON.parse(
  readFileSync(new URL("../docs/branding-exceptions.json", import.meta.url), "utf8"),
);
const paths = execFileSync(
  "git",
  [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ".",
    ":(exclude)Python/**",
    ":(exclude).superpowers/**",
  ],
  { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
)
  .split("\0")
  .filter(Boolean);
// License files keep the original copyright line verbatim (Apache-2.0 section 4).
const legalFiles = new Set(["LICENSE", "NOTICE", "infra/sandboxes/computer/LICENSE", "infra/sandboxes/computer/NOTICE"]);
const legalCopyright = /^Copyright \d{4} \S+ contributors$/;
const failures = [];
const used = new Set();
for (const path of new Set(paths)) {
  if (
    path === "docs/branding-exceptions.json" ||
    !existsSync(new URL(`../${path}`, import.meta.url))
  )
    continue;
  if (residual.test(path)) failures.push(`${path}: residual name in path`);
  const file = new URL(`../${path}`, import.meta.url);
  // Git lists a link to a folder as a path of its own; what it leads to is listed separately.
  if (statSync(file).isDirectory()) continue;
  const buffer = readFileSync(file);
  if (buffer.includes(0)) continue;
  for (const [index, line] of buffer.toString("utf8").split(/\r?\n/).entries()) {
    // Single-character bracket expressions hide literal names in pkill/grep patterns.
    if (!residual.test(line.replace(/\[([a-z])\]/gi, "$1"))) continue;
    if (legalFiles.has(path) && legalCopyright.test(line)) continue;
    const exception = exceptions.find(
      (entry) => entry.path === path && entry.line === line && entry.reason,
    );
    if (exception) used.add(exception);
    else failures.push(`${path}:${index + 1}: ${line.trim()}`);
  }
}
for (const exception of exceptions) {
  if (!used.has(exception)) failures.push(`${exception.path}: stale branding exception`);
}
if (failures.length) {
  console.error(failures.join("\n"));
  console.error(`Branding audit failed: ${failures.length} residual names or stale exceptions.`);
  process.exitCode = 1;
} else {
  console.log(
    `Branding audit passed: ${new Set(paths).size} source paths, ${used.size} exact legal/provenance exceptions.`,
  );
}
