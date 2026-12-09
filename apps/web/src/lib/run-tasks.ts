// Added for the Krypton fork, October 2026: the running-tasks list. Reads only runs the app already
// loads (the thread's live runs and runs.list); it creates no task concept of its own.
import type { Run, RunActivityRow, RunStatus, RunTrigger } from "@krypton/contracts";
import { t } from "@lingui/core/macro";
import { activityPreview } from "@krypton/i18n/activity";

export type RunTask = {
  runId: string;
  botId: string;
  botName: string;
  groupId: string | null;
  /**
   * The run's latest bot message (runs.list's messageId); none while the run has posted no reply
   * or its row has not loaded.
   */
  messageId?: string;
  /** The run came from the open thread and its runs.list row has not loaded: its group is unknown. */
  inOpenThread?: true;
  status: RunStatus;
  trigger: RunTrigger;
  /** What started the run, as the Activity list labels it (activityPreview). */
  origin: string;
  /** The sending bot's name when another bot started the run. */
  fromBotName?: string;
  startedAt: string | null;
  updatedAt: string;
};

function taskFromActivity(row: RunActivityRow, startedAt: string | null): RunTask {
  const from = row.agentMessage?.kind === "unknown" ? undefined : row.agentMessage?.fromBotName;
  return {
    runId: row.runId,
    botId: row.botId,
    botName: row.botName,
    groupId: row.groupId,
    ...(row.messageId ? { messageId: row.messageId } : {}),
    status: row.status,
    trigger: row.trigger,
    origin: activityPreview(row),
    ...(from?.trim() ? { fromBotName: from.trim() } : {}),
    startedAt,
    updatedAt: row.updatedAt,
  };
}

/** The thread's running runs, enriched with runs.list text when that row has loaded. */
export function liveRunTasks(
  runs: readonly Run[],
  activity: readonly RunActivityRow[],
  botName: (botId: string) => string | undefined,
  /** The open group chat, when every run belongs to it: the fallback for a row not loaded yet. */
  openGroupId: string | null = null,
): RunTask[] {
  const rows = new Map(activity.map((row) => [row.runId, row]));
  return runs.map((run) => {
    const startedAt = run.startedAt ?? run.createdAt;
    const row = rows.get(run.id);
    // The Activity list's own label, so every list names a run the same way.
    if (row) return taskFromActivity(row, startedAt);
    const origin =
      run.trigger === "routine"
        ? t`Routine`
        : run.trigger === "bot_message"
          ? t`Message from another agent`
          : t`Your message`;
    return {
      runId: run.id,
      botId: run.botId,
      botName: botName(run.botId) ?? "",
      groupId: openGroupId,
      inOpenThread: true,
      status: run.status,
      trigger: run.trigger,
      origin,
      startedAt,
      updatedAt: run.createdAt,
    };
  });
}

export type TaskTarget =
  | { kind: "peer"; peerBotId: string; peerBotName: string }
  /** Jump to a message of the run's chat. */
  | { kind: "open"; to: string }
  /** No message to land on: scroll the chat to its end, without focusing the composer. `to` is the chat to open first; none means the open chat. */
  | { kind: "latest"; to?: string };

/**
 * A run another bot started opens in the bot-to-bot modal when the sender resolves to exactly one
 * bot and the open chat is the run's bot; any other run opens its own chat.
 */
export function taskTarget(
  task: RunTask,
  openBotId: string | undefined,
  bots: readonly { id: string; name: string }[],
): TaskTarget {
  if (task.trigger === "bot_message" && task.fromBotName && task.botId === openBotId) {
    const wanted = task.fromBotName.toLowerCase();
    const peers = bots.filter((bot) => bot.id !== task.botId && bot.name.toLowerCase() === wanted);
    const [peer] = peers;
    if (peer && peers.length === 1)
      return { kind: "peer", peerBotId: peer.id, peerBotName: peer.name };
  }
  // Its row has not loaded, so its group is unknown: never guess a chat, stay in the open one.
  if (task.inOpenThread && !task.messageId) return { kind: "latest" };
  const path = task.groupId ? `/app/g/${task.groupId}` : `/app/${task.botId}`;
  // ?m= makes opening the chat that is already open still jump to the run's message; with none
  // yet, the chat opens (or stays) at its end, so the click still does something.
  return task.messageId
    ? { kind: "open", to: `${path}?m=${encodeURIComponent(task.messageId)}` }
    : { kind: "latest", to: path };
}

export function formatElapsed(sinceIso: string, now = Date.now()): string {
  const since = Date.parse(sinceIso);
  if (Number.isNaN(since)) return "";
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (seconds < 60) return t`${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t`${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return t`${hours}h ${rest}m`;
}
