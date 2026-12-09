// Added for the Krypton fork, October 2026: runs blocked on the person, for the "Needs you" list.
import type { RunActivityRow } from "@krypton/contracts";

export function waitingOnUser(runs: RunActivityRow[]): RunActivityRow[] {
  return runs
    .filter((run) => run.status === "waiting_input" || run.status === "waiting_takeover")
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
}

/** `?answer=1`: after opening the chat, focus where the person answers. */
export const ANSWER_PARAM = "answer";

/** Opens the run's chat at its latest bot message (the open question) and asks for the answer focus. */
export function needsYouLink(run: RunActivityRow): string {
  const base = run.groupId ? `/app/g/${run.groupId}` : `/app/${run.botId}`;
  const params = new URLSearchParams(run.messageId ? { m: run.messageId } : {});
  params.set(ANSWER_PARAM, "1");
  return `${base}?${params}`;
}

/**
 * Focuses where the person answers: the question card's text field, else the card itself (never an
 * approve button, so a stray Enter cannot approve), else the composer.
 */
export function focusAnswer(row?: Element | null): void {
  const card = row?.querySelector<HTMLElement>("[data-needs-answer]");
  const field = card?.querySelector<HTMLElement>(":is(input, textarea):not([disabled])");
  if (card && !field && !card.hasAttribute("tabindex")) card.tabIndex = -1;
  const target =
    field ??
    card ??
    document.querySelector<HTMLElement>(
      ":not([hidden]) > textarea[data-composer-input]:not([hidden])",
    );
  target?.focus({ preventScroll: true });
}
