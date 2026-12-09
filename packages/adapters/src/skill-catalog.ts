// Krypton fork, October 2026: the bundled skill catalog.
// Third-party SKILL.md folders are vendored unmodified, under their own licenses, in
// infra/sandboxes/computer/skills. Every install ships them; none reaches a bot until it is
// attached (bot_catalog_skills). The computer image copies the folder to /opt/krypton/skills.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSkillMd, parseSkillMd } from "@krypton/core";

/** Where the computer image puts the catalog folders (infra/sandboxes/computer/Dockerfile). */
export const SKILL_CATALOG_COMPUTER_DIR = "/opt/krypton/skills";

const DEFAULT_CATALOG_DIR = fileURLToPath(
  new URL("../../../infra/sandboxes/computer/skills/", import.meta.url),
);
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PATH_TOKEN = /^\$\{[A-Z_]{1,40}\}$/;
const MAX_CONTENT_CHARS = 100_000;

export type CatalogSkill = {
  slug: string;
  name: string;
  description: string;
  category: string;
  license: string;
  sourceRepo: string;
  sourcePath: string;
  commit: string;
  hasSupportFiles: boolean;
  /** SKILL.md ready for a bot: path tokens point at the computer copy. */
  content: string;
};

type ManifestEntry = {
  slug?: unknown;
  category?: unknown;
  license?: unknown;
  sourceRepo?: unknown;
  sourcePath?: unknown;
  commit?: unknown;
  pathTokens?: unknown;
  hasSupportFiles?: unknown;
};

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function prepareContent(raw: string, slug: string, entry: ManifestEntry): string | undefined {
  const root = `${SKILL_CATALOG_COMPUTER_DIR}/${slug}`;
  const tokens = Array.isArray(entry.pathTokens) ? entry.pathTokens : [];
  let rewritten = raw;
  for (const token of tokens) {
    if (typeof token === "string" && PATH_TOKEN.test(token)) {
      rewritten = rewritten.split(token).join(root);
    }
  }
  // Plugin-style skills address their own folder as <plugin root>/.claude/skills/<slug>.
  rewritten = rewritten.split(`${root}/.claude/skills/${slug}`).join(root);
  const parsed = parseSkillMd(rewritten);
  if ("error" in parsed) return undefined;
  const note =
    entry.hasSupportFiles === true
      ? `Files for this skill (scripts, references, data) are in ${root}/ on Krypton computers. Relative paths below start there. If that folder is missing, follow the steps without its files.\n\n`
      : "";
  try {
    const content = buildSkillMd({ ...parsed, body: `${note}${parsed.body}` });
    return content.length <= MAX_CONTENT_CHARS ? content : undefined;
  } catch {
    return undefined;
  }
}

function readCatalog(dir: string): CatalogSkill[] {
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(join(dir, "catalog.json"), "utf8"));
  } catch {
    return [];
  }
  if (!Array.isArray(manifest)) return [];
  const skills: CatalogSkill[] = [];
  for (const entry of manifest as ManifestEntry[]) {
    const slug = text(entry?.slug);
    if (!SLUG.test(slug) || skills.some((skill) => skill.slug === slug)) continue;
    let raw: string;
    try {
      raw = readFileSync(join(dir, slug, "SKILL.md"), "utf8");
    } catch {
      continue;
    }
    const content = prepareContent(raw, slug, entry);
    const parsed = content ? parseSkillMd(content) : undefined;
    if (!content || !parsed || "error" in parsed) continue;
    skills.push({
      slug,
      name: parsed.name,
      description: parsed.description,
      category: text(entry.category) || "other",
      license: text(entry.license),
      sourceRepo: text(entry.sourceRepo),
      sourcePath: text(entry.sourcePath),
      commit: text(entry.commit),
      hasSupportFiles: entry.hasSupportFiles === true,
      content,
    });
  }
  return skills.sort((a, b) => a.slug.localeCompare(b.slug));
}

let cached: CatalogSkill[] | undefined;

/** The bundled catalog, read once. A missing or broken catalog is an empty one. */
export function listCatalogSkills(dir?: string): CatalogSkill[] {
  if (dir) return readCatalog(dir);
  cached ??= readCatalog(DEFAULT_CATALOG_DIR);
  return cached;
}

/** A catalog skill by slug or exact name (case-insensitive). */
export function findCatalogSkill(key: string, dir?: string): CatalogSkill | undefined {
  const wanted = key.trim().toLowerCase();
  if (!wanted) return undefined;
  return listCatalogSkills(dir).find(
    (skill) => skill.slug === wanted || skill.name.toLowerCase() === wanted,
  );
}
