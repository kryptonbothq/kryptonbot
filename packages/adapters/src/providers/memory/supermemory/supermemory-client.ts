// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Krypton fork: every call stays on the pre-v5 REST API (/v3, /v4). Krypton's production
// Supermemory server predates the v5 /ns and /namespaces endpoints, and the built-in memory gate
// (infra/memory/gate/gate.mjs) only proxies /v3 and /v4 paths.
import {
  cancelResponseBody,
  deadlineSignal,
  ResponseTooLargeError,
  sliceWellFormed,
} from "@krypton/core";
import type { MemoryHttpResult } from "../../../memory/memory-http.js";
import { memoryHttpRequest } from "../../../memory/memory-http.js";
import type { LocalServiceConnection } from "../../../network/local-service-endpoint.js";
import { fetchLocalService, parseServiceBaseUrl } from "../../../network/local-service-endpoint.js";

const SUPERMEMORY_TIMEOUT_MS = 15_000;
export const SUPERMEMORY_CLOUD_BASE_URL = "https://api.supermemory.ai";

/** How many recalled memories a search asks for, and the most that are ever injected into a run. */
export const MAX_RECALLED_MEMORIES = 5;

/** Supermemory rejects memory content longer than this. */
export const MAX_MEMORY_CONTENT_CHARS = 10_000;

export interface SupermemoryResult {
  memory: string;
  similarity: number;
  updatedAt?: string;
  /** Krypton fork: memory id and container, so a bot can forget a fact it recalled. */
  id?: string;
  /** The container the memory was found in. */
  containerTag: string;
}

export type SupermemoryForgetResponse =
  | { ok: true; id: string }
  | { ok: false; error: string; notFound?: true };

/** Memory ids are short opaque tokens such as `mem_abc123`. */
export const SUPERMEMORY_MEMORY_ID = /^[A-Za-z0-9_-]{1,128}$/;

export type SupermemorySearchResponse =
  | { ok: true; results: SupermemoryResult[] }
  | { ok: false; error: string };

export type SupermemorySaveResponse = { ok: true } | { ok: false; error: string };
export type SupermemoryProbeResponse = { ok: true } | { ok: false; error: string };

export interface SupermemoryConnectionConfig extends LocalServiceConnection {
  apiKey: string;
}

/** `path` may end in a query string. */
function requestUrl(baseUrl: string, path: string): string {
  const url = parseServiceBaseUrl(baseUrl);
  const [pathname = "", search = ""] = path.split("?");
  let base = url.pathname;
  while (base.endsWith("/")) base = base.slice(0, -1);
  url.pathname = `${base}${pathname}`;
  url.search = search;
  return url.href;
}

function isSupermemoryCloud(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).origin === new URL(SUPERMEMORY_CLOUD_BASE_URL).origin;
  } catch {
    return false;
  }
}

function supermemoryFetch(config: SupermemoryConnectionConfig) {
  return (target: string, init: RequestInit) =>
    isSupermemoryCloud(config.baseUrl)
      ? (config.fetch ?? fetch)(target, init)
      : fetchLocalService(config, target, init);
}

async function supermemoryRequest(
  config: SupermemoryConnectionConfig,
  method: "GET" | "POST" | "DELETE",
  path: string,
  options: { body?: unknown; signal?: AbortSignal; readJson?: boolean } = {},
): Promise<MemoryHttpResult> {
  let url: string;
  try {
    url = requestUrl(config.baseUrl, path);
  } catch (error) {
    return { ok: false, read: false, error };
  }
  return memoryHttpRequest({
    url,
    method,
    apiKey: config.apiKey,
    timeoutMs: SUPERMEMORY_TIMEOUT_MS,
    service: "Supermemory",
    ...options,
    fetch: supermemoryFetch(config),
  });
}

/**
 * Krypton fork: the Memories page edits a memory with PATCH, which memoryHttpRequest does not
 * send. Same bounds: the timeout and the caller's signal cancel it, redirects fail, the reply is
 * released unread, and every failure comes back as a value.
 */
async function supermemoryPatch(
  config: SupermemoryConnectionConfig,
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<MemoryHttpResult> {
  try {
    const response = await supermemoryFetch(config)(requestUrl(config.baseUrl, path), {
      method: "PATCH",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: deadlineSignal(SUPERMEMORY_TIMEOUT_MS, signal),
    });
    cancelResponseBody(response);
    return response.ok
      ? { ok: true, status: response.status, data: undefined }
      : { ok: false, status: response.status };
  } catch (error) {
    return { ok: false, read: false, error };
  }
}

function boundedRecallLimit(limit: number): number {
  return Math.min(Math.max(1, Math.floor(limit)), MAX_RECALLED_MEMORIES);
}

function unreachableError(error: unknown): string {
  return `Supermemory is unreachable: ${error instanceof Error ? error.message : String(error)}`;
}

/** A refused request or a reply that never arrived; a reply too large to read says so. */
function requestError(result: Extract<MemoryHttpResult, { ok: false }>, action: string): string {
  if (result.status !== undefined) return `Supermemory ${action} failed: ${result.status}`;
  return result.error instanceof ResponseTooLargeError
    ? result.error.message
    : unreachableError(result.error);
}

function parseSearchResults(data: unknown, containerTag: string): SupermemoryResult[] {
  if (!data || typeof data !== "object") return [];
  const results = (data as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];
  const parsed: SupermemoryResult[] = [];
  for (const item of results) {
    if (!item || typeof item !== "object") continue;
    const row = item as {
      id?: unknown;
      memory?: unknown;
      chunk?: unknown;
      similarity?: unknown;
      system?: { updatedAt?: unknown } | null;
      updatedAt?: unknown;
    };
    const text =
      typeof row.memory === "string" ? row.memory : typeof row.chunk === "string" ? row.chunk : "";
    const memory = sliceWellFormed(text.trim(), MAX_MEMORY_CONTENT_CHARS);
    if (!memory) continue;
    const updatedAt = row.updatedAt ?? row.system?.updatedAt;
    parsed.push({
      memory,
      similarity: typeof row.similarity === "number" ? row.similarity : 0,
      ...(typeof updatedAt === "string" ? { updatedAt } : {}),
      ...(typeof row.id === "string" && SUPERMEMORY_MEMORY_ID.test(row.id) ? { id: row.id } : {}),
      containerTag,
    });
  }
  return parsed;
}

export async function searchSupermemory(
  query: string,
  containerTag: string,
  config: SupermemoryConnectionConfig,
  limit = MAX_RECALLED_MEMORIES,
  signal?: AbortSignal,
): Promise<SupermemorySearchResponse> {
  const result = await supermemoryRequest(config, "POST", "/v4/search", {
    body: {
      q: query,
      containerTag,
      searchMode: "memories",
      limit: boundedRecallLimit(limit),
    },
    signal,
    readJson: true,
  });
  return result.ok
    ? { ok: true, results: parseSearchResults(result.data, containerTag) }
    : { ok: false, error: requestError(result, "search") };
}

export async function searchSupermemoryContainers(
  query: string,
  containerTags: string[],
  config: SupermemoryConnectionConfig,
  limit = MAX_RECALLED_MEMORIES,
  signal?: AbortSignal,
): Promise<SupermemorySearchResponse> {
  const boundedLimit = boundedRecallLimit(limit);
  const responses = await Promise.all(
    containerTags.map((containerTag) =>
      searchSupermemory(query, containerTag, config, boundedLimit, signal),
    ),
  );
  const successful = responses.filter(
    (response): response is Extract<SupermemorySearchResponse, { ok: true }> => response.ok,
  );
  if (successful.length === 0) {
    return {
      ok: false,
      error: responses
        .filter(
          (response): response is Extract<SupermemorySearchResponse, { ok: false }> => !response.ok,
        )
        .map((response) => response.error)
        .join("; "),
    };
  }
  const byMemory = new Map<string, SupermemoryResult>();
  for (const result of successful.flatMap((response) => response.results)) {
    const existing = byMemory.get(result.memory);
    if (!existing) {
      byMemory.set(result.memory, result);
      continue;
    }
    // Rank by the best copy, but keep a copy with an id so the fact can still be forgotten.
    const cited = existing.id || !result.id ? existing : result;
    byMemory.set(result.memory, {
      ...cited,
      similarity: Math.max(existing.similarity, result.similarity),
    });
  }
  return {
    ok: true,
    results: [...byMemory.values()]
      .sort((left, right) => right.similarity - left.similarity)
      .slice(0, boundedLimit),
  };
}

export const SUPERMEMORY_DELETE_FORBIDDEN_ERROR =
  "Supermemory needs an owner or admin API key to delete memory from cleared conversations.";

/**
 * Deletes every memory in a container, e.g. after the conversation they summarize is cleared.
 * A missing container has nothing to delete.
 */
export async function deleteSupermemoryContainer(
  containerTag: string,
  config: SupermemoryConnectionConfig,
  signal?: AbortSignal,
): Promise<SupermemorySaveResponse> {
  const result = await supermemoryRequest(
    config,
    "DELETE",
    `/v3/container-tags/${encodeURIComponent(containerTag)}`,
    { signal },
  );
  if (result.ok || result.status === 404) return { ok: true };
  if (result.status === 403) return { ok: false, error: SUPERMEMORY_DELETE_FORBIDDEN_ERROR };
  return { ok: false, error: requestError(result, "container delete") };
}

/**
 * Krypton fork: forgets one memory by id. Supermemory soft-deletes it (kept, marked forgotten) and
 * answers 404 when the id is not in that container, so a caller can never reach another's memory.
 */
export async function forgetSupermemoryMemory(
  id: string,
  containerTag: string,
  config: SupermemoryConnectionConfig,
  reason?: string,
  signal?: AbortSignal,
): Promise<SupermemoryForgetResponse> {
  const result = await supermemoryRequest(config, "DELETE", "/v4/memories", {
    body: { id, containerTag, ...(reason ? { reason } : {}) },
    signal,
  });
  if (result.ok) return { ok: true, id };
  if (result.status === 404) return { ok: false, notFound: true, error: "Memory not found." };
  return { ok: false, error: requestError(result, "forget") };
}

export async function saveSupermemoryMemory(
  content: string,
  containerTag: string,
  config: SupermemoryConnectionConfig,
  signal?: AbortSignal,
): Promise<SupermemorySaveResponse> {
  const memory = sliceWellFormed(content.trim(), MAX_MEMORY_CONTENT_CHARS);
  if (!memory) {
    return { ok: false, error: "Supermemory save skipped: memory content is empty." };
  }
  const result = await supermemoryRequest(config, "POST", "/v4/memories", {
    body: { containerTag, memories: [{ content: memory, isStatic: false }] },
    signal,
  });
  return result.ok ? { ok: true } : { ok: false, error: requestError(result, "save") };
}

export async function saveSupermemoryMemoryToContainers(
  content: string,
  containerTags: string[],
  config: SupermemoryConnectionConfig,
  signal?: AbortSignal,
): Promise<SupermemorySaveResponse> {
  const results = await Promise.all(
    containerTags.map(async (containerTag) => ({
      containerTag,
      result: await saveSupermemoryMemory(content, containerTag, config, signal),
    })),
  );
  const failures = results.filter(
    (entry): entry is { containerTag: string; result: { ok: false; error: string } } =>
      !entry.result.ok,
  );
  return failures.length === 0
    ? { ok: true }
    : {
        ok: false,
        error: failures
          .map(({ containerTag, result }) => `${containerTag}: ${result.error}`)
          .join("; "),
      };
}

export async function probeSupermemory(
  config: SupermemoryConnectionConfig,
): Promise<SupermemoryProbeResponse> {
  const result = await supermemoryRequest(config, "GET", "/v3/container-tags/list");
  if (result.ok) return { ok: true };
  return {
    ok: false,
    error:
      result.status === undefined
        ? unreachableError(result.error)
        : `Supermemory rejected the connection: ${result.status}`,
  };
}

// Krypton fork: the Memories page lists, searches and edits the memories in one container.

/** Most memories one Memories page request returns; keeps a page well under the response cap. */
export const MAX_BROWSE_MEMORIES = 20;

export interface SupermemoryEntry {
  id: string;
  memory: string;
  createdAt?: string;
  updatedAt?: string;
}

export type SupermemoryListResponse =
  | { ok: true; entries: SupermemoryEntry[]; page: number; totalPages: number; total: number }
  | { ok: false; error: string };

function boundedBrowseLimit(limit: number): number {
  return Math.min(Math.max(1, Math.floor(limit)), MAX_BROWSE_MEMORIES);
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function parseEntries(data: unknown): SupermemoryEntry[] {
  const rows = (data as { memoryEntries?: unknown } | null)?.memoryEntries;
  if (!Array.isArray(rows)) return [];
  const entries: SupermemoryEntry[] = [];
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    // Old versions and forgotten memories are never recalled, so they are not listed either.
    if (row.isForgotten === true || row.isLatest === false) continue;
    if (typeof row.id !== "string" || !row.id || typeof row.memory !== "string") continue;
    entries.push({
      id: row.id,
      memory: row.memory.slice(0, MAX_MEMORY_CONTENT_CHARS),
      ...(typeof row.createdAt === "string" ? { createdAt: row.createdAt } : {}),
      ...(typeof row.updatedAt === "string" ? { updatedAt: row.updatedAt } : {}),
    });
  }
  return entries;
}

/** One page of a container's memories, most recently updated first. */
export async function listSupermemoryMemories(
  containerTag: string,
  page: number,
  limit: number,
  config: SupermemoryConnectionConfig,
  signal?: AbortSignal,
): Promise<SupermemoryListResponse> {
  const result = await supermemoryRequest(config, "POST", "/v4/memories/list", {
    body: {
      containerTags: [containerTag],
      page: Math.max(1, Math.floor(page)),
      limit: boundedBrowseLimit(limit),
      sort: "updatedAt",
      order: "desc",
    },
    signal,
    readJson: true,
  });
  if (!result.ok) return { ok: false, error: requestError(result, "list") };
  const pagination = (result.data as { pagination?: Record<string, unknown> } | null)?.pagination;
  return {
    ok: true,
    entries: parseEntries(result.data),
    page: Math.max(1, count(pagination?.currentPage)),
    totalPages: count(pagination?.totalPages),
    total: count(pagination?.totalItems),
  };
}

/** Best matches for a query in one container, up to a page of them. */
export async function searchSupermemoryMemories(
  query: string,
  containerTag: string,
  config: SupermemoryConnectionConfig,
  limit = MAX_BROWSE_MEMORIES,
  signal?: AbortSignal,
): Promise<SupermemorySearchResponse> {
  const result = await supermemoryRequest(config, "POST", "/v4/search", {
    body: { q: query, containerTag, searchMode: "memories", limit: boundedBrowseLimit(limit) },
    signal,
    readJson: true,
  });
  return result.ok
    ? { ok: true, results: parseSearchResults(result.data, containerTag) }
    : { ok: false, error: requestError(result, "search") };
}

/** Replaces a memory's text. Supermemory keeps the old text as an earlier version. */
export async function updateSupermemoryMemory(
  id: string,
  containerTag: string,
  content: string,
  config: SupermemoryConnectionConfig,
  signal?: AbortSignal,
): Promise<SupermemoryForgetResponse> {
  const newContent = content.trim().slice(0, MAX_MEMORY_CONTENT_CHARS);
  if (!newContent) return { ok: false, error: "Memory content is empty." };
  const body = { id, containerTag, newContent };
  const result = await supermemoryPatch(config, "/v4/memories", body, signal);
  if (result.ok) return { ok: true, id };
  if (result.status === 404) return { ok: false, notFound: true, error: "Memory not found." };
  return { ok: false, error: requestError(result, "update") };
}
