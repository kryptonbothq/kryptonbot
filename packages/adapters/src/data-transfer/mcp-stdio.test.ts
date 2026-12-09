import { describe, expect, it, vi } from "vitest";
import { mcpArgsOf } from "./export.js";
import { importMcpServer, mcpImportNeedsAdmin } from "./import.js";

const secrets = (text: string) => ({ load: vi.fn(async () => text) });
const deps = (secret: unknown, store?: unknown) =>
  ({
    prisma: { secret: { findUnique: vi.fn(async () => secret) } },
    secrets: store,
  }) as never;

describe("MCP stdio in data transfer", () => {
  it("needs an admin for stdio or any server that carries a command", () => {
    expect(mcpImportNeedsAdmin({ transport: "stdio", command: null })).toBe(true);
    expect(mcpImportNeedsAdmin({ transport: " STDIO ", command: "npx" })).toBe(true);
    expect(mcpImportNeedsAdmin({ transport: "weird", command: "npx" })).toBe(true);
    expect(mcpImportNeedsAdmin({ transport: "streamable_http", command: null })).toBe(false);
    expect(mcpImportNeedsAdmin({ transport: "sse", command: "  " })).toBe(false);
  });

  it("exports the arguments held in the encrypted secret", async () => {
    const server = { id: "s1", secretId: "k1", args: [] };
    const store = secrets(JSON.stringify({ args: ["-y", "pkg"] }));
    expect(await mcpArgsOf(deps({ id: "k1", ciphertext: "c" }, store), server)).toEqual([
      "-y",
      "pkg",
    ]);
  });

  it("falls back to the legacy column when there is no secret, store or readable material", async () => {
    const legacy = { id: "s1", secretId: null, args: ["a"] };
    expect(await mcpArgsOf(deps(null), legacy)).toEqual(["a"]);
    const withSecret = { id: "s1", secretId: "k1", args: ["old"] };
    expect(await mcpArgsOf(deps({ id: "k1", ciphertext: "c" }), withSecret)).toEqual(["old"]);
    expect(
      await mcpArgsOf(deps({ id: "k1", ciphertext: "c" }, secrets("not json")), withSecret),
    ).toEqual(["old"]);
    expect(await mcpArgsOf(deps(null, secrets("{}")), withSecret)).toEqual(["old"]);
  });
});

describe("importing an MCP server's stdio arguments", () => {
  const line = {
    sid: "s1",
    slug: "docs",
    name: "Docs",
    description: "",
    transport: "stdio",
    endpoint: null,
    command: "npx",
    args: ["-y", "pkg"],
    updatedAt: null,
  };
  const httpLine = { ...line, transport: "streamable_http", command: null };
  const setup = (withSecrets: boolean, failCommit = false) => {
    const created: Record<string, unknown>[] = [];
    const secretRows: Record<string, unknown>[] = [];
    const tx = {
      secret: { create: vi.fn(async ({ data }) => secretRows.push(data)) },
      mcpServer: {
        create: vi.fn(async ({ data }) => {
          if (failCommit) throw new Error("commit failed");
          created.push(data);
          return { id: "m1" };
        }),
      },
    };
    const prisma = {
      dataTransferMapping: { findUnique: vi.fn(async () => null) },
      user: { findUnique: vi.fn(async () => ({ email: "a@x.test", emailVerified: true })) },
      mcpServer: { findMany: vi.fn(async () => []), create: tx.mcpServer.create },
      secret: { count: vi.fn(async () => (failCommit ? 0 : 1)) },
      botSecret: { count: vi.fn(async () => 0) },
      vaultCredential: { count: vi.fn(async () => 0) },
      integrationProviderConfig: { count: vi.fn(async () => 0) },
      $transaction: vi.fn(async (fn) => fn(tx)),
    };
    const put = vi.fn(async () => ({ id: "sec1", ciphertext: "enc" }));
    const del = vi.fn(async () => undefined);
    const ctx = {
      userId: "u1",
      deps: {
        prisma,
        env: { ADMIN_EMAILS: "a@x.test" },
        secrets: withSecrets ? { put, delete: del } : undefined,
      },
    };
    return { ctx: ctx as never, created, secretRows, put, del };
  };

  it("keeps the arguments in the encrypted secret, never the plaintext column", async () => {
    const { ctx, created, secretRows, put } = setup(true);
    const result = await importMcpServer(ctx, "sp1", {
      ...line,
      transport: "streamable_http",
      command: null,
    } as never);
    expect(result.outcome).toBe("created");
    expect(put).toHaveBeenCalledWith(JSON.stringify({ args: line.args }), expect.anything());
    expect(created[0]).toMatchObject({ args: [], hasArgs: true, secretId: "sec1" });
    expect(secretRows[0]).toMatchObject({ id: "sec1", kind: "mcp", spaceId: "sp1" });
  });

  it("stores nothing for a server without arguments", async () => {
    const { ctx, created, put } = setup(true);
    await importMcpServer(ctx, "sp1", {
      ...line,
      transport: "sse",
      command: null,
      args: [],
    } as never);
    expect(put).not.toHaveBeenCalled();
    expect(created[0]).toMatchObject({ args: [], hasArgs: false, secretId: undefined });
  });

  it("keeps the arguments in the legacy column when no secret store is configured", async () => {
    const { ctx, created, secretRows } = setup(false);
    const result = await importMcpServer(ctx, "sp1", httpLine as never);
    expect(result.outcome).toBe("created");
    expect(created[0]).toMatchObject({ args: line.args, hasArgs: true });
    expect(created[0]?.secretId).toBeUndefined();
    expect(secretRows).toHaveLength(0);
  });

  // Krypton fork: unsafe endpoints never come in through an archive.
  it("skips a remote server on a private or credential-bearing address", async () => {
    for (const endpoint of [
      "https://10.0.0.5/mcp",
      "http://169.254.169.254/latest",
      "https://127.0.0.1/mcp",
      "http://93.184.216.34/mcp",
      "https://93.184.216.34/mcp?api_key=secret",
    ]) {
      const { ctx, created } = setup(true);
      const result = await importMcpServer(ctx, "sp1", {
        ...httpLine,
        endpoint,
        args: [],
      } as never);
      expect(result, endpoint).toMatchObject({ outcome: "skipped", reason: "invalid_row" });
      expect(created).toHaveLength(0);
    }
    const { ctx, created } = setup(true);
    const ok = await importMcpServer(ctx, "sp1", {
      ...httpLine,
      endpoint: "https://93.184.216.34/mcp",
      args: [],
    } as never);
    expect(ok.outcome).toBe("created");
    expect(created).toHaveLength(1);
  });

  it("removes the prepared secret when the transaction fails to commit", async () => {
    const { ctx, put, del, created } = setup(true, true);
    await expect(importMcpServer(ctx, "sp1", httpLine as never)).rejects.toThrow("commit failed");
    expect(put).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(0);
    expect(del).toHaveBeenCalledWith("enc", expect.objectContaining({ recordId: "sec1" }));
  });
});
