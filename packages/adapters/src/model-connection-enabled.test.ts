import type { PrismaClient } from "@krypton/db";
import { describe, expect, it, vi } from "vitest";
import { findConnectedModelCredential } from "./models/model-selection.js";

const actor = { userId: "u", spaceId: "s" };
const row = (id: string, priority: number, enabled: boolean) => ({
  id,
  userId: "u",
  provider: "anthropic",
  label: id,
  secretId: `secret-${id}`,
  priority,
  enabled,
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

function prismaWith(rows: ReturnType<typeof row>[]) {
  return {
    userModelPreference: { findMany: vi.fn(async () => []) },
    userModelCredential: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => {
        const found = rows.find((entry) => entry.id === where.id);
        return found ? { ...found, userPreferences: [] } : null;
      }),
      findMany: vi.fn(async ({ where }: { where: { enabled?: boolean } }) =>
        rows.filter((entry) => where.enabled === undefined || entry.enabled === where.enabled),
      ),
    },
  } as unknown as PrismaClient;
}

const noSecrets = { load: async () => "" };

describe("a role row pinned to a connection", () => {
  it("runs on it while it is on", async () => {
    const prisma = prismaWith([row("pinned", 0, true), row("other", 1, true)]);
    const found = await findConnectedModelCredential(
      prisma,
      noSecrets,
      actor,
      "anthropic",
      "claude-x",
      { credentialId: "pinned" },
    );
    expect(found?.id).toBe("pinned");
  });

  it("moves to the provider's next connection that is on once it is switched off", async () => {
    const prisma = prismaWith([row("pinned", 0, false), row("off", 1, false), row("on", 2, true)]);
    const found = await findConnectedModelCredential(
      prisma,
      noSecrets,
      actor,
      "anthropic",
      "claude-x",
      { credentialId: "pinned" },
    );
    expect(found?.id).toBe("on");
  });

  it("finds nothing when every connection of the provider is off", async () => {
    const prisma = prismaWith([row("pinned", 0, false)]);
    await expect(
      findConnectedModelCredential(prisma, noSecrets, actor, "anthropic", "claude-x", {
        credentialId: "pinned",
      }),
    ).resolves.toBeNull();
  });
});
