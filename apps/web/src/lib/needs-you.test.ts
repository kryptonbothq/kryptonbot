// @vitest-environment jsdom
// Added for the Krypton fork, October 2026: the "Needs you" side-panel list.
import type { RunActivityRow } from "@krypton/contracts";
import { describe, expect, it } from "vitest";
import { focusAnswer, needsYouLink, waitingOnUser } from "../lib/needs-you";

function row(
  status: RunActivityRow["status"],
  updatedAt: string,
  botName = "Chief",
): RunActivityRow {
  return {
    runId: `${botName}-${updatedAt}`,
    botId: "bot",
    botName,
    groupId: null,
    groupName: null,
    threadId: "thread",
    status,
    trigger: "user",
    notificationsEnabled: true,
    agentMessage: null,
    promptSnippet: "",
    updatedAt,
  };
}

describe("waitingOnUser", () => {
  it("keeps only runs blocked on the person, oldest first", () => {
    const runs = [
      row("queued", "2026-10-07T08:37:00Z"),
      row("waiting_input", "2026-10-07T09:00:00Z", "QA"),
      row("running", "2026-10-07T08:00:00Z"),
      row("waiting_takeover", "2026-10-07T08:20:00Z"),
    ];
    expect(waitingOnUser(runs).map((r) => `${r.botName}:${r.status}`)).toEqual([
      "Chief:waiting_takeover",
      "QA:waiting_input",
    ]);
  });

  it("is empty when nothing waits on the person", () => {
    expect(waitingOnUser([row("running", "2026-10-07T08:00:00Z")])).toEqual([]);
  });
});

describe("needsYouLink", () => {
  const run = row("waiting_input", "2026-10-07T09:00:00Z");
  it("opens the bot chat at the waiting question and asks for the answer focus", () => {
    expect(needsYouLink({ ...run, messageId: "msg 1" })).toBe("/app/bot?m=msg+1&answer=1");
  });
  it("opens a group chat at the question", () => {
    expect(needsYouLink({ ...run, groupId: "g1", messageId: "m1" })).toBe(
      "/app/g/g1?m=m1&answer=1",
    );
  });
  it("still moves and focuses when the run has no message yet", () => {
    expect(needsYouLink({ ...run, messageId: null })).toBe("/app/bot?answer=1");
    expect(needsYouLink(run)).toBe("/app/bot?answer=1");
  });
});

describe("focusAnswer", () => {
  it("focuses the card's text field, else the card itself (not a button), else the composer", () => {
    document.body.innerHTML = `
      <div data-message-id="ask"><div data-needs-answer><button>Allow once</button></div></div>
      <div data-message-id="secret"><div data-needs-answer><input disabled /><input /><button>Save</button></div></div>
      <div data-message-id="text"><button>Copy</button></div>
      <textarea data-composer-input></textarea>`;
    focusAnswer(document.querySelector('[data-message-id="ask"]'));
    expect(document.activeElement?.hasAttribute("data-needs-answer")).toBe(true);
    expect(document.activeElement?.tagName).toBe("DIV");
    focusAnswer(document.querySelector('[data-message-id="secret"]'));
    expect(document.activeElement?.tagName).toBe("INPUT");
    expect((document.activeElement as HTMLInputElement).disabled).toBe(false);
    focusAnswer(document.querySelector('[data-message-id="text"]'));
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    (document.activeElement as HTMLElement).blur();
    focusAnswer();
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
  });
});
