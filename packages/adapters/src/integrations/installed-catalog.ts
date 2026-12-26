// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { AdapterContext, ConnectorTool } from "@krypton/adapter-kit";
import type { PrismaClient } from "@krypton/db";
import { allowedCapabilityInstallWhere, availableInSpace } from "@krypton/db";
import {
  catalogEntries,
  DIRECT_TOOL_LIMIT,
  deferredCatalogTools,
  lazyCatalogTools,
} from "../tools/lazy-tool-catalog.js";

export async function discoverInstalledTools(
  prisma: PrismaClient,
  context: AdapterContext,
  list: (installs: Awaited<ReturnType<typeof authorizedInstalls>>) => Promise<ConnectorTool[]>,
) {
  const installs = await authorizedInstalls(prisma, context);
  if (
    context.mcpDiscovery &&
    !context.pinnedWatch &&
    installs.some((install) => install.kind === "mcp")
  ) {
    return deferredCatalogTools(
      "installed",
      "installed",
      "API",
      context.mcpDiscovery === "resume" ? await list(installs) : undefined,
    );
  }
  const tools = await list(installs);
  if (tools.length <= DIRECT_TOOL_LIMIT) return tools;
  return lazyCatalogTools("installed", "installed", "API", catalogEntries(tools));
}

export async function authorizedInstalls(prisma: PrismaClient, context: AdapterContext) {
  return prisma.capabilityInstall.findMany({
    where: {
      ...availableInSpace(context),
      kind: { in: ["mcp", "api", "graphql"] },
      AND: [await allowedCapabilityInstallWhere(prisma, context.spaceId)],
    },
    orderBy: { createdAt: "asc" },
  });
}
