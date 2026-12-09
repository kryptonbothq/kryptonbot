// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { createRepos } from "@krypton/db";
import { expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createBotRemoval } from "./bot-removal.js";

const { destroyBot } = vi.hoisted(() => ({ destroyBot: vi.fn() }));
vi.mock("@krypton/adapters", () => ({ destroyBot }));
vi.mock("@krypton/db", () => ({ requireSpaceOwner: vi.fn() }));

it("returns the transaction's removed group IDs without consulting a preview", async () => {
  const actor = {
    userId: "user-fixture",
    spaceId: "space-fixture",
    email: "fixture@example.test",
    isDeploymentOwner: false,
  };
  const bot = { id: "bot-fixture", ...actor };
  const result = { removedGroupIds: ["group-fixture"] };
  destroyBot.mockResolvedValueOnce(result);
  const repos = { getBot: vi.fn().mockResolvedValue(bot) };
  const remove = createBotRemoval(
    {} as RouterDeps,
    repos as unknown as ReturnType<typeof createRepos>,
  );
  await expect(remove(actor, bot.id, { deleteMemories: false })).resolves.toBe(result);
  expect(repos.getBot).toHaveBeenCalledWith(actor, bot.id, { includeArchived: true });
  expect(destroyBot).toHaveBeenCalledWith(
    expect.anything(),
    bot,
    expect.objectContaining({ userId: actor.userId, spaceId: actor.spaceId }),
    {
      deleteMemories: false,
    },
  );
});
