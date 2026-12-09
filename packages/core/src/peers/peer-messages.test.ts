// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { ThreadMessage } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import {
  isPeerBlockWith,
  keyedPeerMessages,
  newestPeerSeq,
  peerConversations,
  peerMessagesFrom,
  peerMessagesWith,
  peerReplyState,
  peerWorkingMinutes,
  withNewerPeerMessages,
  withOlderPeerPage,
} from "./peer-messages.js";

function message(id: string, createdAt: string, blocks: ThreadMessage["blocks"]): ThreadMessage {
  return { id, threadId: "t_1", seq: 1, role: "bot", blocks, createdAt };
}

const sentToAnalyst = message("m_1", "2026-08-25T10:00:00.000Z", [
  { kind: "bot_message_sent", toBotId: "b_2", toBotName: "Analyst", text: "chart q3" },
]);
const replyFromAnalyst = message("m_2", "2026-08-25T10:01:00.000Z", [
  { kind: "bot_message_received", fromBotId: "b_2", fromBotName: "Analyst", text: "done" },
]);
const plainText = message("m_3", "2026-08-25T10:02:00.000Z", [{ kind: "text", text: "hello" }]);

describe("peer conversations", () => {
  const messages = [sentToAnalyst, replyFromAnalyst, plainText];

  it("reads both directions out of the thread", () => {
    expect(peerMessagesFrom(messages)).toEqual([
      expect.objectContaining({ direction: "sent", peerBotName: "Analyst", text: "chart q3" }),
      expect.objectContaining({ direction: "received", peerBotName: "Analyst", text: "done" }),
    ]);
  });

  it("groups an exchange with one peer into a single conversation", () => {
    const conversations = peerConversations(messages);
    expect(conversations).toHaveLength(1);
    expect(conversations[0]?.peerBotName).toBe("Analyst");
    expect(conversations[0]?.messages).toHaveLength(2);
    expect(conversations[0]?.lastText).toBe("done");
  });

  it("orders conversations by most recent activity", () => {
    const older = message("m_0", "2026-08-24T09:00:00.000Z", [
      { kind: "bot_message_sent", toBotId: "b_3", toBotName: "Scout", text: "look into it" },
    ]);
    expect(peerConversations([older, ...messages]).map((c) => c.peerBotName)).toEqual([
      "Analyst",
      "Scout",
    ]);
  });

  it("finds nothing in a thread with no peer traffic", () => {
    expect(peerConversations([plainText])).toEqual([]);
  });
});

describe("peer exchange paging", () => {
  const seqd = (id: string, seq: number, blocks: ThreadMessage["blocks"]): ThreadMessage => ({
    ...message(id, `2026-08-25T10:${String(seq).padStart(2, "0")}:00.000Z`, blocks),
    seq,
  });
  const toAnalyst = (id: string, seq: number) =>
    seqd(id, seq, [{ kind: "bot_message_sent", toBotId: "b_2", toBotName: "Analyst", text: id }]);
  const toScout = (id: string, seq: number) =>
    seqd(id, seq, [{ kind: "bot_message_sent", toBotId: "b_3", toBotName: "Scout", text: id }]);

  it("matches only blocks of the given exchange", () => {
    const [sent] = sentToAnalyst.blocks;
    const [received] = replyFromAnalyst.blocks;
    expect(sent && isPeerBlockWith(sent, "b_2")).toBe(true);
    expect(received && isPeerBlockWith(received, "b_2")).toBe(true);
    expect(sent && isPeerBlockWith(sent, "b_3")).toBe(false);
    expect(peerMessagesWith([sentToAnalyst, toScout("s", 9), plainText], "b_2")).toHaveLength(1);
  });

  it("prepends an older page once and moves the cursor", () => {
    const state = { messages: [toAnalyst("m_5", 5)], olderCursor: 5, total: 3 };
    const next = withOlderPeerPage(state, {
      messages: [toAnalyst("m_3", 3), toAnalyst("m_5", 5)],
      olderCursor: null,
    });
    expect(next.messages.map((row) => row.id)).toEqual(["m_3", "m_5"]);
    expect(next.olderCursor).toBeNull();
    expect(state.messages).toHaveLength(1);
  });

  it("appends newer rows, counts only this exchange, and keeps identity when nothing is new", () => {
    const state = { messages: [toAnalyst("m_5", 5)], olderCursor: null, total: 1 };
    expect(withNewerPeerMessages(state, [toAnalyst("m_5", 5)], "b_2")).toBe(state);
    const next = withNewerPeerMessages(state, [toAnalyst("m_6", 6), toScout("m_7", 7)], "b_2");
    expect(next.messages.map((row) => row.id)).toEqual(["m_5", "m_6", "m_7"]);
    expect(next.total).toBe(2);
    expect(newestPeerSeq(next)).toBe(7);
    expect(newestPeerSeq({ messages: [], olderCursor: null, total: 0 })).toBeUndefined();
  });
});

describe("peer message keys", () => {
  const leg = (messageId: string, text: string) => ({
    messageId,
    direction: "sent" as const,
    peerBotId: "bot-2",
    peerBotName: "Dev",
    text,
    createdAt: "2026-10-01T00:00:00.000Z",
  });

  it("keeps keys stable when older messages are prepended", () => {
    const newest = keyedPeerMessages([leg("m2", "a"), leg("m2", "b"), leg("m3", "c")]);
    const withOlder = keyedPeerMessages([
      leg("m1", "z"),
      leg("m2", "a"),
      leg("m2", "b"),
      leg("m3", "c"),
    ]);
    expect(newest.map((entry) => entry.id)).toEqual(["m2-0", "m2-1", "m3-0"]);
    expect(withOlder.slice(1).map((entry) => entry.id)).toEqual(["m2-0", "m2-1", "m3-0"]);
  });
});

describe("peerReplyState", () => {
  const run = (status: string, startedAt: string | null, trigger = "bot_message") => ({
    trigger,
    status,
    startedAt,
    createdAt: "2026-10-28T10:00:00.000Z",
  });

  it("is null when no bot-message run is active", () => {
    expect(peerReplyState([])).toBeNull();
    expect(
      peerReplyState([run("running", "2026-10-28T10:01:00.000Z", "human_message")]),
    ).toBeNull();
  });

  it("uses the earliest working run and counts the queued ones behind it", () => {
    expect(
      peerReplyState([
        run("running", "2026-10-28T10:05:00.000Z"),
        run("leased", "2026-10-28T10:02:00.000Z"),
        run("queued", null),
        run("queued", null),
      ]),
    ).toEqual({ since: "2026-10-28T10:02:00.000Z", waiting: 2 });
  });

  it("treats the first queued run as the current one when nothing has started", () => {
    expect(peerReplyState([run("queued", null), run("queued", null)])).toEqual({
      since: null,
      waiting: 1,
    });
  });
});

describe("peerWorkingMinutes", () => {
  const now = new Date("2026-10-28T10:14:30.000Z");
  it("floors to whole minutes and hides under a minute", () => {
    expect(peerWorkingMinutes("2026-10-28T10:00:00.000Z", now)).toBe(14);
    expect(peerWorkingMinutes("2026-10-28T10:14:00.000Z", now)).toBeNull();
    expect(peerWorkingMinutes(null, now)).toBeNull();
    expect(peerWorkingMinutes("not a date", now)).toBeNull();
  });
});
