// Modified for the Krypton fork, December 2026: ticket work does not hold a chat.
import { expect, it } from "vitest";
import { runHoldsChat } from "./chat-holding-runs.js";

it.each([
  ["user", null, true],
  ["bot_message", null, true],
  ["routine", { inChat: true }, true],
  ["routine", { inChat: false }, false],
  ["tickets", null, false],
])("a %s run (routine %j) holds its chat: %s", (trigger, routine, holds) => {
  expect(runHoldsChat({ trigger, routine })).toBe(holds);
});
