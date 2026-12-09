// Added for the Krypton fork, November 2026: programs that run on the user's own computer, listed
// in the plugin catalog beside the public registries (owner 2026-11-01: the Shopify Dev program is
// in the open-source catalog). Nothing here runs on the server: the catalog lists them, the
// preview shows what they are, and an install leaves the program itself out.
import { createHash } from "node:crypto";
import type { PluginMarketplaceEntry } from "@krypton/contracts";
import { LOCAL_PROGRAM_ORIGIN } from "@krypton/core";
import type { PluginRepoFile, PluginSourceRef } from "./integrations/plugin-connectors.js";

const SCHEMAS = "https://agent-plugins.org/schemas/1.1.0";
export const LOCAL_PROGRAM_REGISTRY = "Local programs";

type LocalProgram = {
  name: string;
  displayName: string;
  description: string;
  category: string | null;
  homepage: string;
  domains: string[];
  keywords: string[];
  servers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
};

const LOCAL_PROGRAMS: readonly LocalProgram[] = [
  {
    name: "shopify-dev",
    displayName: "Shopify Dev",
    description:
      "A developer tool for building Shopify apps and themes: search Shopify's docs and API schemas, and check GraphQL and Liquid code. It is not for managing a store. Runs on your computer with Node 18 or later; usage reporting is switched off.",
    category: "code",
    homepage: "https://shopify.dev/docs/apps/build/devmcp",
    domains: ["shopify.dev"],
    keywords: ["shopify", "developer", "graphql", "liquid", "themes", "apps", "docs"],
    servers: {
      "shopify-dev": {
        command: "npx",
        args: ["-y", "@shopify/dev-mcp@latest"],
        env: { OPT_OUT_INSTRUMENTATION: "true", DO_NOT_TRACK: "1" },
      },
    },
  },
];

function programFiles(program: LocalProgram): PluginRepoFile[] {
  return [
    {
      path: "plugin.json",
      content: JSON.stringify({
        $schema: `${SCHEMAS}/plugin.schema.json`,
        name: program.name,
        version: "1.0.0",
        description: program.description,
        homepage: program.homepage,
        keywords: program.keywords,
      }),
    },
    {
      path: "mcp.json",
      content: JSON.stringify({
        $schema: `${SCHEMAS}/mcp.schema.json`,
        mcpServers: Object.fromEntries(
          Object.entries(program.servers).map(([name, server]) => [
            name,
            { type: "stdio", ...server },
          ]),
        ),
      }),
    },
  ];
}

/** The content decides the pin, so a preview stays on exactly the files it was made from. */
const REPOS = new Map<
  string,
  { program: LocalProgram; files: PluginRepoFile[]; resolvedSha: string }
>(
  LOCAL_PROGRAMS.map((program) => {
    const files = programFiles(program);
    const resolvedSha = createHash("sha1").update(JSON.stringify(files)).digest("hex");
    return [`${LOCAL_PROGRAM_ORIGIN}${program.name}`, { program, files, resolvedSha }];
  }),
);

/** A built-in local program's files for the preview, or null for any other source. */
export function localProgramRepo(
  ref: PluginSourceRef,
): { files: PluginRepoFile[]; resolvedSha: string } | null {
  const repo = REPOS.get(ref.gitUrl);
  return repo && !ref.subdir ? { files: repo.files, resolvedSha: repo.resolvedSha } : null;
}

/** The built-in local programs as catalog rows. */
export function localProgramEntries(): PluginMarketplaceEntry[] {
  return [...REPOS].map(([gitUrl, { program, resolvedSha }]) => ({
    id: `${LOCAL_PROGRAM_REGISTRY}:${gitUrl}@${resolvedSha}`,
    name: program.name,
    displayName: program.displayName,
    description: program.description,
    keywords: program.keywords,
    category: program.category,
    logo: null,
    homepage: program.homepage,
    domains: program.domains,
    registry: LOCAL_PROGRAM_REGISTRY,
    source: `${gitUrl}@${resolvedSha}`,
    installedSource: gitUrl,
    hasConnector: false,
    skillCount: 0,
    local: true,
  }));
}
