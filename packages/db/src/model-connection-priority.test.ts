import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "./database/client.js";
import {
  chooseModelCredential,
  defaultModelCredentialCandidates,
  failoverModelCredentials,
  listProviderModelCredentials,
  modelCredentialPriorityOrder,
  moveRolePrimariesToConnection,
  nextModelCredentialPriority,
  primaryConnectionMoves,
  reorderModelCredentials,
  resolveBotModelCredentialPin,
} from "./models/model-credentials.js";

const at = (ms: number) => new Date(ms);
const connection = (id: string, priority: number, provider = "anthropic", updated = 0) => ({
  id,
  provider,
  priority,
  createdAt: at(0),
  updatedAt: at(updated),
});
const preference = (credential: ReturnType<typeof connection>, modelId: string, updated = 0) => ({
  credential,
  modelId,
  thinkingLevel: null,
  updatedAt: at(updated),
});
const chosenId = (choice: ReturnType<typeof chooseModelCredential>) =>
  choice?.source === "preference" ? choice.preference.credential.id : choice?.credential.id;

describe("chooseModelCredential with the member's connection order", () => {
  const work = connection("work", 1, "anthropic", 9);
  const work2 = connection("work2", 0, "anthropic", 1);

  it("uses the primary (lowest priority) over a more recently changed connection", () => {
    expect(
      chosenId(
        chooseModelCredential({
          provider: "anthropic",
          modelId: "claude-opus",
          preferences: [preference(work, "claude-opus", 99)],
          credentials: [work, work2],
        }),
      ),
    ).toBe("work2");
  });

  it("serves a pinned connection first", () => {
    expect(
      chosenId(
        chooseModelCredential({
          provider: "anthropic",
          modelId: "claude-opus",
          preferences: [],
          credentials: [work, work2],
          pinnedCredentialId: "work",
        }),
      ),
    ).toBe("work");
  });

  it("ignores a pin that is gone or belongs to another provider", () => {
    const openai = connection("openai", 2, "openai");
    for (const pinnedCredentialId of ["missing", "openai"]) {
      expect(
        chosenId(
          chooseModelCredential({
            provider: "anthropic",
            preferences: [],
            credentials: [work, work2, openai],
            pinnedCredentialId,
          }),
        ),
      ).toBe("work2");
    }
  });

  it("keeps the saved-model owner as the tie-break among equal priorities", () => {
    const left = connection("left", 0, "anthropic", 5);
    const right = connection("right", 0, "anthropic", 1);
    expect(
      chosenId(
        chooseModelCredential({
          provider: "anthropic",
          modelId: "claude-sonnet",
          preferences: [preference(left, "claude-opus", 9), preference(right, "claude-sonnet", 1)],
          credentials: [left, right],
        }),
      ),
    ).toBe("right");
  });

  it("keeps a custom server's own model on the connection that saved it", () => {
    const first = connection("first", 0, "openai-compatible");
    const second = connection("second", 1, "openai-compatible");
    expect(
      chosenId(
        chooseModelCredential({
          provider: "openai-compatible",
          modelId: "local-llama",
          preferences: [preference(second, "local-llama")],
          credentials: [first, second],
        }),
      ),
    ).toBe("second");
  });
});

describe("failoverModelCredentials", () => {
  it("lists the provider's other connections in priority order, never the active one", () => {
    const credentials = [
      connection("c", 3),
      connection("openai", 0, "openai"),
      connection("a", 1),
      connection("b", 2),
    ];
    expect(
      failoverModelCredentials({ provider: "anthropic", activeCredentialId: "a", credentials }).map(
        (item) => item.id,
      ),
    ).toEqual(["b", "c"]);
  });

  it("never moves up the order from a pinned connection", () => {
    const credentials = [connection("primary", 0), connection("pinned", 1), connection("last", 2)];
    expect(
      failoverModelCredentials({
        provider: "anthropic",
        activeCredentialId: "pinned",
        credentials,
      }).map((item) => item.id),
    ).toEqual(["last"]);
  });

  it("hands a ChatGPT sign-in to the next OpenAI key in order when it serves the model", () => {
    const credentials = [
      connection("key-above", 0, "openai"),
      connection("codex", 1, "openai-codex"),
      connection("claude", 2, "anthropic"),
      connection("key-below", 3, "openai"),
    ];
    const ids = (activeCredentialId: string, provider: string, servesModel?: () => boolean) =>
      failoverModelCredentials({ provider, activeCredentialId, credentials, servesModel }).map(
        (item) => item.id,
      );
    expect(ids("codex", "openai-codex", () => true)).toEqual(["key-below"]);
    expect(ids("codex", "openai-codex", () => false)).toEqual([]);
    expect(ids("key-above", "openai", () => true)).toEqual(["codex", "key-below"]);
    // Another vendor never chains in.
    expect(ids("claude", "anthropic", () => true)).toEqual([]);
  });

  it("never fails over between custom servers", () => {
    expect(
      failoverModelCredentials({
        provider: "openai-compatible",
        activeCredentialId: "a",
        credentials: [
          connection("a", 0, "openai-compatible"),
          connection("b", 1, "openai-compatible"),
        ],
      }),
    ).toEqual([]);
  });
});

describe("a switched-off connection", () => {
  const off = <C extends ReturnType<typeof connection>>(credential: C) => ({
    ...credential,
    enabled: false,
  });

  it("is never picked: the next connection that is on serves the provider", () => {
    const first = off(connection("first", 0));
    const second = connection("second", 1);
    expect(
      chosenId(
        chooseModelCredential({
          provider: "anthropic",
          modelId: "claude-opus",
          // Even the connection that owns the model is skipped while off.
          preferences: [preference(first, "claude-opus", 9)],
          credentials: [first, second],
        }),
      ),
    ).toBe("second");
  });

  it("ignores a bot's pin to it", () => {
    const pinned = off(connection("pinned", 0));
    expect(
      chosenId(
        chooseModelCredential({
          provider: "anthropic",
          preferences: [],
          credentials: [pinned, connection("other", 1)],
          pinnedCredentialId: "pinned",
        }),
      ),
    ).toBe("other");
  });

  it("leaves nothing to pick when every connection of the provider is off", () => {
    expect(
      chooseModelCredential({
        provider: "anthropic",
        preferences: [],
        credentials: [off(connection("a", 0)), off(connection("b", 1))],
      }),
    ).toBeNull();
  });

  it("is skipped by failover, which moves to the next connection on in priority order", () => {
    const credentials = [
      connection("active", 0),
      off(connection("off", 1)),
      connection("next", 2),
      off(connection("off-too", 3)),
      connection("last", 4),
    ];
    expect(
      failoverModelCredentials({
        provider: "anthropic",
        activeCredentialId: "active",
        credentials,
      }).map((item) => item.id),
    ).toEqual(["next", "last"]);
  });

  it("keeps its place, so a limit below it never moves a run up the list", () => {
    const credentials = [connection("top", 0), off(connection("off", 1)), connection("low", 2)];
    expect(
      failoverModelCredentials({ provider: "anthropic", activeCredentialId: "low", credentials }),
    ).toEqual([]);
  });

  it("is never a candidate for a new main model", () => {
    const first = off(connection("first", 0));
    const second = connection("second", 1);
    expect(
      defaultModelCredentialCandidates({
        provider: "anthropic",
        modelId: "claude-opus",
        preferences: [preference(first, "claude-opus")],
        credentials: [first, second],
      }).map((item) => item.id),
    ).toEqual(["second"]);
  });

  it("is left out of the provider's connections a run reads for failover", async () => {
    const findMany = vi.fn(async () => []);
    await listProviderModelCredentials(
      { userModelCredential: { findMany } } as unknown as PrismaClient,
      { userId: "u", spaceId: "s" },
      "anthropic",
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ enabled: true }) }),
    );
  });
});

describe("reorderModelCredentials", () => {
  it("saves the listed order first and keeps connections the list left out after it", async () => {
    const updateMany = vi.fn((args: unknown) => args);
    const findMany = vi.fn().mockResolvedValue([
      { id: "a", priority: 0 },
      { id: "b", priority: 1 },
      { id: "new", priority: 2 },
    ]);
    const tx = { userModelCredential: { findMany, updateMany } };
    const $transaction = vi.fn(async (run: (client: typeof tx) => unknown) => run(tx));
    const prisma = { $transaction } as unknown as PrismaClient;

    await expect(
      reorderModelCredentials(prisma, { userId: "user", spaceId: "s" }, ["b", "someone-else", "a", "b"]),
    ).resolves.toEqual(["b", "a", "new"]);
    expect(findMany).toHaveBeenCalledWith({
      where: { userId: "user" },
      select: { id: true, priority: true },
      orderBy: modelCredentialPriorityOrder,
    });
    expect(updateMany.mock.calls.map(([args]) => args)).toEqual([
      { where: { id: "b", userId: "user" }, data: { priority: 0 } },
      { where: { id: "a", userId: "user" }, data: { priority: 1 } },
      { where: { id: "new", userId: "user" }, data: { priority: 2 } },
    ]);
  });
});

describe("nextModelCredentialPriority", () => {
  it("places a new connection after every connection the member has", async () => {
    const prisma = (last: number | null) =>
      ({
        userModelCredential: {
          findFirst: vi.fn().mockResolvedValue(last === null ? null : { priority: last }),
        },
      }) as unknown as PrismaClient;
    await expect(nextModelCredentialPriority(prisma(2), "user")).resolves.toBe(3);
    await expect(nextModelCredentialPriority(prisma(null), "user")).resolves.toBe(0);
  });
});

describe("Make primary moves the roles that followed the old primary", () => {
  it("finds each provider whose first connection changed", () => {
    const before = [
      { id: "a", provider: "anthropic" },
      { id: "o", provider: "openai" },
      { id: "b", provider: "anthropic" },
      { id: "x", provider: "openai-compatible" },
      { id: "y", provider: "openai-compatible" },
    ];
    const after = [before[2]!, before[0]!, before[1]!, before[4]!, before[3]!];
    expect(primaryConnectionMoves(before, after)).toEqual([{ from: "a", to: "b" }]);
    expect(primaryConnectionMoves(before, before)).toEqual([]);
  });

  it("moves role primaries on the old primary to the new one when it serves the model", async () => {
    const row = (role: string, modelId: string, extra = {}) => ({
      userId: "u",
      role,
      position: 0,
      provider: "anthropic",
      modelId,
      credentialId: "a",
      ...extra,
    });
    const userModelRoleChoice = {
      findMany: vi
        .fn()
        .mockResolvedValue([row("main", "claude-opus"), row("helper", "restricted")]),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn(),
    };
    const spaceModelRoleChoice = {
      findMany: vi.fn().mockResolvedValue([row("main", "claude-opus", { spaceId: "s1" })]),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn(),
    };
    const prisma = { userModelRoleChoice, spaceModelRoleChoice } as unknown as PrismaClient;

    await moveRolePrimariesToConnection(
      prisma,
      { userId: "u", spaceId: "s" },
      { from: "a", to: "b" },
      async (choice) => choice.modelId !== "restricted",
    );

    expect(userModelRoleChoice.findMany).toHaveBeenCalledWith({
      where: { userId: "u", position: 0, credentialId: "a" },
    });
    expect(userModelRoleChoice.updateMany.mock.calls).toEqual([
      [
        {
          where: { userId: "u", position: 0, credentialId: "a", role: "main" },
          data: { credentialId: "b" },
        },
      ],
    ]);
    expect(spaceModelRoleChoice.updateMany.mock.calls).toEqual([
      [
        {
          where: { userId: "u", position: 0, credentialId: "a", spaceId: "s1", role: "main" },
          data: { credentialId: "b" },
        },
      ],
    ]);
  });

  it("leaves a role alone that already lists the model on the new connection", async () => {
    const userModelRoleChoice = {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { role: "main", position: 0, provider: "anthropic", modelId: "m", credentialId: "a" },
        ]),
      findFirst: vi.fn().mockResolvedValue({ position: 1 }),
      updateMany: vi.fn(),
    };
    const prisma = {
      userModelRoleChoice,
      spaceModelRoleChoice: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaClient;
    await moveRolePrimariesToConnection(
      prisma,
      { userId: "u", spaceId: "s" },
      { from: "a", to: "b" },
      async () => true,
    );
    expect(userModelRoleChoice.updateMany).not.toHaveBeenCalled();
  });
});

describe("resolveBotModelCredentialPin", () => {
  const prismaWith = (row: { id: string } | null) =>
    ({
      userModelCredential: { findFirst: vi.fn().mockResolvedValue(row) },
    }) as unknown as PrismaClient;

  it("leaves the pin alone when the update does not name one", async () => {
    await expect(
      resolveBotModelCredentialPin(
        prismaWith(null),
        { userId: "u", spaceId: "s" },
        {
          provider: "anthropic",
          providerChanged: false,
        },
      ),
    ).resolves.toEqual({ ok: true, value: undefined });
  });

  it("clears the pin when the model moves to another provider", async () => {
    await expect(
      resolveBotModelCredentialPin(
        prismaWith(null),
        { userId: "u", spaceId: "s" },
        {
          provider: "openai",
          providerChanged: true,
        },
      ),
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("accepts only the member's own connection of the bot's provider", async () => {
    const own = prismaWith({ id: "work2" });
    await expect(
      resolveBotModelCredentialPin(
        own,
        { userId: "u", spaceId: "s" },
        {
          requested: "work2",
          provider: "anthropic",
          providerChanged: false,
        },
      ),
    ).resolves.toEqual({ ok: true, value: "work2" });
    expect(own.userModelCredential.findFirst).toHaveBeenCalledWith({
      where: { id: "work2", userId: "u", provider: "anthropic" },
      select: { id: true },
    });
    await expect(
      resolveBotModelCredentialPin(
        prismaWith(null),
        { userId: "u", spaceId: "s" },
        {
          requested: "other-users",
          provider: "anthropic",
          providerChanged: false,
        },
      ),
    ).resolves.toEqual({ ok: false });
  });
});

describe("model_connection_priority migration", () => {
  const sql = readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      "../prisma/migrations/20261031110200_model_connection_priority/migration.sql",
    ),
    "utf8",
  );

  it("is additive: new columns and indexes only", () => {
    expect(sql).not.toMatch(/\bDROP\b|\bTRUNCATE\b|^\s*DELETE\b|ALTER COLUMN/im);
    expect(sql).toMatch(/ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0/);
    expect(sql).toMatch(/ADD COLUMN "modelCredentialId" TEXT;/);
  });

  it("backfills each member's order from the order runs used before", () => {
    expect(sql).toMatch(/PARTITION BY c2\."userId"/);
    expect(sql).toMatch(/ORDER BY p\."updatedAt" DESC NULLS LAST, c2\."updatedAt" DESC/);
  });

  it("clears a bot's pin, never the bot, when its connection is removed", () => {
    expect(sql).toMatch(
      /FOREIGN KEY \("modelCredentialId"\) REFERENCES "user_model_credentials"\("id"\) ON DELETE SET NULL/,
    );
  });
});
