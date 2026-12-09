// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { JobPublisher, JobTransaction } from "@krypton/adapter-kit";
import { runForgetSecretsJob } from "@krypton/adapter-kit";
import { waitExpireAfterMs } from "@krypton/core";
import { expireWaitHoldingSecrets } from "../runs/lifecycle/stuck-work.js";

/** A paused run may keep its run-only logins and codes only until the expiry. Commits with the pause. */
export function scheduleRunSecretsExpiry(
  jobs: JobPublisher,
  runId: string,
): (tx: JobTransaction) => Promise<void> {
  return (tx) =>
    jobs.enqueueIn(tx, runForgetSecretsJob(runId, new Date(Date.now() + waitExpireAfterMs())));
}

export async function expireRunSecrets(
  deps: Parameters<typeof expireWaitHoldingSecrets>[0],
  runId: string,
): Promise<void> {
  const later = await expireWaitHoldingSecrets(deps, runId);
  if (later) await deps.jobs.enqueue(runForgetSecretsJob(runId, later));
}
