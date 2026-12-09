import { describe, expect, it, vi } from "vitest";
import { contextUsedTokens, threadContextUsage } from "./krypton-context-usage.js";

const tokens = {
  inputTokens: 1_000,
  outputTokens: 600,
  cacheReadTokens: 40_000,
  cacheWriteTokens: 2_000,
  reasoningTokens: 100,
};

describe("contextUsedTokens", () => {
  it("adds prompt, cache and the visible reply", () => {
    expect(contextUsedTokens(tokens)).toBe(43_500);
  });

  it("is unknown without an input count and tolerates missing buckets", () => {
    expect(contextUsedTokens({ ...tokens, inputTokens: null })).toBeNull();
    expect(
      contextUsedTokens({
        inputTokens: 10,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        reasoningTokens: null,
      }),
    ).toBe(10);
  });
});

function fakePrisma(opts: { message?: unknown; runs?: unknown[]; usage?: unknown }) {
  return {
    message: { findFirst: vi.fn(async () => opts.message ?? null) },
    run: { findMany: vi.fn(async () => opts.runs ?? []) },
    usageRecord: { findFirst: vi.fn(async () => opts.usage ?? null) },
  };
}
const scope = { spaceId: "s", userId: "u", threadId: "t" };

describe("threadContextUsage", () => {
  it("is null for an empty or cleared chat", async () => {
    const prisma = fakePrisma({});
    expect(await threadContextUsage(prisma as never, scope)).toBeNull();
    expect(prisma.run.findMany).not.toHaveBeenCalled();
  });

  it("reads the latest main answer call of the chat's runs, scoped to the member", async () => {
    const createdAt = new Date("2026-10-30T09:00:00Z");
    const prisma = fakePrisma({
      message: { createdAt },
      runs: [{ id: "r2", modelProvider: "anthropic", modelId: "claude", modelCredentialId: "c1" }],
      usage: {
        ...tokens,
        runId: "r2",
        provider: "anthropic",
        model: "claude-served",
        modelCredentialId: null,
        createdAt: new Date("2026-10-30T10:00:00Z"),
      },
    });
    expect(await threadContextUsage(prisma as never, scope)).toEqual({
      provider: "anthropic",
      model: "claude-served",
      runProvider: "anthropic",
      runModel: "claude",
      modelCredentialId: "c1",
      usedTokens: 43_500,
      recordedAt: "2026-10-30T10:00:00.000Z",
    });
    expect(prisma.run.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { spaceId: "s", threadId: "t", createdAt: { gte: createdAt } },
      }),
    );
    expect(prisma.usageRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          spaceId: "s",
          userId: "u",
          runId: { in: ["r2"] },
          operationKind: "answer",
          agentId: null,
        }),
      }),
    );
  });
});
