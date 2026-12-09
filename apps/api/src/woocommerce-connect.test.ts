import { describe, expect, it } from "vitest";
import {
  checkWooCommerceStore,
  wooCommerceConnectAllowed,
  wooCommerceProbeReason,
  wooCommerceServerConfig,
} from "./woocommerce-connect.js";

const publicResolver = async (): Promise<Array<{ address: string; family: 4 | 6 }>> => [
  { address: "203.0.113.10", family: 4 },
];
const input = { storeUrl: "shop.example.test", username: "shopmgr", appPassword: "abcd efgh ijkl" };

type Answer = (method: string, id: number) => Response;

/** A store's MCP endpoint: answers each JSON-RPC message the client sends. */
function storeFetch(answer: Answer) {
  const seen: Array<{ url: string; method: string; authorization: string | null }> = [];
  const fetch = (async (target: string | URL | Request, init?: RequestInit) => {
    const request = new Request(target, init);
    const body =
      request.method === "POST" ? ((await request.json()) as { method?: string; id?: number }) : {};
    const method = body.method ?? request.method;
    seen.push({
      url: request.url,
      method,
      authorization: request.headers.get("authorization"),
    });
    return answer(method, body.id ?? 0);
  }) as typeof globalThis.fetch;
  return { fetch, seen };
}

const json = (result: unknown, id: number) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    headers: { "content-type": "application/json" },
  });

const workingStore: Answer = (method, id) => {
  if (method === "initialize")
    return json(
      {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "store", version: "1" },
      },
      id,
    );
  if (method === "tools/list")
    return json(
      { tools: [{ name: "mcp-adapter-execute-ability", inputSchema: { type: "object" } }] },
      id,
    );
  return new Response(null, { status: 202 });
};

const deps = (fetch: typeof globalThis.fetch, resolveHostname = publicResolver) => ({
  remoteConnectors: { fetch, resolveHostname },
  env: { mcpAllowPrivateEndpoint: false },
});

describe("WooCommerce connect: store check", () => {
  it("runs initialize and tools/list with Basic auth and returns the row to save", async () => {
    const { fetch, seen } = storeFetch(workingStore);
    const config = await checkWooCommerceStore(deps(fetch) as never, input);
    expect(config.endpoint).toBe(
      "https://shop.example.test/wp-json/mcp/mcp-adapter-default-server",
    );
    expect(config.transport).toBe("streamable_http");
    expect(seen.map((entry) => entry.method)).toEqual(
      expect.arrayContaining(["initialize", "tools/list"]),
    );
    const expected = `Basic ${Buffer.from("shopmgr:abcd efgh ijkl").toString("base64")}`;
    expect(seen.every((entry) => entry.authorization === expected)).toBe(true);
    // The password is only in the header, which is stored encrypted, never in the URL or name.
    expect(JSON.stringify([config.endpoint, config.name, config.slug])).not.toContain("abcd");
  });

  it("maps 401 to the wrong username or password message", async () => {
    const { fetch } = storeFetch(() => new Response("no", { status: 401 }));
    await expect(checkWooCommerceStore(deps(fetch) as never, input)).rejects.toMatchObject({
      data: { reason: "auth" },
      message: expect.stringMatching(/username and Application Password/),
    });
  });

  it("maps 404 to install the MCP Adapter plugin and update WooCommerce", async () => {
    const { fetch } = storeFetch(() => new Response("missing", { status: 404 }));
    await expect(checkWooCommerceStore(deps(fetch) as never, input)).rejects.toMatchObject({
      data: { reason: "not_found" },
      message: expect.stringMatching(/MCP Adapter plugin.*11\.3/),
    });
  });

  it("refuses a redirect instead of following it", async () => {
    const { fetch, seen } = storeFetch(
      () => new Response(null, { status: 302, headers: { location: "http://10.0.0.5/x" } }),
    );
    await expect(checkWooCommerceStore(deps(fetch) as never, input)).rejects.toMatchObject({
      data: { reason: "redirect" },
    });
    expect(seen).toHaveLength(1);
  });

  it.each([
    ["127.0.0.1", 4],
    ["10.0.0.8", 4],
    ["192.168.1.20", 4],
    ["172.18.0.14", 4],
    ["169.254.169.254", 4],
    ["100.64.0.1", 4],
    ["::1", 6],
    ["fd00::1", 6],
    ["fe80::1", 6],
  ] as const)(
    "blocks a store name that resolves to %s, and never connects",
    async (address, family) => {
      const { fetch, seen } = storeFetch(workingStore);
      const resolve = async () => [{ address, family }];
      await expect(
        checkWooCommerceStore(deps(fetch, resolve) as never, input),
      ).rejects.toMatchObject({ data: { reason: "blocked" } });
      expect(seen).toHaveLength(0);
    },
  );

  it.each([
    "http://shop.example.test",
    "https://127.0.0.1",
    "https://[::1]/shop",
    "https://localhost",
    "https://shop",
    "https://user:pw@shop.example.test",
    "https://shop.example.test:8443",
    "ftp://shop.example.test",
    "not a url",
  ])("refuses the address %s before any request", async (storeUrl) => {
    const { fetch, seen } = storeFetch(workingStore);
    await expect(
      checkWooCommerceStore(deps(fetch) as never, { ...input, storeUrl }),
    ).rejects.toMatchObject({ data: { reason: "url" } });
    expect(seen).toHaveLength(0);
  });

  it("says the store did not answer when the connection fails", async () => {
    const { fetch } = storeFetch(() => {
      throw new Error("connect ECONNREFUSED");
    });
    await expect(checkWooCommerceStore(deps(fetch) as never, input)).rejects.toMatchObject({
      data: { reason: "unreachable" },
    });
  });
});

describe("WooCommerce connect: reasons, rows and rate limit", () => {
  it("reads the HTTP status the MCP client reports", () => {
    expect(wooCommerceProbeReason(Object.assign(new Error("x"), { code: 401 }))).toBe("auth");
    expect(wooCommerceProbeReason(Object.assign(new Error("x"), { code: 403 }))).toBe("auth");
    expect(wooCommerceProbeReason(Object.assign(new Error("x"), { code: 404 }))).toBe("not_found");
    expect(wooCommerceProbeReason(Object.assign(new Error("x"), { code: 410 }))).toBe("not_found");
    expect(wooCommerceProbeReason(Object.assign(new Error("x"), { code: 502 }))).toBe(
      "unreachable",
    );
    expect(
      wooCommerceProbeReason(
        new Error("outer", { cause: Object.assign(new Error("x"), { code: 401 }) }),
      ),
    ).toBe("auth");
    expect(wooCommerceProbeReason("nope")).toBe("unreachable");
    // A store's own HTTP 500 text is not the egress guard.
    expect(
      wooCommerceProbeReason(
        Object.assign(new Error("Error POSTing to endpoint (HTTP 500): Internal Server Error"), {
          code: 500,
        }),
      ),
    ).toBe("unreachable");
    expect(wooCommerceProbeReason(new Error("Connector URL resolves to a private address"))).toBe(
      "blocked",
    );
    expect(wooCommerceProbeReason(new Error("Connector URL targets a private host"))).toBe(
      "blocked",
    );
  });

  it("saves a streamable-http row with one slug per store", () => {
    const row = wooCommerceServerConfig(
      {
        endpoint: "https://a.example.test/wp-json/mcp/mcp-adapter-default-server",
        host: "a.example.test",
      },
      "u",
      "p",
    );
    expect(row).toMatchObject({
      transport: "streamable_http",
      slug: "woocommerce-a-example-test",
      enabled: true,
    });
    expect(Object.keys(row.headers)).toEqual(["Authorization"]);
  });

  it("allows five tries a minute per workspace, then a fresh window", () => {
    const now = 1_000_000;
    const tries = Array.from({ length: 6 }, () => wooCommerceConnectAllowed("space-rate", now));
    expect(tries).toEqual([true, true, true, true, true, false]);
    expect(wooCommerceConnectAllowed("other-space", now)).toBe(true);
    expect(wooCommerceConnectAllowed("space-rate", now + 60_001)).toBe(true);
  });
});
