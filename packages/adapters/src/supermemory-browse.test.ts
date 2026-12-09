// Krypton fork, October 2026: the Memories page reads and edits one container per target.
import type { AdapterContext, SemanticMemoryBrowser } from "@krypton/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SupermemoryMemoryProvider } from "./providers/memory/supermemory/supermemory-memory-provider.js";

const context: AdapterContext = {
  operationId: "op-1",
  traceId: "trace-1",
  spaceId: "space-1",
  userId: "user-1",
  signal: new AbortController().signal,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function browser(): SemanticMemoryBrowser {
  return new SupermemoryMemoryProvider({ baseUrl: "http://localhost:6767", apiKey: "sm_test_key" })
    .browse;
}

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn();
  for (const response of responses) fetchMock.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function sent(fetchMock: ReturnType<typeof vi.fn>, index = 0) {
  const [url, init] = fetchMock.mock.calls[index] ?? [];
  return { url: String(url), method: init?.method, body: JSON.parse(String(init?.body)) };
}

const bot = { kind: "bot", botId: "bot-1" } as const;
const shared = { kind: "shared" } as const;

afterEach(() => vi.unstubAllGlobals());

describe("Supermemory browse (Krypton fork)", () => {
  it("pages one bot's own container, newest first, without old versions or forgotten ones", async () => {
    const fetchMock = stubFetch(
      json(200, {
        memoryEntries: [
          {
            id: "m-1",
            memory: "Deploys on Thursday.",
            isLatest: true,
            updatedAt: "2026-10-06T01:00:00Z",
          },
          { id: "m-0", memory: "Deploys on Friday.", isLatest: false },
          { id: "m-2", memory: "Gone.", isLatest: true, isForgotten: true },
          { memory: "No id." },
        ],
        pagination: { currentPage: 2, limit: 20, totalItems: 23, totalPages: 2 },
      }),
    );

    const result = await browser().list({ target: bot, page: 2, limit: 500 }, context);

    expect(result).toEqual({
      ok: true,
      value: {
        entries: [{ id: "m-1", memory: "Deploys on Thursday.", updatedAt: "2026-10-06T01:00:00Z" }],
        page: 2,
        totalPages: 2,
        total: 23,
      },
    });
    expect(sent(fetchMock)).toEqual({
      url: "http://localhost:6767/v4/memories/list",
      method: "POST",
      body: {
        containerTags: ["krypton:bot-1"],
        page: 2,
        limit: 20,
        sort: "updatedAt",
        order: "desc",
      },
    });
  });

  it("takes the shared container from the context's Space, never from the request", async () => {
    const fetchMock = stubFetch(json(200, { memoryEntries: [], pagination: { totalItems: 4 } }));

    await expect(browser().count(shared, context)).resolves.toEqual({ ok: true, value: 4 });
    expect(sent(fetchMock).body).toMatchObject({
      containerTags: ["krypton:workspace:space-1"],
      limit: 1,
    });
  });

  it("searches only the target container and keeps hits that have an id", async () => {
    const fetchMock = stubFetch(
      json(200, {
        results: [
          { id: "m-1", memory: "Deploys on Thursday.", similarity: 0.9 },
          { memory: "No id.", similarity: 0.8 },
        ],
      }),
    );

    const result = await browser().list(
      { target: bot, page: 3, limit: 20, query: "  deploys " },
      context,
    );

    expect(result).toEqual({
      ok: true,
      value: {
        entries: [{ id: "m-1", memory: "Deploys on Thursday." }],
        page: 1,
        totalPages: 1,
        total: 1,
      },
    });
    expect(sent(fetchMock)).toMatchObject({
      url: "http://localhost:6767/v4/search",
      body: { q: "deploys", containerTag: "krypton:bot-1", searchMode: "memories", limit: 20 },
    });
  });

  it("adds to the target container alone, so shared memory is not copied into a bot", async () => {
    const fetchMock = stubFetch(json(200, { ok: true }));

    await expect(
      browser().add({ target: shared, content: " Office closes at 6. " }, context),
    ).resolves.toEqual({ ok: true, value: undefined });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(sent(fetchMock)).toEqual({
      url: "http://localhost:6767/v4/memories",
      method: "POST",
      body: {
        containerTag: "krypton:workspace:space-1",
        memories: [{ content: "Office closes at 6.", isStatic: false }],
      },
    });
  });

  it("updates in the target container and reports a missing memory", async () => {
    const fetchMock = stubFetch(
      json(200, { id: "m-9", version: 2 }),
      json(404, { error: "Memory not found" }),
    );

    await expect(
      browser().update({ target: bot, id: "m-1", content: " Deploys on Monday. " }, context),
    ).resolves.toEqual({ ok: true, value: undefined });
    expect(sent(fetchMock)).toEqual({
      url: "http://localhost:6767/v4/memories",
      method: "PATCH",
      body: { id: "m-1", containerTag: "krypton:bot-1", newContent: "Deploys on Monday." },
    });

    await expect(
      browser().update({ target: bot, id: "m-x", content: "Anything." }, context),
    ).resolves.toEqual({ ok: false, error: "Memory not found." });
  });

  it("refuses an empty edit without calling Supermemory", async () => {
    const fetchMock = stubFetch();

    await expect(
      browser().update({ target: bot, id: "m-1", content: "   " }, context),
    ).resolves.toEqual({ ok: false, error: "Memory content is empty." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forgets in the target container and surfaces a server error", async () => {
    const fetchMock = stubFetch(json(200, { id: "m-1", forgotten: true }), json(500, {}));

    await expect(browser().remove({ target: shared, id: "m-1" }, context)).resolves.toEqual({
      ok: true,
      value: undefined,
    });
    expect(sent(fetchMock)).toEqual({
      url: "http://localhost:6767/v4/memories",
      method: "DELETE",
      body: {
        id: "m-1",
        containerTag: "krypton:workspace:space-1",
        reason: "Forgotten from the Memories page",
      },
    });

    await expect(browser().remove({ target: bot, id: "m-1" }, context)).resolves.toEqual({
      ok: false,
      error: "Supermemory forget failed: 500",
    });
  });

  it("reports a failed list instead of an empty one", async () => {
    stubFetch(json(503, {}));

    await expect(browser().list({ target: bot, page: 1, limit: 20 }, context)).resolves.toEqual({
      ok: false,
      error: "Supermemory list failed: 503",
    });
  });
});
