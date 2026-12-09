// Modified for the Krypton fork, October 2026: built-in Supermemory deployment default.
// memory-gate is the only way into the built-in Supermemory server from outside the VM. Every
// request must carry the server's generated key as a Bearer token, checked here before anything
// reaches Supermemory: v0.0.8 trusts requests whose Host is localhost and its welcome page shows
// the key. It serves the REST API (/v3, /v4) and a stateless MCP endpoint (/mcp) for Claude and
// other agents. Dependency-free so it runs on the pinned app image's Node.
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const UPSTREAM_TIMEOUT_MS = 60_000;
const TAG_PATTERN = /^[A-Za-z0-9_:-]{1,100}$/;
// Where memory_add saves by default. Set MEMORY_DEFAULT_CONTAINER to the owner's
// krypton:workspace:<spaceId> so bots with Shared memory recall what outside agents save.
const OWNER_TAG = TAG_PATTERN.test(process.env.MEMORY_DEFAULT_CONTAINER ?? "")
  ? process.env.MEMORY_DEFAULT_CONTAINER
  : "krypton:owner";
const MAX_SEARCH_CONTAINERS = 50;
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const PROXY_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
// Same origin as the Krypton app, so nothing served here may run script or be framed.
const BASE_HEADERS = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  "x-content-type-options": "nosniff",
};

const TOOLS = [
  {
    name: "memory_search",
    description:
      "Search the Krypton memory server by meaning. Without containerTag it searches every memory: " +
      `the owner's (${OWNER_TAG}), each bot's (krypton:<botId>) and each space's shared memory ` +
      "(krypton:workspace:<spaceId>).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 1000, description: "What to look for." },
        containerTag: {
          type: "string",
          pattern: TAG_PATTERN.source,
          description: `Search only this container, e.g. ${OWNER_TAG}.`,
        },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "memory_add",
    description:
      "Save a durable fact to the Krypton memory server. Bots recall facts saved to their own " +
      "container (krypton:<botId>) or their space's (krypton:workspace:<spaceId>).",
    inputSchema: {
      type: "object",
      properties: {
        content: {
          type: "string",
          minLength: 1,
          maxLength: 20000,
          description: "One self-contained fact to remember.",
        },
        containerTag: {
          type: "string",
          pattern: TAG_PATTERN.source,
          description: `Where to save it. Defaults to ${OWNER_TAG}.`,
        },
      },
      required: ["content"],
      additionalProperties: false,
    },
  },
  {
    name: "memory_stats",
    description:
      "Count the memories: every container with its memory and document count and last " +
      "activity, plus the totals.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "memory_list",
    description:
      "List the current memories in one container, newest first, with their ids, versions and " +
      "dates. Pages through large containers.",
    inputSchema: {
      type: "object",
      properties: {
        containerTag: {
          type: "string",
          pattern: TAG_PATTERN.source,
          description: `Defaults to ${OWNER_TAG}. memory_stats lists every container.`,
        },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        page: { type: "integer", minimum: 1, default: 1 },
        sort: { type: "string", enum: ["updatedAt", "createdAt"], default: "updatedAt" },
        order: { type: "string", enum: ["desc", "asc"], default: "desc" },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "memory_update",
    description:
      "Replace a memory's text. Supermemory keeps the old text as an earlier version and links " +
      "the new one to it. Take id and containerTag from memory_search or memory_list.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", minLength: 1, maxLength: 200 },
        containerTag: { type: "string", pattern: TAG_PATTERN.source },
        content: { type: "string", minLength: 1, maxLength: 20000, description: "The new text." },
      },
      required: ["id", "containerTag", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "memory_forget",
    description:
      "Forget an outdated or wrong memory. Supermemory soft-deletes it: it stops appearing in " +
      "search and lists but is kept, marked forgotten. Take id and containerTag from " +
      "memory_search or memory_list.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", minLength: 1, maxLength: 200 },
        containerTag: { type: "string", pattern: TAG_PATTERN.source },
        reason: { type: "string", maxLength: 500 },
      },
      required: ["id", "containerTag"],
      additionalProperties: false,
    },
    annotations: { destructiveHint: true },
  },
];

const text = (value) => (typeof value === "string" ? value.trim() : "");
const failed = (result) => toolText(`Memory server returned ${result.status}.`, true);

async function memoryStats(upstreamCall) {
  const listed = await upstreamCall("/v3/container-tags/list");
  if (!listed.ok) return failed(listed);
  const containers = (Array.isArray(listed.body) ? listed.body : []).map((row) => ({
    containerTag: row?.containerTag,
    memories: Number(row?.memoryCount ?? 0),
    documents: Number(row?.documentCount ?? 0),
    lastActivityAt: row?.lastActivityAt ?? row?.updatedAt ?? null,
  }));
  const total = (key) => containers.reduce((sum, row) => sum + row[key], 0);
  return toolText(
    JSON.stringify(
      {
        totals: {
          containers: containers.length,
          memories: total("memories"),
          documents: total("documents"),
        },
        containers,
      },
      null,
      2,
    ),
  );
}

async function memoryList(args, upstreamCall) {
  const limit = args.limit ?? 20;
  const page = args.page ?? 1;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return toolText("limit must be an integer from 1 to 100.", true);
  }
  if (!Number.isInteger(page) || page < 1) return toolText("page must be 1 or more.", true);
  const sort = args.sort === "createdAt" ? "createdAt" : "updatedAt";
  const order = args.order === "asc" ? "asc" : "desc";
  const containerTag = args.containerTag ?? OWNER_TAG;
  const result = await upstreamCall("/v4/memories/list", {
    containerTags: [containerTag],
    limit,
    page,
    sort,
    order,
  });
  if (!result.ok) return failed(result);
  const memories = (result.body?.memoryEntries ?? []).map((entry) => ({
    id: entry.id,
    memory: entry.memory,
    version: entry.version,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  }));
  return toolText(
    JSON.stringify(
      { containerTag, pagination: result.body?.pagination ?? null, memories },
      null,
      2,
    ),
  );
}

async function memoryChange(name, args, upstreamCall) {
  const id = text(args.id);
  if (!id || id.length > 200) return toolText("id must be 1 to 200 characters.", true);
  if (!args.containerTag) return toolText("containerTag is required.", true);
  if (name === "memory_update") {
    const content = text(args.content);
    if (!content || content.length > 20000) {
      return toolText("content must be 1 to 20000 characters.", true);
    }
    const result = await upstreamCall(
      "/v4/memories",
      { id, containerTag: args.containerTag, newContent: content },
      "PATCH",
    );
    if (result.status === 404) return toolText(`No memory ${id} in ${args.containerTag}.`, true);
    if (!result.ok) return failed(result);
    return toolText(
      `Updated. The new version is ${result.body?.id} (version ${result.body?.version}).`,
    );
  }
  const reason = text(args.reason).slice(0, 500);
  const result = await upstreamCall(
    "/v4/memories",
    { id, containerTag: args.containerTag, ...(reason ? { reason } : {}) },
    "DELETE",
  );
  if (result.status === 404) return toolText(`No memory ${id} in ${args.containerTag}.`, true);
  return result.ok ? toolText(`Forgot ${id}.`) : failed(result);
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const digest = (value) => createHash("sha256").update(value).digest();

export function bearerMatches(header, key) {
  const match = /^Bearer (\S+)$/.exec(header ?? "");
  return Boolean(match && key) && timingSafeEqual(digest(match[1]), digest(key));
}

/** Reads the key once it exists; Supermemory writes it on first boot. */
export function keyReader(path) {
  let key = "";
  return () => {
    if (!key) {
      try {
        const value = readFileSync(path, "utf8").trim();
        key = value.length >= 8 ? value : "";
      } catch {
        key = "";
      }
    }
    return key;
  };
}

export async function readBody(req, maxBodyBytes) {
  if (Number(req.headers["content-length"] ?? 0) > maxBodyBytes) {
    throw new HttpError(413, "Request body too large");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBodyBytes) throw new HttpError(413, "Request body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function send(res, status, body, headers = {}) {
  const raw = body === undefined || typeof body === "string" || Buffer.isBuffer(body);
  res.writeHead(status, {
    ...BASE_HEADERS,
    ...(raw ? {} : { "content-type": "application/json" }),
    ...headers,
  });
  res.end(raw ? body : JSON.stringify(body));
}

export const toolText = (text, isError = false) => ({
  content: [{ type: "text", text }],
  ...(isError ? { isError: true } : {}),
});

async function callTool(params, upstreamCall) {
  const args = params?.arguments ?? {};
  if (args.containerTag !== undefined && !TAG_PATTERN.test(String(args.containerTag))) {
    return toolText(
      "containerTag may use letters, digits, _, : and -, up to 100 characters.",
      true,
    );
  }
  if (params?.name === "memory_stats") return memoryStats(upstreamCall);
  if (params?.name === "memory_list") return memoryList(args, upstreamCall);
  if (params?.name === "memory_update" || params?.name === "memory_forget") {
    return memoryChange(params.name, args, upstreamCall);
  }
  if (params?.name === "memory_search") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    const limit = args.limit ?? 10;
    if (!query || query.length > 1000) return toolText("query must be 1 to 1000 characters.", true);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      return toolText("limit must be an integer from 1 to 50.", true);
    }
    // Supermemory only finds saved memories inside a named container, so "everything" means
    // one search per container, merged by similarity.
    let tags = args.containerTag ? [args.containerTag] : null;
    if (!tags) {
      const listed = await upstreamCall("/v3/container-tags/list");
      if (!listed.ok) return toolText(`Memory server returned ${listed.status}.`, true);
      tags = (Array.isArray(listed.body) ? listed.body : [])
        .map((entry) => entry?.containerTag)
        .filter((tag) => typeof tag === "string" && TAG_PATTERN.test(tag))
        .slice(0, MAX_SEARCH_CONTAINERS);
    }
    const searches = await Promise.all(
      tags.map((containerTag) =>
        upstreamCall("/v4/search", { q: query, containerTag, searchMode: "memories", limit }),
      ),
    );
    const failed = searches.find((result) => !result.ok);
    if (failed) return toolText(`Memory server returned ${failed.status}.`, true);
    const hits = searches
      .flatMap((result, index) =>
        (result.body?.results ?? []).map((hit) => ({
          containerTag: tags[index],
          memory: hit.memory,
          similarity: hit.similarity,
          updatedAt: hit.updatedAt,
          id: hit.id,
        })),
      )
      .sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0))
      .slice(0, limit);
    return toolText(hits.length ? JSON.stringify(hits, null, 2) : "No matching memories.");
  }
  // memory_add: the caller has already rejected unknown tool names.
  const content = typeof args.content === "string" ? args.content.trim() : "";
  if (!content || content.length > 20000)
    return toolText("content must be 1 to 20000 characters.", true);
  const containerTag = args.containerTag ?? OWNER_TAG;
  const result = await upstreamCall("/v4/memories", {
    containerTag,
    memories: [{ content, isStatic: false }],
  });
  return result.ok
    ? toolText(`Saved to ${containerTag}.`)
    : toolText(`Memory server returned ${result.status}.`, true);
}

/** One JSON-RPC message in, one reply out (null for notifications). */
export async function handleRpc(message, upstreamCall) {
  const id = message?.id ?? null;
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  const fail = (code, text) => ({ jsonrpc: "2.0", id, error: { code, message: text } });
  if (Array.isArray(message) || message?.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return fail(-32600, "Invalid Request");
  }
  if (!("id" in message)) return null;
  switch (message.method) {
    case "initialize": {
      const requested = message.params?.protocolVersion;
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "krypton-memory", version: "1.0.0" },
        instructions:
          "The owner's long-term memory, shared with their Krypton bots. Search it before answering " +
          "questions about the owner's preferences, projects or past decisions, and save durable " +
          "facts with memory_add. When a fact changes, fix it with memory_update or remove it " +
          "with memory_forget instead of adding a contradicting one. memory_stats counts them.",
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call":
      if (!TOOLS.some((tool) => tool.name === message.params?.name)) {
        return fail(-32602, `Unknown tool: ${message.params?.name}`);
      }
      try {
        return reply(await callTool(message.params, upstreamCall));
      } catch {
        return reply(toolText("Memory server is unreachable.", true));
      }
    default:
      return fail(-32601, "Method not found");
  }
}

export function createGate({
  upstream,
  readKey,
  maxBodyBytes = 10 * 1024 * 1024,
  log = console.log,
}) {
  const origin = new URL(upstream).origin;
  // POST with a payload, GET without one, unless a method is given.
  const upstreamCall = (key) => async (path, payload, method) => {
    const response = await fetch(origin + path, {
      method: method ?? (payload === undefined ? "GET" : "POST"),
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const text = await response.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {}
    return { ok: response.ok, status: response.status, body };
  };

  async function route(req, res, url) {
    if (url.pathname === "/healthz") return send(res, 200, "ok\n");
    const key = readKey();
    if (!key) return send(res, 503, { error: "Memory server is starting" });
    if (!bearerMatches(req.headers.authorization, key)) {
      return send(
        res,
        401,
        { error: "Unauthorized" },
        { "www-authenticate": 'Bearer realm="krypton-memory"' },
      );
    }
    if (url.pathname === "/mcp") {
      if (req.method !== "POST") return send(res, 405, { error: "Use POST" }, { allow: "POST" });
      let message;
      try {
        message = JSON.parse((await readBody(req, maxBodyBytes)).toString("utf8"));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        return send(res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        });
      }
      const reply = await handleRpc(message, upstreamCall(key));
      return reply ? send(res, 200, reply) : send(res, 202);
    }
    if (!/^\/v[34]\//.test(url.pathname) || !PROXY_METHODS.has(req.method)) {
      return send(res, 404, { error: "Not found" });
    }
    const body = req.method === "GET" ? undefined : await readBody(req, maxBodyBytes);
    // Only these headers pass: Host becomes the upstream's, X-Forwarded-* and cookies are dropped.
    const headers = { authorization: `Bearer ${key}` };
    for (const name of ["content-type", "accept"]) {
      if (req.headers[name]) headers[name] = req.headers[name];
    }
    const response = await fetch(origin + url.pathname + url.search, {
      method: req.method,
      headers,
      body: body?.length ? body : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const type = response.headers.get("content-type");
    return send(
      res,
      response.status,
      Buffer.from(await response.arrayBuffer()),
      type ? { "content-type": type } : {},
    );
  }

  return async (req, res) => {
    const started = Date.now();
    let path = "-";
    try {
      const url = new URL(req.url ?? "/", "http://gate");
      path = url.pathname;
      await route(req, res, url);
    } catch (error) {
      if (!res.headersSent) {
        error instanceof HttpError
          ? send(res, error.status, { error: error.message }, { connection: "close" })
          : send(res, 502, { error: "Memory server is unreachable" });
      }
    } finally {
      // Never log headers or query strings: they can carry the key or memory content.
      log(`${req.method} ${path} ${res.statusCode} ${Date.now() - started}ms`);
    }
  };
}

export function start(env = process.env) {
  const server = createServer(
    createGate({
      upstream: env.SUPERMEMORY_URL ?? "http://supermemory:6767",
      readKey: keyReader(env.SUPERMEMORY_API_KEY_FILE ?? "/run/krypton-memory/api-key"),
    }),
  );
  server.headersTimeout = 20_000;
  server.requestTimeout = 120_000;
  server.listen(Number(env.GATE_PORT ?? 8787), "0.0.0.0");
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
