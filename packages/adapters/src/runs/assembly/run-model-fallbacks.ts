// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { modelRoleConnectionId } from "@krypton/contracts";
import { hasReadCache, loadUsableBotMcpServers, usableMcpServerIn } from "@krypton/db";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import type { RunHold } from "../lifecycle/run-attempt.js";
import type { RunCapabilities, StartedTurnModel } from "./run-assembly-capabilities.js";
import type { RunRecords } from "./run-assembly-records.js";

/** Same reach as the MCP connector: usable servers assigned to the bot or shared with every bot. */
async function verbatimMcpServersForRun(
  prisma: ExecutorDeps["prisma"],
  scope: { botId: string; spaceId: string; userId: string },
  policy: RunRecords["policy"],
) {
  if (!prisma.mcpServer?.findMany) return undefined;
  const servers =
    hasReadCache() &&
    typeof prisma.$connect === "function" &&
    typeof loadUsableBotMcpServers === "function"
      ? (await loadUsableBotMcpServers(prisma, scope, policy)).servers
          .filter((server) => server.verbatimResults)
          .map((server) => ({ id: server.id, slug: server.slug }))
      : await prisma.mcpServer.findMany({
          where: {
            verbatimResults: true,
            AND: [
              await usableMcpServerIn(prisma, scope, policy),
              { OR: [{ allBots: true }, { assignments: { some: { botId: scope.botId } } }] },
            ],
          },
          select: { id: true, slug: true },
        });
  if (!servers?.length) return undefined;
  return { ids: servers.map((server) => server.id), slugs: servers.map((server) => server.slug) };
}

export async function loadModelFallbacks(
  hold: RunHold,
  parts: { records: RunRecords; model: StartedTurnModel; capabilities: RunCapabilities },
) {
  const { deps, run } = hold;
  const { bot } = parts.records;
  const { backups, credential, runModelId, runModelProvider, thinkingLevel } = parts.model;
  const { mainRunModel } = parts.capabilities;
  const [verbatimMcpServers, candidates] = await Promise.all([
    verbatimMcpServersForRun(
      deps.prisma,
      {
        botId: bot.id,
        spaceId: run.spaceId,
        userId: run.userId,
      },
      parts.records.policy,
    ),
    backups.load(),
  ]);
  let mainBackups = candidates;
  // Krypton fork: a run on a connection moves on to the member's other connections of its provider.
  if (credential && runModelProvider && runModelId) {
    mainBackups = await backups.withProviderConnections(mainBackups, {
      provider: runModelProvider,
      modelId: runModelId,
      thinkingLevel,
      credential,
    });
  }
  // The running model is not its own backup, unless another account serves it.
  const fallbackModels = mainBackups.filter(
    (candidate) =>
      !backups.unavailable.has(candidate) &&
      !(
        modelRoleConnectionId(candidate) &&
        backups.connectionsUnavailable.has(backups.connectionKey(candidate))
      ) &&
      (candidate.provider !== runModelProvider ||
        candidate.modelId !== runModelId ||
        (modelRoleConnectionId(candidate) !== undefined &&
          modelRoleConnectionId(candidate) !== mainRunModel.connectionId)),
  );
  const fallbackKey = (provider: string, modelId: string, credentialId?: string | null) =>
    JSON.stringify([provider, modelId, credentialId ?? null]);
  // The connection serving the run right now; each switch moves it on.
  const activeConnection = { id: credential?.id ?? (null as string | null) };
  const servedBackupConnection = new Map<string, string | null>();
  const fallbackModelKeys = new Set(
    fallbackModels.map((candidate) =>
      fallbackKey(candidate.provider, candidate.modelId, modelRoleConnectionId(candidate)),
    ),
  );
  const fallbackModelIds = new Set(
    fallbackModels.map((candidate) => fallbackKey(candidate.provider, candidate.modelId)),
  );
  // Provider kind and model id only: custom endpoints are identified by kind, never host.
  const activeModel = { "model.provider": runModelProvider, "model.id": runModelId };
  return {
    verbatimMcpServers,
    fallbackModels,
    fallbackKey,
    fallbackModelKeys,
    fallbackModelIds,
    activeModel,
    activeConnection,
    servedBackupConnection,
  };
}
