// Krypton fork, November 2026: what the sidebar badge and the Integrations chip count.
import type {
  CapabilityInstall,
  Connection,
  ConnectionCatalogItem,
  McpServer,
} from "@krypton/contracts";
import { expect, it, vi } from "vitest";

vi.mock("./query/rpc", () => ({ rpc: {} }));
const { connectedAppSummary } = await import("./connected-app-summary");

const item = (slug: string, connected: boolean, logo: string | null = null) =>
  ({
    connectorId: "composio",
    slug,
    name: slug,
    logo,
    connected,
    noAuth: false,
  }) as ConnectionCatalogItem;
const server = (id: string, extra: Partial<McpServer> = {}) =>
  ({
    id,
    name: id,
    endpoint: "https://mcp.example.test/mcp",
    installId: null,
    oauthStatus: "none",
    hasSecret: true,
    headerKeys: [],
    enabled: true,
    health: { status: "ok" },
    ...extra,
  }) as unknown as McpServer;

it("counts every connected kind once and puts artwork first", () => {
  const summary = connectedAppSummary({
    catalog: [item("gmail", true, "https://example.test/gmail.svg"), item("notion", false)],
    connections: [] as Connection[],
    servers: [server("custom"), server("from-plugin", { installId: "i1" })],
    sources: [{ id: "s1", name: "Docs API", kind: "api" } as CapabilityInstall],
    plugins: [],
    entries: [],
  });
  expect(summary.count).toBe(3);
  expect(summary.marks.map((mark) => mark.name)).toEqual(["gmail", "custom", "Docs API"]);
  expect(summary.marks[0]?.logo).toBe("https://example.test/gmail.svg");
  expect(summary.marks.slice(1).every((mark) => mark.logo === null)).toBe(true);
});

it("is zero with nothing connected", () => {
  const summary = connectedAppSummary({
    catalog: [item("gmail", false)],
    connections: [],
    servers: [],
    sources: [],
    plugins: [],
    entries: [],
  });
  expect(summary).toMatchObject({ count: 0, marks: [] });
});

it("counts only connected servers, but lists every one", () => {
  const summary = connectedAppSummary({
    catalog: [],
    connections: [],
    servers: [
      server("ok"),
      server("broken", { health: { status: "error" } as McpServer["health"] }),
      server("unused", {
        health: { status: "unknown" } as McpServer["health"],
        oauthStatus: "none",
      }),
    ],
    sources: [],
    plugins: [],
    entries: [],
  });
  expect(summary.count).toBe(1);
  expect(summary.listedCount).toBe(3);
});
