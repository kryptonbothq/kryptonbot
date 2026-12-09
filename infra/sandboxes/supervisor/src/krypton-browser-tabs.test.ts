// Krypton fork, October 2026: tab hygiene wiring tests (the tab logic itself is in
// infra/sandboxes/computer/test_krypton_tabs.py).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  beginTabTask,
  capTabs,
  endTabTask,
  tabCommandEnv,
  tabHygieneEnabled,
} from "./krypton-browser-tabs.js";

afterEach(() => vi.unstubAllEnvs());

function runner() {
  return vi.fn(async (_argv: string[], _options: { env: string[]; timeoutMs: number }) => ({
    stdout: '{"closed": []}',
    stderr: "",
    code: 0,
  }));
}

describe("krypton browser tabs", () => {
  it("begins once per lease and ends only the lease it began", async () => {
    const run = runner();
    await beginTabTask(run, "c1:bot", "lease-1", 9222);
    await beginTabTask(run, "c1:bot", "lease-1", 9222);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).toEqual(["/usr/local/bin/krypton-tabs", "begin", "lease-1"]);
    await endTabTask(run, "c1:bot", "other", 9222, false);
    expect(run).toHaveBeenCalledTimes(1);
    await endTabTask(run, "c1:bot", "lease-1", 9222, false);
    expect(run.mock.calls[1]?.[0]).toEqual(["/usr/local/bin/krypton-tabs", "end", "lease-1"]);
  });

  it("closes nothing while the user has Take control", async () => {
    const run = runner();
    await beginTabTask(run, "c2:bot", "lease-2", 9222);
    await endTabTask(run, "c2:bot", "lease-2", 9222, true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("skips a call without a lease and swallows failures", async () => {
    const failing = vi.fn(async () => {
      throw new Error("exec failed");
    });
    await beginTabTask(failing, "c3:bot", undefined, 9222);
    expect(failing).not.toHaveBeenCalled();
    await expect(beginTabTask(failing, "c3:bot", "lease-3", 9222)).resolves.toBeUndefined();
    expect(() => capTabs(failing, 9222)).not.toThrow();
  });

  it("passes the cap settings and can be turned off", async () => {
    vi.stubEnv("KRYPTON_BROWSER_MAX_TABS", "3");
    expect(tabCommandEnv(9224)).toContain("KRYPTON_BROWSER_MAX_TABS=3");
    expect(tabCommandEnv(9224)).toContain("KRYPTON_CDP_PORT=9224");
    vi.stubEnv("KRYPTON_BROWSER_TAB_HYGIENE", "0");
    expect(tabHygieneEnabled()).toBe(false);
    const run = runner();
    await beginTabTask(run, "c4:bot", "lease-4", 9222);
    expect(run).not.toHaveBeenCalled();
  });
});
