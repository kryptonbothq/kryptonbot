import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUILTIN_AGENT_SKILLS, KRYPTON_DOCS_URLS } from "./builtin-skills.prompt.js";

const repoFile = (path: string) => new URL(`../../../../${path}`, import.meta.url);
const docsIndex = repoFile("apps/www/src/docs.ts");
const CHANGELOG_URL = "https://krypton.bot/changelog.md";

// Krypton has no docs site yet (KRYPTON_DOCS_URLS is empty), so there is no docs skill to check.
// This starts running as soon as a docs site and its skill exist.
const hasDocsSite = KRYPTON_DOCS_URLS.length > 0;

describe("built-in skills", () => {
  it("has no docs skill until a docs site exists", () => {
    expect(BUILTIN_AGENT_SKILLS.some((s) => s.name === "Krypton")).toBe(hasDocsSite);
  });
});

describe.skipIf(!hasDocsSite)("Krypton skill", () => {
  it("links only to published docs pages", () => {
    const publishedSlugs = [...readFileSync(docsIndex, "utf8").matchAll(/slug: "([\w-]+)"/g)].map(
      (match) => match[1],
    );
    const skill = BUILTIN_AGENT_SKILLS.find((s) => s.name === "Krypton")!;
    const urls = [...skill.content.matchAll(/https?:\/\/\S+/g)].map((match) => match[0]);
    expect(urls).toEqual(KRYPTON_DOCS_URLS);
    for (const url of urls.filter((url) => url !== CHANGELOG_URL)) {
      const slug =
        url === "https://krypton.bot/docs.md"
          ? publishedSlugs[0]
          : /^https:\/\/krypton\.bot\/docs\/([\w-]+)\.md$/.exec(url)?.[1];
      expect(publishedSlugs, url).toContain(slug);
      expect(existsSync(repoFile(`docs/${slug}.md`)), url).toBe(true);
    }
  });

  it("links the release notes the site serves from the repository's changelog", () => {
    expect(KRYPTON_DOCS_URLS).toContain(CHANGELOG_URL);
    // The route must serve the repository's own changelog, not a copy of it.
    expect(readFileSync(repoFile("apps/www/src/pages/changelog.md.ts"), "utf8")).toContain(
      'getCollection("changelog")',
    );
    // The collection reads the repository's own changelog, so there is no second copy.
    expect(readFileSync(repoFile("apps/www/src/content.config.ts"), "utf8")).toContain(
      'new URL("../../../CHANGELOG.md", import.meta.url)',
    );
  });
});
