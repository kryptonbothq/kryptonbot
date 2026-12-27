import { describe, expect, it } from "vitest";
import {
  compactRosterStatusLabel,
  rosterHasUndismissedRunError,
  rosterWaitingStatusLabel,
  rosterWorkStatusLabel,
} from "./roster-status";

describe("rosterHasUndismissedRunError", () => {
  it("shows a failure only until its run ID is dismissed", () => {
    expect(rosterHasUndismissedRunError("run-failed", new Set())).toBe(true);
    expect(rosterHasUndismissedRunError("run-failed", new Set(["run-failed"]))).toBe(false);
    expect(rosterHasUndismissedRunError(null, new Set())).toBe(false);
  });
});

describe("rosterWorkStatusLabel", () => {
  it("names queued, leased, and running work for the sidebar", () => {
    expect(rosterWorkStatusLabel("queued")).toBe("Waiting in line…");
    expect(rosterWorkStatusLabel("leased")).toBe("Starting…");
    expect(rosterWorkStatusLabel("running")).toBe("Working…");
  });

  it("leaves other statuses to the message preview", () => {
    expect(rosterWorkStatusLabel("idle")).toBeNull();
    expect(rosterWorkStatusLabel("waiting_input")).toBeNull();
    expect(rosterWorkStatusLabel("waiting_takeover")).toBeNull();
    expect(rosterWorkStatusLabel("completed")).toBeNull();
    expect(rosterWorkStatusLabel("failed")).toBeNull();
    expect(rosterWorkStatusLabel("cancelled")).toBeNull();
    expect(rosterWorkStatusLabel("")).toBeNull();
  });
});

describe("rosterWaitingStatusLabel", () => {
  it("names a bot paused on the user so default rows do not look idle", () => {
    expect(rosterWaitingStatusLabel("waiting_input")).toBe("Needs an answer");
    expect(rosterWaitingStatusLabel("waiting_takeover")).toBe("Needs you");
  });

  it("leaves working, idle, and finished rows alone", () => {
    for (const status of ["queued", "leased", "running", "idle", "failed", "completed", ""]) {
      expect(rosterWaitingStatusLabel(status)).toBeNull();
    }
  });
});

describe("compactRosterStatusLabel", () => {
  it("keeps human-wait and error states visible without a preview", () => {
    expect(compactRosterStatusLabel("waiting_input")).toBe("Needs an answer");
    expect(compactRosterStatusLabel("waiting_takeover")).toBe("Needs you");
    expect(compactRosterStatusLabel("failed")).toBe("Error");
  });

  it("leaves working and idle rows to the avatar without status text", () => {
    expect(compactRosterStatusLabel("queued")).toBeNull();
    expect(compactRosterStatusLabel("leased")).toBeNull();
    expect(compactRosterStatusLabel("running")).toBeNull();
    expect(compactRosterStatusLabel("idle")).toBeNull();
  });
});
