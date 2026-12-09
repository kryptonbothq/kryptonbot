// Krypton fork, October 2026: no raw message id reaches the screen. The production build compiles
// `t` and `<Trans>` to a 6-character hash id with no English fallback, so a message that is in
// the source but not in the catalogs renders as that id (Admin showed "2gyr4m" for "reCAPTCHA").
// This extracts every message from the source like `lingui extract` and requires each id to be in
// the English catalog and in every compiled locale catalog with a real message.
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createCompiledCatalog, getCatalogs } from "@lingui/cli/api";
import { getConfig } from "@lingui/conf";
import { describe, expect, it } from "vitest";

/** The macro's id for a message, as @lingui/message-utils generateMessageId makes it. */
function linguiId(message: string, context = ""): string {
  return createHash("sha256").update(`${message}\u001F${context}`).digest("base64url").slice(0, 6);
}

describe("lingui message ids", () => {
  it("hashes like the production macro (the leaked Admin label)", () => {
    expect(linguiId("reCAPTCHA")).toBe("2gyr4m");
  });

  it("has every source message in the catalogs, compiled with text in every locale", async () => {
    const web = fileURLToPath(new URL("../..", import.meta.url));
    const config = getConfig({ cwd: web });
    const [catalog] = await getCatalogs(config);
    if (!catalog) throw new Error("Missing application catalog");
    // Source globs resolve against the working directory, as when `lingui extract` runs in apps/web.
    const cwd = process.cwd();
    process.chdir(web);
    const extracted = await catalog.collect().finally(() => process.chdir(cwd));
    if (!extracted) throw new Error("Could not extract messages from the source");
    const ids = Object.keys(extracted);
    expect(ids.length).toBeGreaterThan(1000);

    const english = (await catalog.read("en")) ?? {};
    const missing = ids
      .filter((id) => !(id in english))
      .map((id) => `${id}: ${extracted[id]?.message ?? id}`);
    expect(missing, "add these to every apps/web/src/locales/*/messages.po").toEqual([]);

    for (const locale of config.locales) {
      const { messages } = await catalog.getTranslations(locale, {
        sourceLocale: config.sourceLocale,
        fallbackLocales: config.fallbackLocales,
      });
      const compiled = createCompiledCatalog(locale, messages, { namespace: "json" });
      expect(compiled.errors, locale).toEqual([]);
      const table = JSON.parse(compiled.source).messages as Record<string, unknown>;
      const empty = ids.filter((id) => {
        const value = table[id];
        return value === undefined || value === "" || (Array.isArray(value) && !value.length);
      });
      expect(empty, `${locale}: compiled without text`).toEqual([]);
    }
  }, 120_000);
});
