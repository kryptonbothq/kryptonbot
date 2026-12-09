// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";

describe("private fork identity boundaries", () => {
  it("rejects bracket-encoded retired command names during the branding audit", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "krypton-audit-"));
    try {
      mkdirSync(path.join(dir, "scripts"));
      mkdirSync(path.join(dir, "docs"));
      writeFileSync(
        path.join(dir, "scripts/check-branding.mjs"),
        read("../../../scripts/check-branding.mjs"),
      );
      writeFileSync(path.join(dir, "docs/branding-exceptions.json"), "[]\n");
      writeFileSync(path.join(dir, "command.ts"), `const pattern = "[${"r"}]${"ak" + "azo"}";\n`);
      execFileSync("git", ["init", "--quiet"], { cwd: dir });
      execFileSync("git", ["-c", "core.autocrlf=false", "add", "."], { cwd: dir });
      const result = spawnSync(process.execPath, ["scripts/check-branding.mjs"], {
        cwd: dir,
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("command.ts:1:");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // README.md is cloud-first and carries no install steps; SETUP_PROMPT.md owns the install contract.
  it.each(["SETUP_PROMPT.md"])(
    "prepares the installer using the documented pinned download contract in %s",
    (document) => {
      const dir = mkdtempSync(path.join(tmpdir(), "krypton-install-doc-"));
      try {
        const text = read(`../../../${document}`);
        const exported = text.match(/^export KRYPTON_DOWNLOAD_BASE=([^\r\n]+)$/m)?.[1] ?? "";
        const reviewed = exported.replace("<reviewed-fork-commit>", "a".repeat(40));
        expect(reviewed).toMatch(/\/kryptonbot\/[a-f0-9]{40}\/infra\/compose$/);
        mkdirSync(path.join(dir, "bin"));
        mkdirSync(path.join(dir, "source"));
        writeFileSync(
          path.join(dir, "install-images.sh"),
          read("../../../infra/compose/install-images.sh"),
        );
        for (const file of ["docker-compose.images.yml", ".env.images.example"]) {
          writeFileSync(path.join(dir, "source", file), read(`../../../infra/compose/${file}`));
        }
        writeFileSync(
          path.join(dir, "bin/curl"),
          '#!/usr/bin/env bash\nif [[ "$1" == --help ]]; then exit 0; fi\nurl=""; out=""\nwhile (($#)); do case "$1" in https://*) url="$1" ;; -o) shift; out="$1" ;; esac; shift; done\ncp "../source/${url##*/}" "$out"\n',
          { mode: 0o755 },
        );
        writeFileSync(
          path.join(dir, "bin/docker"),
          '#!/usr/bin/env bash\nif [[ "$*" == *config* ]]; then cat .env; else echo 2.29.0; fi\n',
          { mode: 0o755 },
        );
        mkdirSync(path.join(dir, "run"));
        const result = spawnSync(
          bash,
          [
            "-c",
            `export PATH="../bin:$PATH"; export KRYPTON_DOWNLOAD_BASE='${reviewed}'; bash ../install-images.sh --prepare-only`,
          ],
          {
            cwd: path.join(dir, "run"),
            encoding: "utf8",
            env: { ...process.env, KRYPTON_DOWNLOAD_BASE: "", KRYPTON_DOWNLOAD_SKIP_EXISTING: "" },
          },
        );
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
        expect(result.stdout).toContain("Krypton files are ready");
        expect(readFileSync(path.join(dir, "run/.env"), "utf8")).toMatch(
          /POSTGRES_PASSWORD=[a-f0-9]{32}/,
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("ships desktop with automatic update disabled and a fork release destination", () => {
    expect(read("./main/main.ts")).toContain("disabled: true");
    const desktop = JSON.parse(read("../package.json"));
    expect(desktop.build.publish).toEqual([
      { provider: "github", owner: "krypton-bot", repo: "kryptonbot" },
    ]);
  });

  it("removes upstream Expo ownership and disables OTA updates", () => {
    const { expo } = JSON.parse(read("../../mobile/app.json"));
    expect(expo.owner).toBeUndefined();
    expect(expo.extra.eas).toBeUndefined();
    expect(expo.updates).toEqual({ enabled: false });
    expect(expo.ios.bundleIdentifier).toBe("bot.krypton.app");
    expect(expo.android.package).toBe("bot.krypton.app");
  });

  it("requires an explicit immutable installer download source", () => {
    const installer = read("../../../infra/compose/install-images.sh");
    expect(installer).toContain('DOWNLOAD_BASE="${KRYPTON_DOWNLOAD_BASE:-}"');
    expect(installer).toContain("Set KRYPTON_DOWNLOAD_BASE to the reviewed fork commit");
  });
});
