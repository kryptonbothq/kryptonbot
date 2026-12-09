import type { ThreadSnapshot } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import type { ProviderStallState } from "./provider-stall";
import {
  PROVIDER_STALL_AFTER_MS,
  providerStallBlocked,
  providerStallDueIn,
  reduceProviderStall,
} from "./provider-stall";

const run = { id: "run-1", botId: "bot-1", status: "running", trigger: "user" } as const;
type Event = Parameters<typeof reduceProviderStall>[1];
const event = (type: Event["type"], payload: Record<string, unknown> = {}): Event => ({
  type,
  runId: run.id,
  payload,
});
const fold = (events: Event[], start = 0): ProviderStallState =>
  events.reduce<ProviderStallState>(
    (state, next, index) => reduceProviderStall(state, next, start + index),
    {},
  );
const stalledAt = (state: ProviderStallState, now: number, blocked = false) =>
  providerStallDueIn(run, state[run.id], blocked, now) === 0;
const LATE = PROVIDER_STALL_AFTER_MS + 10;

const trouble = (reason = "overloaded", attempt = 1) =>
  event("thread.meta", {
    providerTrouble: { reason, provider: "anthropic", attempt, retryInMs: 2000 },
  });

describe("provider stall", () => {
  it("never shows on silence alone, however long", () => {
    const state = fold([event("run.started")]);
    expect(stalledAt(state, 100 * LATE)).toBe(false);
  });

  it("shows once the server reports provider trouble past the grace", () => {
    const state = fold([event("run.started"), trouble()]);
    expect(stalledAt(state, 1 + PROVIDER_STALL_AFTER_MS - 1)).toBe(false);
    expect(stalledAt(state, 1 + PROVIDER_STALL_AFTER_MS)).toBe(true);
    expect(state[run.id]?.trouble).toBe("overloaded");
  });

  it("keeps the first failure's clock across retries and takes the latest reason", () => {
    const state = fold([event("run.started"), trouble(), trouble("rate_limited", 2)]);
    expect(stalledAt(state, 1 + PROVIDER_STALL_AFTER_MS)).toBe(true);
    expect(state[run.id]?.trouble).toBe("rate_limited");
  });

  it("hides when the server clears the trouble", () => {
    const state = fold([
      event("run.started"),
      trouble(),
      event("thread.meta", { providerTrouble: null }),
    ]);
    expect(stalledAt(state, 10 * LATE)).toBe(false);
  });

  it("hides as soon as the model answers", () => {
    const quiet = fold([event("run.started"), trouble()]);
    expect(stalledAt(quiet, LATE)).toBe(true);
    const resumed = reduceProviderStall(
      quiet,
      event("thread.progress", { text: "Here", streaming: true }),
      LATE,
    );
    expect(stalledAt(resumed, LATE + 1)).toBe(false);
  });

  it("never shows while a tool call runs, however long", () => {
    const state = fold([
      event("run.started"),
      event("agent.tool.called", { name: "bash", executionId: "x1" }),
      event("agent.tool.called", { name: "browser", executionId: "x2" }),
      event("agent.tool.completed", { executionId: "x1" }),
    ]);
    expect(stalledAt(state, 10 * LATE)).toBe(false);
  });

  it("a tool call after the trouble hides it", () => {
    const state = fold([
      event("run.started"),
      trouble(),
      event("agent.tool.called", { name: "bash", executionId: "x1" }),
    ]);
    expect(stalledAt(state, 10 * LATE)).toBe(false);
  });

  it("never shows while the run waits on an ask card or approval", () => {
    const state = fold([event("run.started"), trouble()]);
    expect(
      providerStallDueIn({ ...run, status: "waiting_input" }, state[run.id], false, LATE),
    ).toBe(null);
    expect(stalledAt(state, LATE, true)).toBe(false);
  });

  it("thinking from the provider clears the trouble", () => {
    const state = fold([
      event("run.started"),
      trouble(),
      event("thread.meta", { activity: { thinking: true } }),
    ]);
    expect(stalledAt(state, 10 * LATE)).toBe(false);
  });

  it("ignores heartbeats and malformed trouble markers", () => {
    const state = fold([event("run.started"), trouble()]);
    expect(reduceProviderStall(state, event("heartbeat"), LATE - 5)).toBe(state);
    const odd = fold([event("run.started"), event("thread.meta", { providerTrouble: "x" })]);
    expect(stalledAt(odd, 10 * LATE)).toBe(false);
  });

  it("a trouble marker proves a run joined mid-way has no tool pending", () => {
    const joined = fold([event("agent.tool.completed", { executionId: "x0" })]);
    expect(stalledAt(joined, LATE)).toBe(false);
    const troubled = reduceProviderStall(joined, trouble(), 1);
    expect(stalledAt(troubled, 1 + LATE)).toBe(true);
  });

  it("forgets a run when it ends", () => {
    const ended = fold([event("run.started"), event("run.completed")]);
    expect(ended).toEqual({});
  });

  it("never shows for background runs", () => {
    const state = fold([event("run.started"), trouble()]);
    expect(providerStallDueIn({ ...run, trigger: "tickets" }, state[run.id], false, LATE)).toBe(
      null,
    );
  });

  it("blocks on ask cards, running sub-agents and a booting computer", () => {
    const snapshot = { messages: [], computer: undefined } as unknown as ThreadSnapshot;
    expect(providerStallBlocked(snapshot, 0)).toBe(false);
    expect(providerStallBlocked(snapshot, 1)).toBe(true);
    expect(providerStallBlocked(null, 0)).toBe(true);
    const subagent = {
      messages: [{ blocks: [{ kind: "subagent", status: "running" }] }],
    } as unknown as ThreadSnapshot;
    expect(providerStallBlocked(subagent, 0)).toBe(true);
    const booting = { messages: [], computer: { state: "booting" } } as unknown as ThreadSnapshot;
    expect(providerStallBlocked(booting, 0)).toBe(true);
  });
});
