// Modified for the Krypton fork, October 2026: built-in Supermemory deployment default.
// Run with: node --test infra/memory/gate/
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { createGate } from "./gate.mjs";

const KEY = "sm_test_key_0123456789";
const seen = [];
let upstream;
let gate;
let base;
let key = KEY;

before(async () => {
  upstream = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: body ? JSON.parse(body) : null,
    });
    // Like Supermemory v0.0.8: ids only resolve inside their own container (else 404).
    const parsed = body ? JSON.parse(body) : {};
    const unknownId =
      req.url === "/v4/memories" &&
      (req.method === "PATCH" || req.method === "DELETE") &&
      !(parsed.id === "m1" && parsed.containerTag === "krypton:owner");
    res.writeHead(unknownId ? 404 : 200, {
      "content-type": "application/json",
      "set-cookie": "leak=1",
    });
    // Like Supermemory v0.0.8: saved memories are only found inside a named container.
    const hits = {
      "krypton:owner": [{ id: "m1", memory: "Deploys on Tuesday", similarity: 0.6 }],
      "krypton:bot1": [{ id: "m2", memory: "Deploys need a green gate", similarity: 0.8 }],
    };
    const search = req.url === "/v4/search" ? parsed : null;
    const replies = {
      "GET /v3/container-tags/list": [
        { containerTag: "krypton:owner", memoryCount: 3, documentCount: 3, lastActivityAt: "t1" },
        { containerTag: "krypton:bot1", memoryCount: 2, documentCount: 1, lastActivityAt: "t2" },
      ],
      "POST /v4/memories/list": {
        memoryEntries: [
          {
            id: "m1",
            memory: "Deploys on Tuesday",
            version: 1,
            createdAt: "c",
            updatedAt: "u",
            x: 1,
          },
        ],
        pagination: { currentPage: 1, limit: 20, totalItems: 1, totalPages: 1 },
      },
      "PATCH /v4/memories": { id: "m9", memory: "Deploys on Thursday", version: 2 },
      "DELETE /v4/memories": { id: "m1", forgotten: true },
    };
    const reply = unknownId
      ? { error: "Memory not found" }
      : (replies[`${req.method} ${req.url}`] ??
        (search
          ? { results: (search.searchMode === "memories" && hits[search.containerTag]) || [] }
          : { ok: true }));
    res.end(JSON.stringify(reply));
  }).listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const handler = createGate({
    upstream: `http://127.0.0.1:${upstream.address().port}`,
    readKey: () => key,
    maxBodyBytes: 1024,
    log: () => {},
  });
  gate = createServer(handler).listen(0, "127.0.0.1");
  await once(gate, "listening");
  base = `http://127.0.0.1:${gate.address().port}`;
});

after(() => {
  gate.close();
  upstream.close();
});

beforeEach(() => {
  seen.length = 0;
  key = KEY;
});

const auth = { authorization: `Bearer ${KEY}` };
const rpc = (message) =>
  fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      ...auth,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(message),
  });

test("refuses missing, wrong and localhost-spoofed credentials before reaching Supermemory", async () => {
  for (const headers of [
    {},
    { authorization: "Bearer sm_wrong" },
    { authorization: KEY },
    { "x-forwarded-host": "localhost" },
  ]) {
    const response = await fetch(`${base}/v4/search`, { method: "POST", headers, body: "{}" });
    assert.equal(response.status, 401);
    assert.match(response.headers.get("www-authenticate"), /^Bearer/);
  }
  assert.equal(seen.length, 0);
});

test("reports 503 until the key file exists", async () => {
  key = "";
  assert.equal((await fetch(`${base}/v4/search`, { headers: auth })).status, 503);
});

test("proxies only the REST API, with its own Host and key and no forwarded headers", async () => {
  const response = await fetch(`${base}/v4/search?x=1`, {
    method: "POST",
    headers: {
      ...auth,
      "content-type": "application/json",
      "x-forwarded-for": "1.2.3.4",
      cookie: "s=1",
    },
    body: JSON.stringify({ q: "deploy" }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.match(response.headers.get("content-security-policy"), /sandbox/);
  assert.deepEqual(seen[0].body, { q: "deploy" });
  assert.equal(seen[0].url, "/v4/search?x=1");
  assert.equal(seen[0].headers.host, `127.0.0.1:${upstream.address().port}`);
  assert.equal(seen[0].headers.authorization, `Bearer ${KEY}`);
  assert.equal(seen[0].headers["x-forwarded-for"], undefined);
  assert.equal(seen[0].headers.cookie, undefined);
  for (const path of ["/", "/welcome", "/v4/../", "/v5/x"]) {
    assert.equal((await fetch(base + path, { headers: auth })).status, 404, path);
  }
  assert.equal(seen.length, 1);
});

test("rejects oversized bodies", async () => {
  const response = await fetch(`${base}/v4/memories`, {
    method: "POST",
    headers: auth,
    body: "x".repeat(2048),
  });
  assert.equal(response.status, 413);
});

test("speaks MCP: initialize, notifications, tools/list", async () => {
  const init = await (
    await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    })
  ).json();
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.equal(init.result.serverInfo.name, "krypton-memory");
  assert.equal((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  const list = await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  assert.deepEqual(
    list.result.tools.map((tool) => tool.name),
    [
      "memory_search",
      "memory_add",
      "memory_stats",
      "memory_list",
      "memory_update",
      "memory_forget",
    ],
  );
  assert.equal(
    (await (await rpc({ jsonrpc: "2.0", id: 3, method: "nope" })).json()).error.code,
    -32601,
  );
  assert.equal((await fetch(`${base}/mcp`, { method: "GET", headers: auth })).status, 405);
});

test("memory_add saves to the owner container by default; memory_search spans all containers", async () => {
  const add = await (
    await rpc({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "memory_add", arguments: { content: "Deploys on Tuesday" } },
    })
  ).json();
  assert.equal(add.result.content[0].text, "Saved to krypton:owner.");
  assert.deepEqual(seen[0].body, {
    containerTag: "krypton:owner",
    memories: [{ content: "Deploys on Tuesday", isStatic: false }],
  });
  const search = await (
    await rpc({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "memory_search", arguments: { query: "deploy" } },
    })
  ).json();
  const hits = JSON.parse(search.result.content[0].text);
  assert.deepEqual(
    hits.map((hit) => [hit.containerTag, hit.memory]),
    [
      ["krypton:bot1", "Deploys need a green gate"],
      ["krypton:owner", "Deploys on Tuesday"],
    ],
  );
  assert.equal(seen[1].url, "/v3/container-tags/list");
  assert.deepEqual(seen[2].body, {
    q: "deploy",
    containerTag: "krypton:owner",
    searchMode: "memories",
    limit: 10,
  });
  const one = await (
    await rpc({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "memory_search",
        arguments: { query: "deploy", containerTag: "krypton:owner", limit: 1 },
      },
    })
  ).json();
  assert.equal(JSON.parse(one.result.content[0].text).length, 1);
  assert.equal(seen.length, 5);
});

const call = async (name, args = {}) =>
  (
    await (
      await rpc({ jsonrpc: "2.0", id: 20, method: "tools/call", params: { name, arguments: args } })
    ).json()
  ).result;

test("memory_stats counts every container and the totals", async () => {
  const stats = JSON.parse((await call("memory_stats")).content[0].text);
  assert.deepEqual(stats.totals, { containers: 2, memories: 5, documents: 4 });
  assert.deepEqual(stats.containers[1], {
    containerTag: "krypton:bot1",
    memories: 2,
    documents: 1,
    lastActivityAt: "t2",
  });
  assert.equal(seen[0].method, "GET");
});

test("memory_list pages one container, newest first by default", async () => {
  const listed = JSON.parse((await call("memory_list", { limit: 5, page: 2 })).content[0].text);
  assert.equal(listed.containerTag, "krypton:owner");
  assert.equal(listed.pagination.totalItems, 1);
  assert.deepEqual(listed.memories, [
    { id: "m1", memory: "Deploys on Tuesday", version: 1, createdAt: "c", updatedAt: "u" },
  ]);
  assert.deepEqual(seen[0].body, {
    containerTags: ["krypton:owner"],
    limit: 5,
    page: 2,
    sort: "updatedAt",
    order: "desc",
  });
  assert.equal((await call("memory_list", { limit: 101 })).isError, true);
  assert.equal((await call("memory_list", { page: 0 })).isError, true);
  assert.equal(seen.length, 1);
});

test("memory_update and memory_forget act on one id inside its container", async () => {
  const updated = await call("memory_update", {
    id: "m1",
    containerTag: "krypton:owner",
    content: "Deploys on Thursday",
  });
  assert.equal(updated.content[0].text, "Updated. The new version is m9 (version 2).");
  assert.equal(seen[0].method, "PATCH");
  assert.deepEqual(seen[0].body, {
    id: "m1",
    containerTag: "krypton:owner",
    newContent: "Deploys on Thursday",
  });
  const forgot = await call("memory_forget", {
    id: "m1",
    containerTag: "krypton:owner",
    reason: "outdated",
  });
  assert.equal(forgot.content[0].text, "Forgot m1.");
  assert.equal(seen[1].method, "DELETE");
  assert.deepEqual(seen[1].body, { id: "m1", containerTag: "krypton:owner", reason: "outdated" });
  const elsewhere = await call("memory_forget", { id: "m1", containerTag: "krypton:bot1" });
  assert.equal(elsewhere.isError, true);
  assert.equal(elsewhere.content[0].text, "No memory m1 in krypton:bot1.");
  for (const args of [{ containerTag: "krypton:owner" }, { id: "m1" }]) {
    assert.equal((await call("memory_forget", args)).isError, true);
  }
  assert.equal(
    (await call("memory_update", { id: "m1", containerTag: "krypton:owner" })).isError,
    true,
  );
  assert.equal(seen.length, 3);
});

test("validates tool arguments and names", async () => {
  const bad = await (
    await rpc({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "memory_search", arguments: { query: "x", containerTag: "a b" } },
    })
  ).json();
  assert.equal(bad.result.isError, true);
  const unknown = await (
    await rpc({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "drop_all" } })
  ).json();
  assert.equal(unknown.error.code, -32602);
  assert.equal(seen.length, 0);
});
