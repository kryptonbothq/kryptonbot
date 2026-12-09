import { describe, expect, it, vi } from "vitest";
import {
  catalogMcpCallsThisMonth,
  catalogMcpCallsWhere,
  utcMonthStart,
} from "./krypton-mcp-calls.js";

describe("catalog MCP calls this month", () => {
  it("starts the month at UTC midnight on the 1st", () => {
    expect(utcMonthStart(new Date("2026-11-05T23:30:00-05:00")).toISOString()).toBe(
      "2026-11-01T00:00:00.000Z",
    );
  });

  it("matches only this month's real tool calls of the catalog servers", () => {
    const where = catalogMcpCallsWhere({
      spaceId: "s1",
      botIds: ["b1"],
      slugs: ["linear"],
      now: new Date("2026-11-05T10:00:00Z"),
    });
    expect(where).toEqual({
      spaceId: "s1",
      botId: { in: ["b1"] },
      type: "agent.tool.called",
      createdAt: { gte: new Date("2026-11-01T00:00:00Z") },
      OR: [{ payload: { path: ["name"], string_starts_with: "mcp__linear__" } }],
      NOT: { OR: [{ payload: { path: ["name"], equals: "mcp__linear__unavailable" } }] },
    });
  });

  it("counts nothing without a catalog server and asks only about installed ones", async () => {
    const count = vi.fn(async (_args: { where: { OR?: unknown[] } }) => 7);
    const db = {
      mcpServer: { findMany: vi.fn(async () => [] as Array<{ slug: string }>) },
      bot: { findMany: vi.fn(async () => [{ id: "b1" }]) },
      event: { count },
    };
    const scope = { spaceId: "s1", userId: "u1", servers: { userId: "u1" } };
    expect(await catalogMcpCallsThisMonth(db, scope)).toBe(0);
    expect(count).not.toHaveBeenCalled();
    expect(db.mcpServer.findMany).toHaveBeenCalledWith({
      where: { AND: [{ userId: "u1" }, { installId: { not: null } }] },
      select: { slug: true },
    });
    db.mcpServer.findMany.mockResolvedValue([{ slug: "linear" }, { slug: "linear" }]);
    expect(await catalogMcpCallsThisMonth(db, scope)).toBe(7);
    expect(count.mock.calls[0]?.[0]?.where.OR).toHaveLength(1);
  });
});
