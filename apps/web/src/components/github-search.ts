// Added for the Krypton fork, November 2026: when Integrations lists the GitHub row.
import { GITHUB_CATALOG_ID } from "@krypton/contracts";

const GITHUB_TERMS = ["github", "git", "code", "repository", "repo", "developer"];

/** Does an Integrations search or category chip list the GitHub row? */
export const githubListed = (query: string, category: string | null) => {
  const needle = query.trim().toLowerCase();
  return (
    (!category || category === "code") &&
    (!needle || GITHUB_TERMS.some((term) => term.startsWith(needle) || needle.startsWith(term)))
  );
};

/** The plugin feed without its own "github" plugin: the GitHub row is the one GitHub entry. */
export const withoutGitHubPlugin = <T extends { name: string }>(entries: readonly T[]): T[] =>
  entries.filter((entry) => entry.name !== GITHUB_CATALOG_ID);
