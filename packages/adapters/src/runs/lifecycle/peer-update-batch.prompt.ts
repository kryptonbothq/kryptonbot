// Modified for the Krypton fork, December 2026: a busy bot reads its waiting updates in one turn.

/** The first update's own prompt stays first and unchanged, so whatever reads it still can. */
export function batchedPeerUpdatesPrompt(first: string, others: readonly string[]): string {
  return [
    first,
    `${others.length} more ${others.length === 1 ? "update" : "updates"} from your user's bots arrived while you were busy. They follow, oldest first. Handle all of them, including the one above, in this one turn: act on each as its own note says, and write one combined reply that covers every one and names the bot each came from. Where a later update replaces an earlier one, use the later one. Reply NO_RESPONSE only if it is right for all of them.`,
    ...others,
  ].join("\n\n---\n\n");
}
