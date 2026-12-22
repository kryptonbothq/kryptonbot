// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { buildSkillMd } from "@krypton/core";
import { GITHUB_SKILLS } from "../github-skills.js";
import { SKILLS as LIMRUN_SKILLS } from "../krypton-skills/limrun.js";
import { SKILLS as MAILBUX_SKILLS } from "../krypton-skills/mailbux.js";
import { SKILLS as MAILBUX_MANAGEMENT_SKILLS } from "../krypton-skills/mailbux-management.js";
import { SKILLS as WOOCOMMERCE_SKILLS } from "../krypton-skills/woocommerce.js";

// ponytail: no Krypton docs site yet, so no docs-answering skill and no docs URLs are trusted for web_fetch.
// Kept under this name only so run-tool-gate.ts keeps compiling; rename both together when a docs site exists.
export const KRYPTON_DOCS_URLS: string[] = [];

/**
 * Built-in Agent Skills (SKILL.md recipes) available to every user.
 * Only generic how-tos; no account-specific content.
 * Descriptions show in the / picker (truncated at 72) and inject every turn in the skills catalog.
 */
const SKILLS: Array<{ name: string; description: string; body: string }> = [
  {
    name: "Grill Me",
    description: "Interview me relentlessly about a plan or design until we align.",
    body: `Interview the user relentlessly about every aspect of their plan or design until you reach a shared understanding. Walk down each branch of the decision tree, resolving dependencies between decisions one by one. For each question, provide your recommended answer.

Ask one question at a time.

If a question can be answered by exploring the codebase or available context, explore it instead of asking.`,
  },
];

/** Krypton fork: app skills say which Integrations app they need, since every user sees them. */
const needs = (
  app: string,
  skills: readonly { name: string; description: string; body: string }[],
) =>
  skills.map((skill) => ({
    ...skill,
    body: `Needs ${app} connected in Integrations. If its tools are missing, say so and ask the user to connect it there first.

${skill.body}`,
  }));

export const BUILTIN_AGENT_SKILLS: Array<{
  name: string;
  description: string;
  content: string;
}> = [
  ...SKILLS,
  ...GITHUB_SKILLS,
  ...needs("Mailbux", MAILBUX_SKILLS),
  ...needs("the Mailbux Management API", MAILBUX_MANAGEMENT_SKILLS),
  ...needs("Limrun", LIMRUN_SKILLS),
  ...needs("WooCommerce", WOOCOMMERCE_SKILLS),
].map(({ name, description, body }) => ({
  name,
  description,
  content: buildSkillMd({ name, description, body }),
}));
