// Krypton fork, October 2026: tell the user when the model provider itself is failing.
import type { ProductEvent, ProviderTrouble, Run, ThreadSnapshot } from "@krypton/contracts";
import { hasThinkingActivityMarker, providerTroubleOf } from "@krypton/contracts";
import { isBackgroundRunTrigger, isRunTerminalEvent } from "@krypton/core";
import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * Only the server knows the provider is failing: it sends a providerTrouble marker when it
 * retries a failed call (rate limit, overload, 5xx, idle stream). Silence alone never shows the
 * notice; tool calls, background jobs and slow thinking are all silent too. The short grace
 * keeps a single quick retry from flashing it.
 */
export const PROVIDER_STALL_AFTER_MS = 4_000;
const MAX_TRACKED_RUNS = 50;

/** What this client saw of one run. `known` is false until the pending tools are certain. */
export type ProviderStallTrack = {
  tools: readonly string[];
  thinking: boolean;
  known: boolean;
  /** The provider failure being retried, and since when; null once anything else happens. */
  trouble: ProviderTrouble["reason"] | null;
  troubleSince: number;
};
export type ProviderStallState = Readonly<Record<string, ProviderStallTrack>>;

/**
 * Fold one live event into the per-run tracks. Any event other than a trouble marker clears the
 * trouble: the provider answered, a tool ran, or the run moved on. The model is only asked after
 * all tool results are in, so assistant text or a trouble marker proves no tool is pending;
 * until then a run joined mid-way (reload, reconnect) never counts as stalled.
 */
export function reduceProviderStall(
  state: ProviderStallState,
  event: Pick<ProductEvent, "type" | "runId" | "payload">,
  now: number,
): ProviderStallState {
  const { runId } = event;
  if (event.type === "heartbeat" || !runId) return state;
  if (isRunTerminalEvent(event)) {
    if (!(runId in state)) return state;
    const { [runId]: _ended, ...rest } = state;
    return rest;
  }
  const previous: ProviderStallTrack = state[runId] ?? {
    tools: [],
    thinking: false,
    known: false,
    trouble: null,
    troubleSince: now,
  };
  let next: ProviderStallTrack = { ...previous, trouble: null };
  const payload = event.payload;
  const trouble = event.type === "thread.meta" ? providerTroubleOf(payload) : undefined;
  if (trouble) {
    // The model is being asked again, so nothing else is pending; keep the first failure's clock.
    next = {
      tools: [],
      thinking: false,
      known: true,
      trouble: trouble.reason,
      troubleSince: previous.trouble ? previous.troubleSince : now,
    };
  } else if (event.type === "run.started") {
    next = { tools: [], thinking: false, known: true, trouble: null, troubleSince: now };
  } else if (event.type === "agent.tool.called" && typeof payload.executionId === "string") {
    next = { ...next, thinking: false, tools: [...previous.tools, payload.executionId] };
  } else if (event.type === "agent.tool.completed") {
    next = { ...next, tools: previous.tools.filter((id) => id !== payload.executionId) };
  } else if (event.type === "thread.meta" && hasThinkingActivityMarker(payload)) {
    next = { ...next, thinking: payload.activity.thinking === true };
  } else if (event.type === "thread.progress" && payload.activity !== true) {
    const text = payload.delta ?? payload.text;
    if (typeof text === "string" && text.trim()) next = { ...next, tools: [], known: true };
  }
  const entries = Object.entries({ ...state, [runId]: next });
  // ponytail: oldest-first cap; a missed terminal event must not grow this forever.
  return Object.fromEntries(entries.slice(-MAX_TRACKED_RUNS));
}

/** Anything else the run may be waiting on: an ask card, a sub-agent, a cloud agent, a booting computer. */
export function providerStallBlocked(
  snapshot: ThreadSnapshot | null,
  answerableAskCount: number,
): boolean {
  if (!snapshot || answerableAskCount > 0) return true;
  if (snapshot.computer?.state === "booting") return true;
  return snapshot.messages.some((message) =>
    message.blocks.some(
      (block) =>
        (block.kind === "subagent" || block.kind === "cloud_agent") && block.status === "running",
    ),
  );
}

type StallRun = Pick<Run, "id" | "botId" | "status" | "trigger">;

/** Milliseconds until this run counts as stalled on the provider; null when it cannot be. */
export function providerStallDueIn(
  run: StallRun,
  track: ProviderStallTrack | undefined,
  blocked: boolean,
  now: number,
): number | null {
  if (blocked || run.status !== "running" || isBackgroundRunTrigger(run.trigger)) return null;
  if (!track?.known || !track.trouble || track.thinking || track.tools.length > 0) return null;
  return Math.max(0, track.troubleSince + PROVIDER_STALL_AFTER_MS - now);
}

let state: ProviderStallState = {};
const listeners = new Set<() => void>();
export const providerStallStore = {
  apply(event: ProductEvent, now = Date.now()) {
    const next = reduceProviderStall(state, event, now);
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  get: () => state,
};

export type ProviderStall = { run: StallRun; reason: ProviderTrouble["reason"] };

/**
 * The foreground run whose provider is failing, or null. Only one run may be in flight:
 * with two, another bot's work could be what this one is waiting for.
 */
export function useProviderStall(
  runs: readonly StallRun[],
  blocked: boolean,
): ProviderStall | null {
  const tracks = useSyncExternalStore(providerStallStore.subscribe, providerStallStore.get);
  const [now, setNow] = useState(Date.now);
  const run = runs.length === 1 ? runs[0] : undefined;
  const track = run ? tracks[run.id] : undefined;
  const dueIn = run ? providerStallDueIn(run, track, blocked, now) : null;
  useEffect(() => {
    if (!run || !dueIn) return;
    // `now` is stale after a new event; wait from the real clock.
    const wait = providerStallDueIn(run, track, blocked, Date.now());
    if (wait === null) return;
    const timer = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [blocked, dueIn, run, track]);
  return run && track?.trouble && dueIn === 0 ? { run, reason: track.trouble } : null;
}
