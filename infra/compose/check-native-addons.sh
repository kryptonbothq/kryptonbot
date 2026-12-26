#!/bin/bash
set -euo pipefail

# The runtime uses glibc. Some packages also ship a musl build in the same directory.
# Load in one process so a broken shared library fails the image before it serves traffic.
# Krypton fork: this image keeps every dependency, so builds for other systems and processors are
# skipped by the platform their path names. An addon that names none is always loaded.
find node_modules -type f -name '*.node' ! -path '*/musl_*/*' -print0 |
  xargs -0 node -e '
    const names = /(darwin|win32|windows|freebsd|openbsd|android|openharmony|linux)[-_]?(musl)?[-_.](arm64|aarch64|x64|x86_64|ia32|armv?[67]?[a-z]*|arm|riscv64|ppc64(?:le)?|s390x|loong64|universal)?/g;
    const arches = { x64: ["x64", "x86_64"], arm64: ["arm64", "aarch64"] }[process.arch] ?? [process.arch];
    const here = (file) =>
      !/musl/.test(file) &&
      [...file.matchAll(names)].every(
        ([, system, , arch]) => system === process.platform && (!arch || arches.includes(arch)),
      );
    const files = process.argv.slice(1).filter(here);
    if (files.length === 0) throw new Error("No native addons found");
    for (const file of files) {
      console.log("Loading", file);
      require("./" + file);
    }
    console.log("Loaded", files.length, "of", process.argv.length - 1);
  '
