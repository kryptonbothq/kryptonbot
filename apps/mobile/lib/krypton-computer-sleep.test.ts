// Krypton fork, October 2026: the mobile "Sleep when idle" line for each resolved state.
import { describe, expect, it, vi } from "vitest";

vi.mock("./api/api", () => ({
  authHeaders: async () => ({}),
  currentApiBase: () => "https://example.com",
  fetchMobileJson: async () => ({ response: new Response(null, { status: 200 }), body: {} }),
}));

import { kryptonComputerSleepDetail } from "./krypton-computer-sleep";

const t = (message: string, values?: Record<string, string | number>) =>
  message.replace(/\{(\w+)\}/g, (_match, key: string) => String(values?.[key] ?? ""));
const base = { enabled: true, idleMinutes: 15, locked: null, canManage: true } as const;

describe("kryptonComputerSleepDetail", () => {
  it("names the minutes when on and always awake when off", () => {
    expect(kryptonComputerSleepDetail(base, t)).toContain("after 15 minutes");
    expect(kryptonComputerSleepDetail({ ...base, enabled: false }, t)).toContain("Always awake");
  });

  it("explains each lock", () => {
    expect(kryptonComputerSleepDetail({ ...base, locked: "plan" }, t)).toBe(
      "Included in Pro and Max",
    );
    expect(kryptonComputerSleepDetail({ ...base, locked: "admin" }, t)).toContain(
      "Set by an administrator",
    );
    expect(kryptonComputerSleepDetail({ ...base, canManage: false }, t)).toContain(
      "Only the account owner",
    );
  });
});
