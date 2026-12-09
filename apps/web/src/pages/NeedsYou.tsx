// Added for the Krypton fork, October 2026: a "Needs you" list under Routines in the bot side panel, so
// a bot waiting on a takeover or an answer is visible from any chat instead of silently holding its line.
import type { Bot, RunActivityRow } from "@krypton/contracts";
import { Trans } from "@lingui/react/macro";
import { useEffect, useMemo, useState } from "react";
import { waitingOnUser } from "../lib/needs-you";
import { rpc } from "../lib/query/rpc";
import { ActivityRow } from "./space/ActivityList";

const POLL_MS = 15_000;

export function NeedsYou({
  bots = [],
  onOpenRun,
  refreshKey,
}: {
  /** The space's bots, so each row's avatar keeps its bot's color and avatar set. */
  bots?: Bot[];
  onOpenRun: (run: RunActivityRow) => void;
  /** Changes when the open chat's run changes state (e.g. it was answered): re-poll right away. */
  refreshKey?: string;
}) {
  const [runs, setRuns] = useState<RunActivityRow[] | null>(null);
  const botsById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot])), [bots]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const active = await rpc.runs.list({ filter: "active" });
        if (!cancelled) setRuns(waitingOnUser(active.runs));
      } catch {
        // Keep the last good list on a transient failure.
      } finally {
        if (!cancelled) timer = window.setTimeout(() => void tick(), POLL_MS);
      }
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [refreshKey]);

  if (runs === null) return null;
  return (
    <section data-testid="needs-you" aria-labelledby="needs-you-heading">
      <div className="mt-[30px] mb-2 flex items-center gap-2">
        <h2 id="needs-you-heading" className="text-body font-normal text-muted-foreground">
          <Trans>Needs you</Trans>
        </h2>
        {runs.length > 0 ? (
          <span className="rounded-full bg-warning/15 px-2 py-0.5 text-label font-medium text-warning">
            {runs.length}
          </span>
        ) : null}
      </div>
      {runs.length === 0 ? (
        <p className="px-2.5 text-body-sm text-muted-foreground/80">
          <Trans>No bot is waiting on you.</Trans>
        </p>
      ) : (
        runs.map((run) => (
          <ActivityRow
            key={run.runId}
            run={run}
            bot={botsById.get(run.botId)}
            onOpen={() => onOpenRun(run)}
            opensQuestion
          />
        ))
      )}
    </section>
  );
}
