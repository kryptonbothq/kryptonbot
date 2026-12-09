import { LIMRUN_MCP_ENDPOINT } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import { gitHubConnectAllowed } from "./github-connect.js";
import {
  checkLimrunKey,
  limrunConnectAllowed,
  limrunProbeReason,
  limrunServerConfig,
} from "./limrun-connect.js";

const KEY = "lim_testkeyabcdefghijklmnopqrstuvwxyz0123";
const publicResolver = async (): Promise<Array<{ address: string; family: 4 | 6 }>> => [
  { address: "34.120.10.20", family: 4 },
];

type Answer = (method: string, id: number) => Response;

/** Limrun's MCP endpoint: answers each JSON-RPC message the client sends. */
function limrunFetch(answer: Answer) {
  const seen: Array<{ url: string; method: string; authorization: string | null }> = [];
  const fetch = (async (target: string | URL | Request, init?: RequestInit) => {
    const request = new Request(target, init);
    const body =
      request.method === "POST" ? ((await request.json()) as { method?: string; id?: number }) : {};
    const method = body.method ?? request.method;
    seen.push({ url: request.url, method, authorization: request.headers.get("authorization") });
    return answer(method, body.id ?? 0);
  }) as typeof globalThis.fetch;
  return { fetch, seen };
}

const json = (result: unknown, id: number) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    headers: { "content-type": "application/json" },
  });

const workingLimrun: Answer = (method, id) => {
  if (method === "initialize")
    return json(
      {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "limrun", version: "1" },
      },
      id,
    );
  if (method === "tools/list")
    return json(
      {
        tools: [
          { name: "create-android-emulator", inputSchema: { type: "object" } },
          { name: "list-instances", inputSchema: { type: "object" } },
        ],
      },
      id,
    );
  return new Response(null, { status: 202 });
};

const deps = (fetch: typeof globalThis.fetch) => ({
  remoteConnectors: { fetch, resolveHostname: publicResolver },
  env: { mcpAllowPrivateEndpoint: false },
});

describe("Limrun connect: config", () => {
  it("builds one streamable-http row on Limrun's endpoint with a Bearer header", () => {
    const row = limrunServerConfig(KEY);
    expect(row).toMatchObject({
      transport: "streamable_http",
      slug: "limrun",
      name: "Limrun",
      enabled: true,
      endpoint: LIMRUN_MCP_ENDPOINT,
    });
    expect(row.headers).toEqual({ Authorization: `Bearer ${KEY}` });
    // The key is only in the header, which is stored encrypted, never in the URL, name or slug.
    expect(JSON.stringify([row.endpoint, row.name, row.slug, row.description])).not.toContain(
      "lim_",
    );
  });
});

describe("Limrun connect: key check", () => {
  it("runs initialize and tools/list with the Bearer key and returns the tool count", async () => {
    const { fetch, seen } = limrunFetch(workingLimrun);
    expect(await checkLimrunKey(deps(fetch) as never, limrunServerConfig(KEY))).toBe(2);
    expect(seen.map((entry) => entry.method)).toEqual(
      expect.arrayContaining(["initialize", "tools/list"]),
    );
    expect(seen.every((entry) => entry.authorization === `Bearer ${KEY}`)).toBe(true);
    expect(seen.every((entry) => entry.url.startsWith(LIMRUN_MCP_ENDPOINT))).toBe(true);
  });

  it("maps 401 and 403 to auth without repeating the key or Limrun's text", async () => {
    for (const status of [401, 403]) {
      const { fetch } = limrunFetch(() => new Response(`invalid_token ${KEY}`, { status }));
      const failure = await checkLimrunKey(deps(fetch) as never, limrunServerConfig(KEY)).catch(
        (error: unknown) => error,
      );
      expect(failure, String(status)).toMatchObject({ data: { reason: "auth" } });
      expect(JSON.stringify(failure)).not.toContain(KEY);
      expect((failure as Error).message).not.toContain("invalid_token");
    }
  });

  it("maps a network failure and a server error to unreachable", async () => {
    const down = limrunFetch(() => {
      throw new Error("connect ECONNREFUSED");
    });
    await expect(
      checkLimrunKey(deps(down.fetch) as never, limrunServerConfig(KEY)),
    ).rejects.toMatchObject({ data: { reason: "unreachable" } });
    const broken = limrunFetch(() => new Response("oops", { status: 502 }));
    await expect(
      checkLimrunKey(deps(broken.fetch) as never, limrunServerConfig(KEY)),
    ).rejects.toMatchObject({ data: { reason: "unreachable" } });
  });

  it("never connects when the name resolves to a private address", async () => {
    const { fetch, seen } = limrunFetch(workingLimrun);
    const resolveHostname = async () => [{ address: "10.0.0.8", family: 4 as const }];
    await expect(
      checkLimrunKey(
        {
          remoteConnectors: { fetch, resolveHostname },
          env: { mcpAllowPrivateEndpoint: false },
        } as never,
        limrunServerConfig(KEY),
      ),
    ).rejects.toMatchObject({ data: { reason: "unreachable" } });
    expect(seen).toHaveLength(0);
  });
});

describe("Limrun connect: reasons and rate limit", () => {
  it("reads the HTTP status through causes", () => {
    expect(limrunProbeReason(Object.assign(new Error("x"), { code: 401 }))).toBe("auth");
    expect(limrunProbeReason(Object.assign(new Error("x"), { code: 403 }))).toBe("auth");
    expect(limrunProbeReason(Object.assign(new Error("x"), { code: 404 }))).toBe("unreachable");
    expect(
      limrunProbeReason(new Error("o", { cause: Object.assign(new Error("x"), { code: 401 }) })),
    ).toBe("auth");
    expect(limrunProbeReason("nope")).toBe("unreachable");
  });

  it("allows five tries a minute per workspace, apart from GitHub's", () => {
    const now = 3_000_000;
    const tries = Array.from({ length: 6 }, () => limrunConnectAllowed("space-lim", now));
    expect(tries).toEqual([true, true, true, true, true, false]);
    expect(limrunConnectAllowed("other-lim", now)).toBe(true);
    expect(limrunConnectAllowed("space-lim", now + 60_001)).toBe(true);
    expect(gitHubConnectAllowed("space-lim", now)).toBe(true);
  });
});
