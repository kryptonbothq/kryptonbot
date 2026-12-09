// Krypton fork, October 2026: the bundled skill catalog loader.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listCatalogSkills } from "./skill-catalog.js";

// A SKILL.md path token, kept literal on purpose.
// biome-ignore lint/suspicious/noTemplateCurlyInString: the token is plain text in SKILL.md files
const PLUGIN_ROOT = "${CLAUDE_PLUGIN_ROOT}";

const skillMd = (name: string, body: string) =>
  `---\nname: ${name}\ndescription: Use for ${name} work.\n---\n\n${body}\n`;

function catalogDir(entries: unknown, files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "krypton-catalog-"));
  writeFileSync(join(dir, "catalog.json"), JSON.stringify(entries));
  for (const [slug, content] of Object.entries(files)) {
    mkdirSync(join(dir, slug), { recursive: true });
    writeFileSync(join(dir, slug, "SKILL.md"), content);
  }
  return dir;
}

describe("bundled skill catalog", () => {
  it("reads skills, points path tokens at the computer copy and notes support files", () => {
    const dir = catalogDir(
      [
        {
          slug: "ui-ux-pro-max",
          category: "design",
          license: "MIT",
          pathTokens: [PLUGIN_ROOT],
          hasSupportFiles: true,
        },
        { slug: "humanizer", category: "writing", license: "MIT" },
      ],
      {
        "ui-ux-pro-max": skillMd(
          "ui-ux-pro-max",
          `Run python3 ${PLUGIN_ROOT}/.claude/skills/ui-ux-pro-max/scripts/search.py`,
        ),
        humanizer: skillMd("humanizer", "Rewrite plainly."),
      },
    );

    const skills = listCatalogSkills(dir);

    expect(skills.map((skill) => skill.slug)).toEqual(["humanizer", "ui-ux-pro-max"]);
    const ui = skills[1]!;
    expect(ui.content).toContain("python3 /opt/krypton/skills/ui-ux-pro-max/scripts/search.py");
    expect(ui.content).not.toContain(PLUGIN_ROOT);
    expect(ui.content).toContain("are in /opt/krypton/skills/ui-ux-pro-max/ on Krypton computers");
    expect(skills[0]!.content).not.toContain("on Krypton computers");
  });

  it("skips unsafe slugs, duplicates, missing files and broken frontmatter", () => {
    const dir = catalogDir(
      [
        { slug: "../escape" },
        { slug: "good" },
        { slug: "good" },
        { slug: "missing" },
        { slug: "broken" },
      ],
      { good: skillMd("good", "Steps."), broken: "no frontmatter here" },
    );

    expect(listCatalogSkills(dir).map((skill) => skill.slug)).toEqual(["good"]);
  });

  it("loads every vendored skill in the repo catalog", () => {
    const manifest = JSON.parse(
      readFileSync(
        new URL("../../../infra/sandboxes/computer/skills/catalog.json", import.meta.url),
        "utf8",
      ),
    ) as Array<{ slug: string }>;
    const loaded = listCatalogSkills().map((skill) => skill.slug);
    expect(loaded).toEqual(manifest.map((entry) => entry.slug).sort());
    expect(loaded).toContain("ui-ux-pro-max");
    const ui = listCatalogSkills().find((skill) => skill.slug === "ui-ux-pro-max")!;
    expect(ui.content).toContain("/opt/krypton/skills/ui-ux-pro-max/scripts/search.py");
  });

  it("treats a missing catalog as empty", () => {
    expect(listCatalogSkills(mkdtempSync(join(tmpdir(), "krypton-empty-")))).toEqual([]);
  });
});
