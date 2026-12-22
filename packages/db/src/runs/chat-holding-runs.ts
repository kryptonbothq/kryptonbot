import { BACKGROUND_RUN_TRIGGERS, isBackgroundRunTrigger } from "@krypton/core";
import type { Prisma } from "../database/client.js";

/**
 * A routine that runs alongside its chat is its own run: it never makes a message, a follow-up
 * turn or a routine that runs in the chat wait for it. Every other active run does.
 *
 * Krypton fork: nor does ticket work. It never writes in the chat and takes no message mid-run, so
 * back-to-back tickets kept a person's message, or a teammate's, waiting for hours.
 */
export const HOLDS_CHAT: Prisma.RunWhereInput = {
  NOT: [
    { trigger: "routine", routine: { is: { inChat: false } } },
    { trigger: { in: [...BACKGROUND_RUN_TRIGGERS] } },
  ],
};

/** The same rule for a run already read with its routine's `inChat`. */
export function runHoldsChat(run: {
  trigger: string | null;
  routine?: { inChat: boolean } | null;
}): boolean {
  if (isBackgroundRunTrigger(run.trigger)) return false;
  return !(run.trigger === "routine" && run.routine && !run.routine.inChat);
}
