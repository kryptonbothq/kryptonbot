// Krypton fork, October 2026: the Memories page. Every call stays inside the actor's Space and bots,
// and the memory provider's key never leaves the server.

import type {
  AdapterContext,
  SemanticMemoryBrowser,
  SemanticMemoryResponse,
  SemanticMemoryTarget,
} from "@krypton/adapter-kit";
import type { MemoryProviderResolver } from "@krypton/adapters";
import type {
  Actor,
  MemoryBrowseCounts,
  MemoryBrowsePage,
  MemoryBrowseTarget,
} from "@krypton/contracts";
import { IsolationError, type PrismaClient } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import { ORPCError } from "@orpc/server";

const PAGE_SIZE = 20;
const BROWSE_TIMEOUT_MS = 20_000;
/** One count request per bot; the page lists at most this many bots. */
const MAX_COUNTED_BOTS = 100;

export interface MemoryBrowseDeps {
  prisma: Pick<PrismaClient, "bot" | "spaceMember">;
  memoryProviders: MemoryProviderResolver;
}

function browseContext(actor: Actor): AdapterContext {
  return {
    operationId: "memory-browse",
    traceId: "memory-browse",
    spaceId: actor.spaceId,
    userId: actor.userId,
    signal: AbortSignal.timeout(BROWSE_TIMEOUT_MS),
  };
}

/** Shared memory reaches every bot in the Space, so only its owners open or change it. */
async function isSpaceOwner(deps: MemoryBrowseDeps, actor: Actor): Promise<boolean> {
  const member = await deps.prisma.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
    select: { role: true },
  });
  return member?.role.split(",").some((role) => role.trim() === "owner") ?? false;
}

async function authorize(
  deps: MemoryBrowseDeps,
  actor: Actor,
  target: MemoryBrowseTarget,
): Promise<SemanticMemoryTarget> {
  if (target.kind === "shared") {
    if (!(await isSpaceOwner(deps, actor))) throw new ORPCError("FORBIDDEN");
    return { kind: "shared" };
  }
  const bot = await deps.prisma.bot.findFirst({
    where: { id: target.botId, spaceId: actor.spaceId, userId: actor.userId, archivedAt: null },
    select: { id: true },
  });
  if (!bot) throw new IsolationError();
  return { kind: "bot", botId: bot.id };
}

async function browserFor(
  deps: MemoryBrowseDeps,
  actor: Actor,
): Promise<SemanticMemoryBrowser | null> {
  const configured = await deps.memoryProviders.resolve(actor.spaceId);
  return configured?.provider.browse ?? null;
}

async function requireBrowser(
  deps: MemoryBrowseDeps,
  actor: Actor,
): Promise<SemanticMemoryBrowser> {
  const browser = await browserFor(deps, actor);
  if (!browser) {
    throw new ORPCError("PRECONDITION_FAILED", {
      message: "Connect a memory provider that can list memories first.",
    });
  }
  return browser;
}

/** Provider errors can name internal hosts, so the browser gets a fixed message and the log the detail. */
function unwrap<T>(result: SemanticMemoryResponse<T>): T {
  if (result.ok) return result.value;
  if (result.error === "Memory not found.") {
    throw new ORPCError("NOT_FOUND", { message: "That memory is gone. Refresh the list." });
  }
  getLogger().warn("memory browse: provider call failed", { error: result.error });
  throw new ORPCError("BAD_GATEWAY", { message: "The memory provider did not answer. Try again." });
}

export async function memoryBrowseCounts(
  deps: MemoryBrowseDeps,
  actor: Actor,
): Promise<MemoryBrowseCounts> {
  const [browser, canOpenShared, bots] = await Promise.all([
    browserFor(deps, actor),
    isSpaceOwner(deps, actor),
    deps.prisma.bot.findMany({
      where: { spaceId: actor.spaceId, userId: actor.userId, archivedAt: null },
      select: { id: true, name: true },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      take: MAX_COUNTED_BOTS,
    }),
  ]);
  const context = browseContext(actor);
  // ponytail: parallel count per bot (capped at MAX_COUNTED_BOTS); batch them if that grows.
  const read = async (target: SemanticMemoryTarget) => {
    if (!browser) return null;
    const result = await browser.count(target, context);
    if (result.ok) return result.value;
    getLogger().warn("memory browse: count failed", { error: result.error });
    return null;
  };
  const [shared, ...counts] = await Promise.all([
    canOpenShared ? read({ kind: "shared" }) : Promise.resolve(null),
    ...bots.map((bot) => read({ kind: "bot", botId: bot.id })),
  ]);
  return {
    available: browser !== null,
    canOpenShared,
    shared: shared ?? null,
    bots: bots.map((bot, index) => ({
      botId: bot.id,
      name: bot.name,
      count: counts[index] ?? null,
    })),
  };
}

export async function memoryBrowseList(
  deps: MemoryBrowseDeps,
  actor: Actor,
  input: { target: MemoryBrowseTarget; page: number; query?: string },
): Promise<MemoryBrowsePage> {
  const target = await authorize(deps, actor, input.target);
  const browser = await requireBrowser(deps, actor);
  const query = input.query?.trim();
  return unwrap(
    await browser.list(
      { target, page: input.page, limit: PAGE_SIZE, ...(query ? { query } : {}) },
      browseContext(actor),
    ),
  );
}

export async function memoryBrowseChange(
  deps: MemoryBrowseDeps,
  actor: Actor,
  input:
    | { action: "add"; target: MemoryBrowseTarget; content: string }
    | { action: "update"; target: MemoryBrowseTarget; id: string; content: string }
    | { action: "remove"; target: MemoryBrowseTarget; id: string },
): Promise<{ ok: true }> {
  const target = await authorize(deps, actor, input.target);
  const browser = await requireBrowser(deps, actor);
  const context = browseContext(actor);
  if (input.action === "add") {
    unwrap(await browser.add({ target, content: input.content }, context));
  } else if (input.action === "update") {
    unwrap(await browser.update({ target, id: input.id, content: input.content }, context));
  } else {
    unwrap(await browser.remove({ target, id: input.id }, context));
  }
  return { ok: true };
}
