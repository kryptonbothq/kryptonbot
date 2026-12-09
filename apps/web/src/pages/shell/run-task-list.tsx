// Added for the Krypton fork, October 2026: rows for the running-tasks popover.
import type { BotAvatarSet, Run } from "@krypton/contracts";
import { isActive, isAgedStuckWork, isRetryableError } from "@krypton/core";
import { runStatusLabel } from "@krypton/i18n/activity";
import { BotAvatar } from "@krypton/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useSpaceQueries } from "../../lib/query/query";
import type { RunTask } from "../../lib/run-tasks";
import { formatElapsed, liveRunTasks } from "../../lib/run-tasks";
import { statusTone } from "../space/ActivityList";
import { FALLBACK_BOT_COLOR } from "./chat/chat-shared";

export type BotLook = { color: string; avatarSet?: BotAvatarSet };
const NONE: never[] = [];
const ELAPSED_TICK_MS = 10_000;

const runsPoll = {
  refetchInterval: (query: { state: { error: unknown } }) =>
    query.state.error && !isRetryableError(query.state.error) ? false : 15_000,
} as const;

function TaskRow({
  task,
  look,
  now,
  onOpen,
}: {
  task: RunTask;
  look: BotLook | undefined;
  now: number;
  onOpen: ((task: RunTask) => void) | undefined;
}) {
  const { t } = useLingui();
  const label = runStatusLabel(task.status);
  const elapsed = task.startedAt && isActive(task.status) ? formatElapsed(task.startedAt, now) : "";
  const body = (
    <>
      <BotAvatar
        avatarSet={look?.avatarSet}
        color={look?.color ?? FALLBACK_BOT_COLOR}
        identity={task.botId}
        size={24}
      />
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block truncate text-body font-medium text-foreground">
          {task.botName}
        </span>
        <span dir="auto" className="block truncate text-body-sm text-muted-foreground">
          {task.origin}
        </span>
      </span>
      <span
        className={`shrink-0 text-label ${isAgedStuckWork(task.status, task.updatedAt) ? "text-warning" : statusTone(task.status)}`}
      >
        {label}
        {elapsed ? <span className="text-muted-foreground"> · {elapsed}</span> : null}
      </span>
    </>
  );
  // A run in the chat that is already open has nowhere to go: show it as status, not a button.
  if (!onOpen)
    return (
      <div data-testid="run-task-row" className="flex w-full items-center gap-2.5 px-2 py-2">
        {body}
      </div>
    );
  return (
    <button
      type="button"
      data-testid="run-task-row"
      aria-label={t`Open ${task.botName}: ${task.origin} — ${label}`}
      onClick={() => onOpen(task)}
      className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    >
      {body}
    </button>
  );
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ELAPSED_TICK_MS);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

export function RunTaskRows({
  tasks,
  botLook,
  onOpen,
  canOpen = () => true,
}: {
  tasks: readonly RunTask[];
  botLook: (botId: string) => BotLook | undefined;
  onOpen: (task: RunTask) => void;
  canOpen?: (task: RunTask) => boolean;
}) {
  const now = useNow();
  return (
    <ul className="flex flex-col">
      {tasks.map((task) => (
        <li key={task.runId}>
          <TaskRow
            task={task}
            look={botLook(task.botId)}
            now={now}
            onOpen={canOpen(task) ? onOpen : undefined}
          />
        </li>
      ))}
    </ul>
  );
}

/** The popover under the transcript's Working indicator: the thread's running runs. */
export function WorkingTasksPopover({
  runs,
  botName,
  botLook,
  groupId,
  onOpen,
  canOpen,
}: {
  runs: readonly Run[];
  botName: (botId: string) => string | undefined;
  botLook: (botId: string) => BotLook | undefined;
  groupId: string | null;
  onOpen: (task: RunTask) => void;
  canOpen: (task: RunTask) => boolean;
}) {
  const queries = useSpaceQueries();
  const active = useQuery(
    queries.runs.list.queryOptions({ input: { filter: "active" }, ...runsPoll }),
  );
  const tasks = useMemo(
    () => liveRunTasks(runs, active.data?.runs ?? NONE, botName, groupId),
    [runs, active.data, botName, groupId],
  );
  return <RunTaskRows tasks={tasks} botLook={botLook} onOpen={onOpen} canOpen={canOpen} />;
}
