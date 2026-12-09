import type { Run, RunActivityRow } from "@krypton/contracts";
import { i18n } from "@lingui/core";
import { describe, expect, it } from "vitest";
import { formatElapsed, liveRunTasks, taskTarget } from "./run-tasks";

i18n.loadAndActivate({ locale: "en", messages: {} });

const row = (over: Partial<RunActivityRow>): RunActivityRow => ({
  runId: "r1",
  botId: "dev",
  botName: "Developer",
  groupId: null,
  groupName: null,
  threadId: "t",
  status: "running",
  trigger: "user",
  notificationsEnabled: true,
  promptSnippet: "Fix the build",
  agentMessage: null,
  updatedAt: "2026-10-31T10:00:00Z",
  ...over,
});
const run = (over: Partial<Run>): Run => ({
  id: "r1",
  botId: "dev",
  threadId: "t",
  taskId: "task",
  status: "running",
  trigger: "user",
  routineId: null,
  modelProvider: null,
  modelId: null,
  error: null,
  startedAt: "2026-10-31T10:00:00Z",
  completedAt: null,
  createdAt: "2026-10-31T09:59:00Z",
  ...over,
});
const names = (id: string) => (id === "dev" ? "Developer" : undefined);

describe("liveRunTasks", () => {
  it("uses the runs.list text for what started the run", () => {
    const [task] = liveRunTasks([run({})], [row({})], names);
    expect(task).toMatchObject({ origin: "Fix the build", botName: "Developer" });
    expect(task?.startedAt).toBe("2026-10-31T10:00:00Z");
  });

  it("labels a routine run with its prompt, like the Activity list", () => {
    const [task] = liveRunTasks(
      [run({ trigger: "routine", routineId: "rt" })],
      [row({ trigger: "routine", promptSnippet: "Use skill: fix-workflow" })],
      names,
    );
    expect(task?.origin).toBe("Use skill: fix-workflow");
  });

  it("falls back to the run fields before runs.list loads", () => {
    const tasks = liveRunTasks(
      [
        run({ id: "a", trigger: "routine", routineId: "rt" }),
        run({ id: "b", trigger: "bot_message", startedAt: null }),
      ],
      [],
      names,
    );
    expect(tasks.map((task) => task.origin)).toEqual(["Routine", "Message from another agent"]);
    expect(tasks[1]?.startedAt).toBe("2026-10-31T09:59:00Z");
  });

  it("shows a bot-to-bot run with its sender", () => {
    const [task] = liveRunTasks(
      [run({ trigger: "bot_message" })],
      [
        row({
          trigger: "bot_message",
          agentMessage: { kind: "request", fromBotName: "Research", text: "Need data" },
        }),
      ],
      names,
    );
    expect(task).toMatchObject({ fromBotName: "Research", origin: "Research asked: Need data" });
  });
});

describe("a run whose activity row has not loaded", () => {
  it("stays in the open group chat", () => {
    const [task] = liveRunTasks([run({})], [], names, "g1");
    expect(task?.groupId).toBe("g1");
    if (task) expect(taskTarget(task, undefined, [])).toEqual({ kind: "latest" });
  });

  it("never sends a group run to the bot chat: it scrolls the open thread to its end", () => {
    const [task] = liveRunTasks([run({})], [], names, null);
    expect(task?.groupId).toBeNull();
    if (task) expect(taskTarget(task, "other", [])).toEqual({ kind: "latest" });
  });
});

describe("taskTarget", () => {
  it("carries the run's message so the chat already open still jumps to it", () => {
    const [task] = liveRunTasks([run({})], [row({ messageId: "m1" })], names);
    if (!task) throw new Error("missing task");
    expect(taskTarget(task, "dev", [])).toEqual({ kind: "open", to: "/app/dev?m=m1" });
  });

  const bots = [
    { id: "dev", name: "Developer" },
    { id: "res", name: "Research" },
  ];
  const [fromResearch] = liveRunTasks(
    [run({ trigger: "bot_message" })],
    [
      row({
        trigger: "bot_message",
        agentMessage: { kind: "update", fromBotName: "research", text: "" },
      }),
    ],
    names,
  );
  if (!fromResearch) throw new Error("missing task");

  it("opens the bot-to-bot modal for a run another bot started", () => {
    expect(taskTarget(fromResearch, "dev", bots)).toEqual({
      kind: "peer",
      peerBotId: "res",
      peerBotName: "Research",
    });
  });

  it("opens the chat end when the run has posted no message yet", () => {
    const [task] = liveRunTasks([run({})], [row({ messageId: null })], names);
    if (!task) throw new Error("missing task");
    expect(taskTarget(task, "dev", [])).toEqual({ kind: "latest", to: "/app/dev" });
  });

  it("opens the run chat when the sender is ambiguous or that chat is not open", () => {
    const twice = [...bots, { id: "res2", name: "Research" }];
    expect(taskTarget(fromResearch, "dev", twice)).toEqual({ kind: "latest", to: "/app/dev" });
    expect(taskTarget(fromResearch, "other", bots)).toEqual({ kind: "latest", to: "/app/dev" });
    expect(taskTarget({ ...fromResearch, groupId: "g1" }, "other", bots)).toEqual({
      kind: "latest",
      to: "/app/g/g1",
    });
  });
});

describe("formatElapsed", () => {
  const start = "2026-10-31T10:00:00Z";
  const at = (s: number) => Date.parse(start) + s * 1000;
  it("counts seconds, minutes and hours", () => {
    expect(formatElapsed(start, at(5))).toBe("5s");
    expect(formatElapsed(start, at(125))).toBe("2m");
    expect(formatElapsed(start, at(3720))).toBe("1h 2m");
    expect(formatElapsed("nope", at(1))).toBe("");
  });
});
