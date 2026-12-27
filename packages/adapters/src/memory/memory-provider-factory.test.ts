import { lookup } from "node:dns/promises";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { revalidateLocalServiceSettings } from "../network/local-service-endpoint.js";
import {
  bundledMemoryEndpoint,
  bundledMemoryKeyMatches,
  createMemoryProvider,
  SpaceMemoryProviderResolver,
} from "./memory-provider-factory.js";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));

function resolverFor(
  plaintext: string,
  options: {
    provider?: string;
    mode?: "cloud" | "local";
    allowPrivateEndpoint?: boolean;
    baseUrl?: string;
  } = {},
) {
  vi.stubEnv("MCP_ALLOW_PRIVATE_ENDPOINT", options.allowPrivateEndpoint ? "true" : "false");
  const prisma = {
    spaceMemoryConfig: {
      findUnique: vi.fn(async () => ({
        id: "config-1",
        secretId: "secret-1",
        userId: "config-author",
        provider: options.provider ?? "supermemory",
        settings: {
          mode: options.mode ?? "cloud",
          baseUrl: options.baseUrl ?? "https://api.supermemory.ai",
        },
        defaultMemoryScope: "shared",
        secret: { ciphertext: "encrypted" },
      })),
    },
  };
  const secrets = { load: vi.fn(() => plaintext) };
  return {
    resolver: new SpaceMemoryProviderResolver(prisma as never, secrets as never),
    secrets,
    prisma,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("SpaceMemoryProviderResolver", () => {
  it("uses the Space owner's account connection when the Space has none of its own", async () => {
    const { resolver, prisma, secrets } = resolverFor(
      JSON.stringify({
        provider: "supermemory",
        settings: { mode: "cloud", baseUrl: "https://api.supermemory.ai" },
        credentials: { apiKey: "fake-key" },
        defaultMemoryScope: "shared",
      }),
    );
    prisma.spaceMemoryConfig.findUnique.mockResolvedValue(null as never);
    const secret = {
      findFirst: vi.fn(async () => ({
        id: "account-secret",
        ciphertext: "sealed",
        createdAt: new Date(),
      })),
    };
    const spaceMember = {
      findMany: vi.fn(async () => [
        { userId: "member", role: "member" },
        { userId: "owner", role: "owner,admin" },
      ]),
    };
    Object.assign(prisma, { secret, spaceMember });

    expect(await resolver.resolve("space-1")).toMatchObject({ defaultScope: "shared" });
    expect(secret.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: "owner",
          spaceId: null,
          organizationId: null,
          kind: "memory-provider-account",
        },
      }),
    );
    expect(secrets.load).toHaveBeenCalledWith("sealed", "account-secret");
  });
  it("runs without memory when the owner's account record no longer reads as a connection", async () => {
    const { resolver, prisma } = resolverFor("not json");
    prisma.spaceMemoryConfig.findUnique.mockResolvedValue(null as never);
    Object.assign(prisma, {
      secret: {
        findFirst: vi.fn(async () => ({ id: "s", ciphertext: "c", createdAt: new Date() })),
      },
      spaceMember: { findMany: vi.fn(async () => [{ userId: "owner", role: "owner" }]) },
    });
    expect(await resolver.resolve("space-1")).toBeNull();
  });

  it("versions cleanup by stored records, without invalidating it for learning options", async () => {
    const { resolver, prisma } = resolverFor(JSON.stringify({ apiKey: "fake-key" }), {
      provider: "hindsight",
    });
    const config = await prisma.spaceMemoryConfig.findUnique();
    const original = (await resolver.resolve("space-1"))!.provider.connectionIdentity;
    expect(original).toBeTruthy();
    expect((await resolver.resolve("space-1"))!.provider.connectionIdentity).toBe(original);
    prisma.spaceMemoryConfig.findUnique.mockResolvedValue({
      ...config,
      settings: { ...config.settings, retainConversations: "false" },
    } as typeof config);
    expect((await resolver.resolve("space-1"))!.provider.connectionIdentity).toBe(original);
    prisma.spaceMemoryConfig.findUnique.mockResolvedValue({
      ...config,
      secretId: "replacement-secret",
    });
    expect((await resolver.resolve("space-1"))!.provider.connectionIdentity).not.toBe(original);
    prisma.spaceMemoryConfig.findUnique.mockResolvedValue({ ...config, id: "different-config" });
    expect((await resolver.resolve("space-2"))!.provider.connectionIdentity).not.toBe(original);
  });
  it.each(["honcho", "supermemory", "hindsight"])(
    "disables %s without loading credentials when local DNS revalidation fails",
    async (provider) => {
      vi.mocked(lookup).mockRejectedValue(new Error("DNS unavailable"));
      const { resolver, secrets } = resolverFor(JSON.stringify({ apiKey: "fake-key" }), {
        provider,
        mode: "local",
        baseUrl: "http://memory.example.test:8000",
        allowPrivateEndpoint: true,
      });

      await expect(resolver.resolve("workspace-1")).resolves.toBeNull();
      await expect(resolver.resolve("workspace-1", { retryOnFailure: true })).rejects.toThrow(
        "revalidation",
      );
      expect(lookup).toHaveBeenCalled();
      expect(secrets.load).not.toHaveBeenCalled();
    },
  );

  it("gates and revalidates saved local Honcho endpoints like other local providers", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const local = { provider: "honcho", mode: "local" as const };

    const notOwner = resolverFor("honcho-admin-token", {
      ...local,
      baseUrl: "http://10.0.0.8:8000",
      allowPrivateEndpoint: false,
    });
    await expect(notOwner.resolver.resolve("workspace-1")).resolves.toBeNull();
    expect(notOwner.secrets.load).not.toHaveBeenCalled();

    const publicHost = resolverFor("honcho-admin-token", {
      ...local,
      baseUrl: "http://203.0.113.10:8000",
      allowPrivateEndpoint: true,
    });
    await expect(publicHost.resolver.resolve("workspace-1")).resolves.toBeNull();
    expect(publicHost.secrets.load).not.toHaveBeenCalled();

    const missingUrl = resolverFor("honcho-admin-token", {
      ...local,
      baseUrl: "",
      allowPrivateEndpoint: true,
    });
    await expect(missingUrl.resolver.resolve("workspace-1")).resolves.toBeNull();
    expect(missingUrl.secrets.load).not.toHaveBeenCalled();

    const owned = resolverFor(JSON.stringify({ apiKey: "honcho-admin-token" }), {
      ...local,
      baseUrl: "http://10.0.0.8:8000",
      allowPrivateEndpoint: true,
    });
    const configured = await owned.resolver.resolve("workspace-1");
    expect(configured?.provider.describe().id).toBe("honcho");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([false, undefined])(
    "disables saved local configurations without explicit operator authorization: %s",
    async (allowPrivateEndpoint) => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const { resolver, secrets } = resolverFor("sm_fake_key", {
        mode: "local",
        baseUrl: "http://127.0.0.1:8123/internal-action#",
        allowPrivateEndpoint,
      });

      await expect(resolver.resolve("workspace-1")).resolves.toBeNull();
      expect(secrets.load).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  // Krypton fork: exact-URL allow for the bundled Supermemory relay.
  it("keeps the operator's exact memory endpoint with private endpoints off", async () => {
    vi.stubEnv("KRYPTON_BUNDLED_MEMORY_ENDPOINT", "http://localhost:6767");
    vi.stubGlobal("fetch", vi.fn());
    const allowed = resolverFor(JSON.stringify({ apiKey: "sm_fake_key" }), {
      mode: "local",
      baseUrl: "http://localhost:6767",
    });
    expect((await allowed.resolver.resolve("workspace-1"))?.provider.describe().id).toBe(
      "supermemory",
    );

    const other = resolverFor(JSON.stringify({ apiKey: "sm_fake_key" }), {
      mode: "local",
      baseUrl: "http://10.0.2.2:5000",
    });
    await expect(other.resolver.resolve("workspace-1")).resolves.toBeNull();
    expect(other.secrets.load).not.toHaveBeenCalled();
  });

  it("retains deployment-owner-configured local memory for Space members", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { resolver } = resolverFor("sm_fake_key", {
      mode: "local",
      baseUrl: "http://localhost:6767/memory/",
      allowPrivateEndpoint: true,
    });
    const configured = await resolver.resolve("workspace-1");
    await configured!.provider.recall(
      { query: "project", scope: "isolated", botId: "bot-1", limit: 1 },
      {
        operationId: "op-1",
        traceId: "trace-1",
        spaceId: "workspace-1",
        userId: "space-member",
        signal: new AbortController().signal,
      },
    );
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://localhost:6767/memory/ns/krypton%3Abot-1/search",
    );
  });

  it("disables ambiguous persisted URLs even when the deployment owner configured them", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { resolver } = resolverFor("sm_fake_key", {
      mode: "local",
      baseUrl: "http://127.0.0.1:8123/internal-action#",
      allowPrivateEndpoint: true,
    });
    await expect(resolver.resolve("workspace-1")).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads generic JSON credential payloads", async () => {
    const { resolver } = resolverFor(JSON.stringify({ apiKey: "sm_json_key" }));

    const configured = await resolver.resolve("workspace-1");

    expect(configured?.provider.describe().id).toBe("supermemory");
    expect(configured?.defaultScope).toBe("shared");
  });

  it("keeps legacy raw Supermemory credentials usable after the schema migration", async () => {
    const { resolver } = resolverFor("sm_legacy_key");

    const configured = await resolver.resolve("workspace-1");

    expect(configured?.provider.describe().id).toBe("supermemory");
  });

  it("revalidates persisted provider endpoints before using decrypted credentials", async () => {
    const { resolver, secrets } = resolverFor("sm_fake_key", {
      mode: "local",
      baseUrl: "http://203.0.113.10:6767",
      allowPrivateEndpoint: true,
    });
    await expect(resolver.resolve("workspace-1")).resolves.toBeNull();
    expect(secrets.load).not.toHaveBeenCalled();

    // Saved before public servers were marked: still private, so a public answer is refused.
    vi.mocked(lookup).mockResolvedValue([{ address: "203.0.113.10", family: 4 }] as never);
    await expect(
      revalidateLocalServiceSettings({ mode: "local", baseUrl: "https://memory.example.com" }),
    ).rejects.toThrow(/private-network/);
    // Saved public: a private answer now is refused, whatever the operator setting.
    vi.mocked(lookup).mockResolvedValue([{ address: "10.0.0.5", family: 4 }] as never);
    await expect(
      revalidateLocalServiceSettings({
        mode: "local",
        baseUrl: "https://memory.example.com",
        endpointTrust: "public",
      }),
    ).rejects.toThrow(/public address/);

    // A public server over plain HTTP never receives the key.
    const refusedFetch = vi.fn();
    vi.stubGlobal("fetch", refusedFetch);
    const cleartext = createMemoryProvider(
      "supermemory",
      { mode: "local", baseUrl: "http://203.0.113.10:6767", endpointTrust: "public" },
      { apiKey: "sm_test_key" },
    );
    const refused = await cleartext.recall(
      { query: "project", scope: "isolated", botId: "bot-1", limit: 1 },
      {
        operationId: "op-1",
        traceId: "trace-1",
        spaceId: "workspace-1",
        userId: "user-1",
        signal: new AbortController().signal,
      },
    );
    expect(refused).toMatchObject({ ok: false, error: expect.stringMatching(/HTTPS/) });
    expect(refusedFetch).not.toHaveBeenCalled();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const provider = createMemoryProvider(
      "supermemory",
      { mode: "cloud", baseUrl: "https://memory.example.com" },
      { apiKey: "sm_test_key" },
    );

    await provider.recall(
      { query: "project", scope: "isolated", botId: "bot-1", limit: 1 },
      {
        operationId: "op-1",
        traceId: "trace-1",
        spaceId: "workspace-1",
        userId: "user-1",
        signal: new AbortController().signal,
      },
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.supermemory.ai/ns/krypton%3Abot-1/search",
    );
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});

describe("bundledMemoryEndpoint", () => {
  const local = (baseUrl: string) => ({ mode: "local", baseUrl });
  const allowed = "http://localhost:6767/memory";

  it("matches only the configured origin and path prefix of a local Supermemory", () => {
    expect(bundledMemoryEndpoint("supermemory", local(allowed), allowed)).toBe(true);
    expect(bundledMemoryEndpoint("supermemory", local(`${allowed}/`), allowed)).toBe(true);
    expect(bundledMemoryEndpoint("supermemory", local(`${allowed}/v4`), allowed)).toBe(true);
    for (const baseUrl of [
      "http://localhost:6767",
      "http://localhost:6767/memoryx",
      "http://localhost:6767/memory/../admin",
      "https://localhost:6767/memory",
      "http://127.0.0.1:6767/memory",
      "http://[::1]:6767/memory",
      "http://10.0.2.2:5000/memory",
      "http://user:pass@localhost:6767/memory",
      "http://localhost:6767/memory?x=1",
    ]) {
      expect({
        baseUrl,
        ok: bundledMemoryEndpoint("supermemory", local(baseUrl), allowed),
      }).toEqual({ baseUrl, ok: false });
    }
  });

  it("never matches without configuration, for other providers, or in cloud mode", () => {
    expect(bundledMemoryEndpoint("supermemory", local(allowed), undefined)).toBe(false);
    expect(bundledMemoryEndpoint("supermemory", local(allowed), " ")).toBe(false);
    expect(bundledMemoryEndpoint("honcho", local(allowed), allowed)).toBe(false);
    expect(bundledMemoryEndpoint("supermemory", { mode: "cloud", baseUrl: allowed }, allowed)).toBe(
      false,
    );
  });
});

describe("bundledMemoryKeyMatches", () => {
  const keyFile = () => {
    const path = join(mkdtempSync(join(tmpdir(), "bundled-memory-")), "api-key");
    writeFileSync(path, "bundled_generated_key\n");
    return path;
  };

  it("needs the exact key from the file when one is configured", () => {
    const path = keyFile();
    expect(bundledMemoryKeyMatches({ apiKey: "bundled_generated_key" }, path)).toBe(true);
    expect(bundledMemoryKeyMatches({ apiKey: "bundled_generated_kex" }, path)).toBe(false);
    expect(bundledMemoryKeyMatches({ apiKey: "sm_fake_key" }, path)).toBe(false);
    expect(bundledMemoryKeyMatches({}, path)).toBe(false);
    expect(bundledMemoryKeyMatches({ apiKey: "x" }, join(tmpdir(), "missing-key-file"))).toBe(
      false,
    );
    expect(bundledMemoryKeyMatches({ apiKey: "anything" }, undefined)).toBe(true);
  });

  it("disables a saved bundled connection whose key does not match", async () => {
    vi.stubEnv("KRYPTON_BUNDLED_MEMORY_ENDPOINT", "http://localhost:6767");
    vi.stubEnv("KRYPTON_BUNDLED_MEMORY_KEY_FILE", keyFile());
    vi.stubGlobal("fetch", vi.fn());
    const local = { mode: "local" as const, baseUrl: "http://localhost:6767" };
    const wrong = resolverFor(JSON.stringify({ apiKey: "sm_fake_key" }), local);
    await expect(wrong.resolver.resolve("workspace-1")).resolves.toBeNull();
    // The operator opt-in does not lift the key requirement for the bundled store.
    const wrongWithFlag = resolverFor(JSON.stringify({ apiKey: "sm_fake_key" }), {
      ...local,
      allowPrivateEndpoint: true,
    });
    await expect(wrongWithFlag.resolver.resolve("workspace-1")).resolves.toBeNull();
    const right = resolverFor(JSON.stringify({ apiKey: "bundled_generated_key" }), local);
    expect((await right.resolver.resolve("workspace-1"))?.provider.describe().id).toBe(
      "supermemory",
    );
  });
});
