// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Krypton distribution copyright retention checks, October 2026.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error the mobile Expo config is not part of this project's type roots
import createMobileConfig from "../../mobile/app.config";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
const license = read("../../../LICENSE");
const notice = read("../../../NOTICE");

describe("fork distribution legal notices", () => {
  it("includes canonical notices in desktop extra resources", () => {
    const { build } = JSON.parse(read("../package.json"));
    expect(build.extraResources).toEqual(
      expect.arrayContaining([
        { from: "../../LICENSE", to: "LICENSE" },
        { from: "../../NOTICE", to: "NOTICE" },
      ]),
    );
  });

  it("embeds canonical notices in the mobile native manifest", () => {
    const context = {
      config: { name: "Krypton", slug: "krypton", extra: { supportsRTL: true } },
      projectRoot: fileURLToPath(new URL("../../mobile", import.meta.url)),
    } as Parameters<typeof createMobileConfig>[0];
    const config = createMobileConfig(context);
    expect(config.extra?.legalNotices).toEqual({ license, notice });
    expect(config.extra?.supportsRTL).toBe(true);
  });

  it("retains notices in selectively copied server helper images", () => {
    for (const file of [
      "../../../infra/updater/Dockerfile",
      "../../../infra/sandboxes/supervisor/Dockerfile",
    ]) {
      expect(read(file)).toContain("COPY LICENSE NOTICE ./");
    }
  });

  it("keeps narrow computer-context copies byte-identical and included in the image", () => {
    for (const [name, canonical] of [
      ["LICENSE", license],
      ["NOTICE", notice],
    ]) {
      const url = new URL(`../../../infra/sandboxes/computer/${name}`, import.meta.url);
      expect(existsSync(url)).toBe(true);
      expect(readFileSync(url, "utf8")).toBe(canonical);
    }
    expect(read("../../../infra/sandboxes/computer/Dockerfile")).toContain(
      "COPY LICENSE NOTICE /usr/share/doc/krypton/",
    );
  });
});
