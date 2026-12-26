// @vitest-environment jsdom

import { answerableAskMessageIds } from "@krypton/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import type { MobileMessage } from "./api/mobile-types";
import { useThreadTranscript } from "./thread/thread-transcript";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function message(
  id: string,
  seq: number,
  runId: string | null,
  kind: "text" | "ask",
): MobileMessage {
  return {
    id,
    seq,
    runId,
    role: "bot",
    botId: "bot-1",
    createdAt: new Date(2026, 9, 29, 12, seq).toISOString(),
    blocks:
      kind === "ask"
        ? [{ kind: "ask", text: "Which branch?", status: "pending" }]
        : [{ kind: "text", text: `Message ${seq}` }],
  } as unknown as MobileMessage;
}

function visibleIds(messages: MobileMessage[], runStatus: string) {
  const snap = { messages, activeRuns: [{ id: "run-ask", status: runStatus }] };
  let ids: string[] = [];
  function Probe() {
    const transcript = useThreadTranscript(
      messages,
      false,
      null,
      "me",
      answerableAskMessageIds(snap),
    );
    ids = transcript.reactionView.visibleMessages.map((item) => item.id);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
  act(() => root.unmount());
  return ids;
}

describe("useThreadTranscript", () => {
  const messages = [
    message("before", 1, "run-old", "text"),
    message("ask", 2, "run-ask", "ask"),
    message("peer", 3, "run-peer", "text"),
  ];

  it("keeps an unanswered ask card last, above the composer", () => {
    expect(visibleIds(messages, "waiting_input")).toEqual(["before", "peer", "ask"]);
  });

  it("leaves the order alone once the run is no longer waiting", () => {
    expect(visibleIds(messages, "running")).toEqual(["before", "ask", "peer"]);
  });
});
