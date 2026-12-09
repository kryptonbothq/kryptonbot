// Krypton fork, October 2026: plugin catalog text is shown under the Krypton name.
//
// The public plugin registries are written for another product's app. Their names, descriptions
// and skill texts are read live, so the wording is rewritten every time it is read, before any
// user or bot sees it. Order matters: the specific phrases go first, the bare name last.

const PRODUCT = "Grok";
const VENDOR = "xAI";
const P = PRODUCT;
const NAMES = `(?:${PRODUCT}|${VENDOR})`;

const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  // Install instructions for the other app ("open `/plugin`, search for ...") do not apply here.
  [/^[ \t]*\/plugin\b.*(?:\r?\n|$)/gm, ""],
  // The whole sentence goes; a period inside a word ("Cal.com") does not end it.
  [/(?<!\S)\S(?:[^.\n]|\.(?!\s))*?`\/plugin[^`]*`(?:[^.\n]|\.(?!\s))*(?:\.(?=\s|$)[ \t]*|$)/gm, ""],
  [new RegExp(`\\bdirectly from ${P}(?: Build| Bot)?\\b`, "g"), "directly from your Krypton bot"],
  [new RegExp(`\\b(for|in) ${P} Build\\b`, "g"), "$1 Krypton"],
  [new RegExp(`\\bGive ${P} `, "g"), "Give your bot "],
  [new RegExp(`\\b${P.toLowerCase()}\\.com\\b`, "g"), "krypton.bot"],
  // As one item in a provider or model list ("Gemini, NAME (NAME), or ...", "(NAME/DeepSeek)") the
  // name is a third party's model, not the host app: it is dropped, never turned into Krypton.
  [new RegExp(`, ${NAMES}(?: \\(${NAMES}\\))?(?=,)|\\b${NAMES}\\/|\\/${NAMES}\\b`, "g"), ""],
  [new RegExp(`\\b${P}(?: Build| Bot)?\\b`, "g"), "Krypton"],
  [new RegExp(`\\b${VENDOR}\\b`, "g"), "Krypton"],
];

const LEFTOVER = new RegExp(`\\b(?:${PRODUCT}|${VENDOR})\\b`);

/** Catalog text with the other product's name, and its install steps, replaced. */
export function kryptonRebrand(text: string): string {
  let out = text;
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
  return out;
}

/** True while text still names the other product or its vendor; tests and checks use it. */
export function kryptonRebrandLeftover(text: string): boolean {
  return LEFTOVER.test(text);
}

/**
 * A plugin install's stored preview (capability_installs.config) in Krypton wording. Installs made
 * before the rewrite on fetch keep the registry's words in the database; they are fixed on read so
 * no stored row has to change (owner 2026-11-03, the Stripe plugin's description).
 */
export function kryptonRebrandInstallConfig(config: unknown): Record<string, unknown> {
  const value = (config ?? {}) as Record<string, unknown>;
  const text = (field: unknown) => (typeof field === "string" ? kryptonRebrand(field) : field);
  return {
    ...value,
    ...("description" in value ? { description: text(value.description) } : {}),
    ...(Array.isArray(value.skills)
      ? {
          skills: value.skills.map((skill) =>
            skill && typeof skill === "object"
              ? {
                  ...skill,
                  description: text((skill as { description?: unknown }).description),
                  // The same fields the install-time rewrite covers (plugin-connectors).
                  ...("content" in skill
                    ? { content: text((skill as { content?: unknown }).content) }
                    : {}),
                }
              : skill,
          ),
        }
      : {}),
  };
}

/** A stored skill's text in Krypton wording when it came from a plugin; other skills unchanged. */
export function kryptonRebrandSkill<
  T extends { source: string; description: string; content: string },
>(skill: T): T {
  if (skill.source !== "plugin") return skill;
  return {
    ...skill,
    description: kryptonRebrand(skill.description),
    content: kryptonRebrand(skill.content),
  };
}
