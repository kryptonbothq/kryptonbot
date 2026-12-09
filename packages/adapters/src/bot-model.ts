// Added for the Krypton fork, October 2026: set_bot_model lets a bot choose the model and thinking
// level of the user's bots in this space, with the same catalog and credential checks as settings.
import type { ThinkingLevel } from "@krypton/contracts";
import { ThinkingLevelSchema } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { appliedModelRole, enabledModelCredential } from "@krypton/db";
import type { PiCatalogEntry } from "./runtime/pi/models/pi-models.js";
import { listPiCatalog } from "./runtime/pi/models/pi-models.js";

type CatalogEntry = Pick<PiCatalogEntry, "provider" | "id" | "thinkingLevels">;

export type BotModelState = {
  modelProvider: string | null;
  modelId: string | null;
  thinkingLevel: string | null;
};

const DEFAULT = "default";

/**
 * Pure part of set_bot_model: turn the tool arguments into the next model fields.
 * "default" clears a field back to the space default. A kept thinking level the new
 * model cannot use falls back to the default instead of failing a later run.
 */
export function planBotModelChange(
  args: { model?: unknown; provider?: unknown; thinking_level?: unknown },
  current: BotModelState,
  catalog: CatalogEntry[],
  connectedProviders: string[],
): { patch: BotModelState } | { error: string } {
  const model = typeof args.model === "string" ? args.model.trim() : "";
  const provider = typeof args.provider === "string" ? args.provider.trim() : "";
  const level = typeof args.thinking_level === "string" ? args.thinking_level.trim() : "";
  if (!model && !level) return { error: "Provide model, thinking_level, or both." };

  const next: BotModelState = {
    modelProvider: current.modelProvider,
    modelId: current.modelId,
    thinkingLevel: current.thinkingLevel,
  };
  let entry: CatalogEntry | undefined;
  if (model === DEFAULT) {
    next.modelProvider = null;
    next.modelId = null;
  } else if (model) {
    const matches = catalog.filter(
      (item) =>
        item.id === model &&
        connectedProviders.includes(item.provider) &&
        (!provider || item.provider === provider),
    );
    if (matches.length === 0) {
      const usable = catalog
        .filter((item) => connectedProviders.includes(item.provider))
        .map((item) => item.id);
      return {
        error: `Model ${model} is not available${provider ? ` from ${provider}` : ""}. Connected models include: ${usable.slice(0, 20).join(", ") || "none"}.`,
      };
    }
    if (matches.length > 1) {
      return {
        error: `Model ${model} is offered by ${matches.map((m) => m.provider).join(", ")}. Pass provider.`,
      };
    }
    entry = matches[0];
    next.modelProvider = entry?.provider ?? null;
    next.modelId = entry?.id ?? null;
  } else if (current.modelProvider && current.modelId) {
    entry = catalog.find(
      (item) => item.provider === current.modelProvider && item.id === current.modelId,
    );
  }

  const allowed = entry?.thinkingLevels;
  if (level === DEFAULT) {
    next.thinkingLevel = null;
  } else if (level) {
    const parsed = ThinkingLevelSchema.safeParse(level);
    if (!parsed.success) {
      return {
        error: `thinking_level must be one of: ${ThinkingLevelSchema.options.join(", ")}, default.`,
      };
    }
    if (allowed && !allowed.includes(parsed.data)) {
      return { error: `${next.modelId} supports thinking_level: ${allowed.join(", ")}.` };
    }
    next.thinkingLevel = parsed.data;
  } else if (
    allowed &&
    next.thinkingLevel &&
    !allowed.includes(next.thinkingLevel as ThinkingLevel)
  ) {
    next.thinkingLevel = null;
  }
  return { patch: next };
}

function describe(state: BotModelState): string {
  const model = state.modelId ? `${state.modelProvider}/${state.modelId}` : "space default";
  return `${model}, thinking ${state.thinkingLevel ?? "default"}`;
}

/**
 * set_bot_model. With no model or thinking_level it lists the team's settings and the
 * connected models. Targets are the user's active bots in this space only.
 */
export async function setBotModel(
  prisma: PrismaClient,
  scope: { spaceId: string; userId: string; botId: string },
  args: Record<string, unknown>,
): Promise<unknown> {
  const credentials = await prisma.userModelCredential.findMany({
    where: { userId: scope.userId, ...enabledModelCredential },
    select: { provider: true, label: true },
  });
  const connected = [...new Set(credentials.map((c) => c.provider))];
  const catalog = listPiCatalog();
  const select = {
    id: true,
    name: true,
    modelProvider: true,
    modelId: true,
    thinkingLevel: true,
  } as const;
  const active = { spaceId: scope.spaceId, userId: scope.userId, archivedAt: null };

  if (args.model === undefined && args.thinking_level === undefined) {
    const [bots, main] = await Promise.all([
      prisma.bot.findMany({ where: active, select, orderBy: { position: "asc" } }),
      appliedModelRole(prisma, scope, "main"),
    ]);
    const provider = (id: string) => catalog.find((item) => item.provider === id);
    const choice = (row: { provider: string; modelId: string; thinkingLevel?: string | null }) =>
      `${row.provider}/${row.modelId}, thinking ${row.thinkingLevel ?? "default"}`;
    return {
      bots: bots.map((b) => ({ botId: b.id, name: b.name, model: describe(b) })),
      // Read-only and secret-free: a connection is its provider, its label and how it is billed.
      connections: credentials.map((c) => ({
        provider: c.provider,
        providerName: provider(c.provider)?.providerName ?? c.provider,
        label: c.label,
        subscription: provider(c.provider)?.subscription ?? false,
      })),
      mainModel: main.primary ? choice(main.primary) : "deployment default",
      fallbacks: main.backups.map(choice),
      models: catalog
        .filter((item) => connected.includes(item.provider))
        .map((item) => ({
          provider: item.provider,
          model: item.id,
          thinkingLevels: item.thinkingLevels ?? [],
        })),
    };
  }

  const botId = typeof args.bot_id === "string" && args.bot_id ? args.bot_id : undefined;
  const name =
    typeof args.confirm_name === "string" && args.confirm_name ? args.confirm_name : undefined;
  const targets = await prisma.bot.findMany({
    where: { ...active, ...(botId ? { id: botId } : name ? { name } : { id: scope.botId }) },
    select,
    take: 2,
  });
  const target = targets[0];
  if (!target || targets.length > 1) {
    return {
      error: target
        ? "Two bots share that name. Pass bot_id."
        : "No active bot with that id or name.",
    };
  }
  const planned = planBotModelChange(args, target, catalog, connected);
  if ("error" in planned) return planned;
  await prisma.bot.update({ where: { id: target.id }, data: planned.patch });
  return {
    ok: true,
    botId: target.id,
    name: target.name,
    before: describe(target),
    after: describe(planned.patch),
  };
}
