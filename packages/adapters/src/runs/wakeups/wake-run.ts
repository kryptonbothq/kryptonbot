// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { JobPublisher } from "@krypton/adapter-kit";
import { runContinueJob } from "@krypton/adapter-kit";
import { getLogger } from "@krypton/logging";

/**
 * Nudges a committed run to start now, or at `at`. It never rejects: the run row is the durable
 * record and recovery starts a run whose nudge was lost, so a failed nudge must not fail the
 * work that recorded the run. `keepExisting` leaves a wake time the run already has.
 */
export async function wakeRun(
  jobs: Pick<JobPublisher, "enqueue">,
  runId: string,
  options: { at?: Date; keepExisting?: boolean } = {},
): Promise<void> {
  try {
    await jobs.enqueue({
      ...runContinueJob(runId),
      ...(options.at ? { availableAt: options.at } : {}),
      ...(options.keepExisting ? { keepExisting: true } : {}),
    });
  } catch (error) {
    getLogger().error("run wake failed", error, { "run.id": runId });
  }
}
