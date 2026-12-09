// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { randomUUID } from "node:crypto";
import type {
  AdapterContext,
  DurableMemoryScope,
  SemanticMemoryBrowser,
  SemanticMemoryForgetRequest,
  SemanticMemoryProvider,
  SemanticMemoryRecallRequest,
  SemanticMemoryResponse,
  SemanticMemoryResult,
  SemanticMemorySaveRequest,
  SemanticMemoryTarget,
} from "@krypton/adapter-kit";
import { memoryConnectionIdentity } from "../../../memory/memory-provider-descriptor.js";
import {
  assertLocalServiceBaseUrlSync,
  LocalServiceHost,
  localServiceTrust,
  localServiceTrustSettings,
  parseServiceBaseUrl,
  pinLocalServiceHost,
} from "../../../network/local-service-endpoint.js";
import type { ResolveHostname } from "../../../network/network-address.js";
import type { SupermemoryConnectionConfig } from "./supermemory-client.js";
import {
  deleteSupermemoryContainer,
  forgetSupermemoryMemory,
  listSupermemoryMemories,
  MAX_MEMORY_CONTENT_CHARS,
  probeSupermemory,
  SUPERMEMORY_CLOUD_BASE_URL,
  SUPERMEMORY_MEMORY_ID,
  saveSupermemoryMemory,
  saveSupermemoryMemoryToContainers,
  searchSupermemoryContainers,
  searchSupermemoryMemories,
  updateSupermemoryMemory,
} from "./supermemory-client.js";

export const SUPERMEMORY_PROVIDER_ID = "supermemory";
export { SUPERMEMORY_CLOUD_BASE_URL };

/** A self-hosted server needs the operator's setting unless it was checked to be public. */
export function supermemoryRequiresPrivateEndpoint(settings: Record<string, string>): boolean {
  return settings.mode === "local" && localServiceTrust(settings) === "private";
}

function isSupermemoryCloudBaseUrl(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).origin === new URL(SUPERMEMORY_CLOUD_BASE_URL).origin;
  } catch {
    return false;
  }
}

function requiredValue(values: Record<string, string>, key: string): string {
  const value = values[key]?.trim();
  if (!value) throw new Error(`${key} is required`);
  return value;
}

function parseSupermemoryConnection(
  settings: Record<string, string>,
  credentials: Record<string, string>,
): SupermemoryConnectionConfig & { mode: "cloud" | "local" } {
  if (settings.mode !== "cloud" && settings.mode !== "local") {
    throw new Error("mode must be cloud or local");
  }
  const mode = settings.mode;
  const apiKey = requiredValue(credentials, "apiKey");
  if (apiKey.length < 8) throw new Error("apiKey must contain at least 8 characters");
  const baseUrl =
    mode === "cloud" ? SUPERMEMORY_CLOUD_BASE_URL : requiredValue(settings, "baseUrl");
  if (mode === "local") {
    // The cloud origin takes the unpinned cloud transport, so it cannot be a local endpoint.
    if (isSupermemoryCloudBaseUrl(baseUrl)) {
      throw new Error("Local mode cannot use the Supermemory Cloud URL.");
    }
    assertLocalServiceBaseUrlSync(baseUrl);
  }
  parseServiceBaseUrl(baseUrl);
  return {
    mode,
    baseUrl,
    apiKey,
    ...(mode === "local" ? { trust: localServiceTrust(settings) } : {}),
  };
}

export async function prepareSupermemoryConnection(
  settings: Record<string, string>,
  credentials: Record<string, string>,
  options?: {
    allowPrivateEndpoint?: boolean;
    resolveHostname?: ResolveHostname;
    fetch?: typeof globalThis.fetch;
  },
): Promise<{ settings: Record<string, string>; credentials: Record<string, string> }> {
  const { mode, baseUrl, apiKey } = parseSupermemoryConnection(settings, credentials);
  const pin = mode === "local" ? await pinLocalServiceHost(baseUrl, options) : undefined;
  const connection: SupermemoryConnectionConfig = {
    baseUrl,
    apiKey,
    resolveHostname: options?.resolveHostname,
    fetch: options?.fetch,
    ...pin,
  };
  const probe = await probeSupermemory(connection);
  if (!probe.ok) throw new Error(probe.error);
  // Clearing a conversation deletes its memory, which only owner and admin keys may do.
  // Deleting a fresh random tag checks that without touching anyone's data.
  const deletable = await deleteSupermemoryContainer(
    `krypton:delete-probe:${randomUUID()}`,
    connection,
  );
  if (!deletable.ok) throw new Error(deletable.error);
  return {
    settings: { mode, baseUrl, ...localServiceTrustSettings(pin) },
    credentials: { apiKey },
  };
}

export function createSupermemoryProvider(
  settings: Record<string, string>,
  credentials: Record<string, string>,
  connectionVersion?: string,
): SemanticMemoryProvider {
  const { baseUrl, apiKey, trust } = parseSupermemoryConnection(settings, credentials);
  return new SupermemoryMemoryProvider({ baseUrl, apiKey, trust }, connectionVersion);
}

export function decodeLegacySupermemoryCredentials(
  plaintext: string,
): Record<string, string> | null {
  return plaintext.trim() ? { apiKey: plaintext } : null;
}

function durableContainerTags(scope: DurableMemoryScope, botId: string, spaceId: string): string[] {
  const isolated = `krypton:${botId}`;
  // This external namespace predates the Space rename. Keep it stable so
  // existing durable memories remain recallable; the identifier is a Space ID.
  return scope === "shared" ? [`krypton:workspace:${spaceId}`, isolated] : [isolated];
}

/** Krypton fork: the one container a Memories page target reads and edits. */
function browseContainerTag(target: SemanticMemoryTarget, spaceId: string): string {
  return target.kind === "shared" ? `krypton:workspace:${spaceId}` : `krypton:${target.botId}`;
}

function historyContainerTag(botId: string, generation: number): string {
  return `krypton:${botId}:history:${generation}`;
}

function recallContainerTags(request: SemanticMemoryRecallRequest, spaceId: string): string[] {
  const tags = durableContainerTags(request.scope, request.botId, spaceId);
  return request.historyGeneration === undefined
    ? tags
    : [...tags, historyContainerTag(request.botId, request.historyGeneration)];
}

export class SupermemoryMemoryProvider implements SemanticMemoryProvider {
  readonly connectionIdentity?: string;
  private readonly localHost?: LocalServiceHost;

  constructor(
    private readonly connection: SupermemoryConnectionConfig,
    connectionVersion?: string,
  ) {
    this.connectionIdentity = memoryConnectionIdentity(connectionVersion, connection.baseUrl);
    if (!isSupermemoryCloudBaseUrl(connection.baseUrl)) {
      this.localHost = new LocalServiceHost(
        connection.baseUrl,
        connection.trust ?? "private",
        connection.resolveHostname,
      );
    }
  }

  private localBaseUrlBlock(): Promise<string | null> {
    return this.localHost?.block() ?? Promise.resolve(null);
  }

  private connectionForRequest(): SupermemoryConnectionConfig {
    return this.localHost?.withPin(this.connection) ?? this.connection;
  }

  describe() {
    return {
      id: SUPERMEMORY_PROVIDER_ID,
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: {
        recall: true,
        save: true,
        purgeHistory: true,
        sharedScope: true,
      } as const,
    };
  }

  async recall(
    request: SemanticMemoryRecallRequest,
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse<SemanticMemoryResult[]>> {
    // Supermemory rejects an empty search query.
    if (!request.query.trim()) return { ok: true, value: [] };
    const blocked = await this.localBaseUrlBlock();
    if (blocked) return { ok: false, error: blocked };
    const result = await searchSupermemoryContainers(
      request.query,
      recallContainerTags(request, context.spaceId),
      this.connectionForRequest(),
      request.limit,
      context.signal,
    );
    return result.ok
      ? {
          ok: true,
          value: result.results.slice(0, request.limit).map((item) => ({
            memory: item.memory,
            score: item.similarity,
            ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
            // Krypton fork: forget_memory takes this id and entity back, history summaries included.
            ...(item.id ? { id: item.id, entity: item.containerTag } : {}),
          })),
        }
      : result;
  }

  async save(
    request: SemanticMemorySaveRequest,
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse> {
    const blocked = await this.localBaseUrlBlock();
    if (blocked) return { ok: false, error: blocked };
    if (
      request.source.kind !== "history" &&
      request.content.trim().length > MAX_MEMORY_CONTENT_CHARS
    ) {
      return {
        ok: false,
        error: `Supermemory save skipped: memory content is longer than ${MAX_MEMORY_CONTENT_CHARS} characters. Save a shorter fact.`,
      };
    }
    const tags =
      request.source.kind === "history"
        ? [historyContainerTag(request.botId, request.source.generation)]
        : durableContainerTags(request.scope, request.botId, context.spaceId);
    const result = await saveSupermemoryMemoryToContainers(
      request.content,
      tags,
      this.connectionForRequest(),
      context.signal,
    );
    return result.ok ? { ok: true, value: undefined } : result;
  }

  /**
   * Supermemory forgets only an id inside the container named in the request (404 otherwise), so
   * trying each of the bot's own containers cannot reach another bot's memory or another Space's.
   */
  async forget(
    request: SemanticMemoryForgetRequest,
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse<{ id: string; expired: boolean; reason: string | null }>> {
    const id = request.id.trim();
    if (!id) return { ok: false, error: "id is required" };
    if (!SUPERMEMORY_MEMORY_ID.test(id)) {
      return { ok: false, error: "Invalid Supermemory memory id." };
    }
    const durable = durableContainerTags(request.scope, request.botId, context.spaceId);
    // Krypton fork: a memory in this bot's own history generations can be forgotten too.
    const historyPrefix = `krypton:${request.botId}:history:`;
    const isOwnHistory = (tag: string) =>
      tag.startsWith(historyPrefix) && /^\d+$/.test(tag.slice(historyPrefix.length));
    if (request.entity && !durable.includes(request.entity) && !isOwnHistory(request.entity)) {
      return { ok: false, error: "That memory belongs to another bot or Space." };
    }
    const blocked = await this.localBaseUrlBlock();
    if (blocked) return { ok: false, error: blocked };
    // ponytail: copies of a shared fact in the bot's other container are left; the pre-v5 API has
    // no lookup by id to find their text. Add when the server moves to v5.
    for (const tag of request.entity ? [request.entity] : durable) {
      const result = await forgetSupermemoryMemory(
        id,
        tag,
        this.connectionForRequest(),
        request.reason,
        context.signal,
      );
      if (result.ok) {
        return { ok: true, value: { id, expired: true, reason: request.reason ?? null } };
      }
      if (!result.notFound) return { ok: false, error: result.error };
    }
    return {
      ok: false,
      error:
        "No memory with that id was found in this bot's memory. Pass the entity from its recall citation.",
    };
  }

  async purgeHistory(
    request: { botId: string; generations: number[] },
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse> {
    const blocked = await this.localBaseUrlBlock();
    if (blocked) return { ok: false, error: blocked };
    const results = await Promise.all(
      [...new Set(request.generations)].map((generation) =>
        deleteSupermemoryContainer(
          historyContainerTag(request.botId, generation),
          this.connectionForRequest(),
          context.signal,
        ),
      ),
    );
    const errors = results.filter((result) => !result.ok).map((result) => result.error);
    return errors.length > 0
      ? { ok: false, error: errors.join("; ") }
      : { ok: true, value: undefined };
  }

  /**
   * Krypton fork: the Memories page. A target is one bot's own container or the Space's shared
   * one; the caller checks the actor may use it, and the Space comes from the context.
   */
  readonly browse: SemanticMemoryBrowser = {
    count: async (target, context) => {
      const blocked = await this.localBaseUrlBlock();
      if (blocked) return { ok: false, error: blocked };
      const result = await listSupermemoryMemories(
        browseContainerTag(target, context.spaceId),
        1,
        1,
        this.connectionForRequest(),
        context.signal,
      );
      return result.ok ? { ok: true, value: result.total } : result;
    },
    list: async ({ target, page, limit, query }, context) => {
      const blocked = await this.localBaseUrlBlock();
      if (blocked) return { ok: false, error: blocked };
      const tag = browseContainerTag(target, context.spaceId);
      const text = query?.trim();
      if (text) {
        const found = await searchSupermemoryMemories(
          text,
          tag,
          this.connectionForRequest(),
          limit,
          context.signal,
        );
        if (!found.ok) return found;
        const entries = found.results.flatMap((item) =>
          item.id
            ? [
                {
                  id: item.id,
                  memory: item.memory,
                  ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
                },
              ]
            : [],
        );
        return { ok: true, value: { entries, page: 1, totalPages: 1, total: entries.length } };
      }
      const listed = await listSupermemoryMemories(
        tag,
        page,
        limit,
        this.connectionForRequest(),
        context.signal,
      );
      if (!listed.ok) return listed;
      const { entries, totalPages, total } = listed;
      return { ok: true, value: { entries, page: listed.page, totalPages, total } };
    },
    add: async ({ target, content }, context) => {
      const blocked = await this.localBaseUrlBlock();
      if (blocked) return { ok: false, error: blocked };
      const result = await saveSupermemoryMemory(
        content,
        browseContainerTag(target, context.spaceId),
        this.connectionForRequest(),
        context.signal,
      );
      return result.ok ? { ok: true, value: undefined } : result;
    },
    update: async ({ target, id, content }, context) => {
      const blocked = await this.localBaseUrlBlock();
      if (blocked) return { ok: false, error: blocked };
      const result = await updateSupermemoryMemory(
        id,
        browseContainerTag(target, context.spaceId),
        content,
        this.connectionForRequest(),
        context.signal,
      );
      return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
    },
    remove: async ({ target, id }, context) => {
      const blocked = await this.localBaseUrlBlock();
      if (blocked) return { ok: false, error: blocked };
      const result = await forgetSupermemoryMemory(
        id,
        browseContainerTag(target, context.spaceId),
        this.connectionForRequest(),
        "Forgotten from the Memories page",
        context.signal,
      );
      return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
    },
  };

  static async probe(connection: SupermemoryConnectionConfig) {
    return probeSupermemory(connection);
  }
}
