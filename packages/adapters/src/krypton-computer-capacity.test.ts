// Krypton fork, October 2026: idle mapping, plan deferral and admission-with-eviction tests.
import { afterEach, describe, expect, it, vi } from "vitest";
import { computerIdleSleepEnabled, sandboxIdleMs } from "./computers/computer-idle.js";
import { ComputerCapacityError } from "./providers/computer/docker/docker-sandbox.js";
import {
  evictionOrder,
  isHostCapacityError,
  kryptonBusyMessage,
  kryptonDeferIdleSleep,
  kryptonIdleMs,
  kryptonProvisionLimits,
  provisionWithRoom,
  type SleepDeps,
  setKryptonComputerPolicy,
} from "./krypton-computer-capacity.js";

const MINUTE = 60_000;

afterEach(() => {
  vi.unstubAllEnvs();
  setKryptonComputerPolicy(undefined);
  vi.useRealTimers();
});

describe("idle time", () => {
  it("reads KRYPTON_COMPUTER_IDLE_MINUTES and leaves upstream alone when unset", () => {
    expect(kryptonIdleMs({})).toBeUndefined();
    expect(kryptonIdleMs({ KRYPTON_COMPUTER_IDLE_MINUTES: "30" })).toBe(30 * MINUTE);
    expect(kryptonIdleMs({ KRYPTON_COMPUTER_IDLE_MINUTES: "0" })).toBe(0);
    expect(kryptonIdleMs({ KRYPTON_COMPUTER_IDLE_MINUTES: "nope" })).toBe(15 * MINUTE);
  });

  it("feeds upstream's idle timer and on/off switch", () => {
    vi.stubEnv("SANDBOX_IDLE_MS", "300000");
    vi.stubEnv("KRYPTON_COMPUTER_IDLE_MINUTES", "");
    expect(sandboxIdleMs()).toBe(300_000);
    vi.stubEnv("KRYPTON_COMPUTER_IDLE_MINUTES", "15");
    expect(sandboxIdleMs()).toBe(15 * MINUTE);
    expect(computerIdleSleepEnabled()).toBe(true);
    vi.stubEnv("KRYPTON_COMPUTER_IDLE_MINUTES", "0");
    expect(computerIdleSleepEnabled()).toBe(false);
  });
});

function idleDeps(lastRunAt?: Date) {
  const enqueue = vi.fn(async () => undefined);
  const prisma = {
    run: { findFirst: vi.fn(async () => (lastRunAt ? { updatedAt: lastRunAt } : null)) },
  };
  return { deps: { prisma, jobs: { enqueue } } as never, enqueue };
}

describe("plan idle deferral", () => {
  const computer = { id: "c1", spaceId: "s1", updatedAt: new Date() };

  it("does nothing without a plan policy", async () => {
    const { deps, enqueue } = idleDeps();
    expect(await kryptonDeferIdleSleep(deps, computer, 15 * MINUTE)).toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("pushes the sleep to last use plus a longer plan idle time", async () => {
    setKryptonComputerPolicy(async () => ({ idleMs: 30 * MINUTE }));
    const usedAt = new Date(Date.now() - 16 * MINUTE);
    const { deps, enqueue } = idleDeps(usedAt);
    expect(await kryptonDeferIdleSleep(deps, { ...computer, updatedAt: usedAt }, 15 * MINUTE)).toBe(
      true,
    );
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "computer.sleep",
        availableAt: new Date(usedAt.getTime() + 30 * MINUTE),
      }),
    );
  });

  it("lets the sleep proceed once the plan idle time has passed, or when evicting", async () => {
    setKryptonComputerPolicy(async () => ({ idleMs: 30 * MINUTE }));
    const old = new Date(Date.now() - 31 * MINUTE);
    const { deps } = idleDeps(old);
    expect(await kryptonDeferIdleSleep(deps, { ...computer, updatedAt: old }, 15 * MINUTE)).toBe(
      false,
    );
    expect(await kryptonDeferIdleSleep(deps, computer, 15 * MINUTE, true)).toBe(false);
  });

  it("keeps the upstream decision when the policy lookup fails", async () => {
    setKryptonComputerPolicy(async () => {
      throw new Error("db down");
    });
    const { deps } = idleDeps();
    expect(await kryptonDeferIdleSleep(deps, computer, 15 * MINUTE)).toBe(false);
  });

  it("sends the plan's disk to the supervisor and nothing without one", async () => {
    expect(await kryptonProvisionLimits("s1")).toBeUndefined();
    setKryptonComputerPolicy(async () => ({ disk: "20g" }));
    expect(await kryptonProvisionLimits("s1")).toEqual({ disk: "20g" });
  });

  it("sends the plan's memory with or without a disk", async () => {
    setKryptonComputerPolicy(async () => ({ memory: "6g" }));
    expect(await kryptonProvisionLimits("s1")).toEqual({ memory: "6g" });
    setKryptonComputerPolicy(async () => ({ disk: "5g", memory: "4g" }));
    expect(await kryptonProvisionLimits("s1")).toEqual({ disk: "5g", memory: "4g" });
  });
});

describe("host capacity errors", () => {
  it("recognises memory and active-computer refusals but not a workspace limit", () => {
    const busy = new ComputerCapacityError(
      503,
      kryptonBusyMessage('{"error":"Computer is starting soon: the server is busy."}'),
    );
    expect(busy.message).toMatch(/starting soon/);
    expect(isHostCapacityError(busy)).toBe(true);
    expect(isHostCapacityError(new ComputerCapacityError(429))).toBe(true);
    expect(
      isHostCapacityError(
        new ComputerCapacityError(429, "Computer limit reached for space (max: 1)"),
      ),
    ).toBe(false);
    expect(isHostCapacityError(new ComputerCapacityError(503))).toBe(false);
    expect(isHostCapacityError(new Error("boom"))).toBe(false);
  });

  it("orders eviction by plan priority, then by longest idle", () => {
    const order = evictionOrder([
      { id: "agency-old", priority: 2, idleSince: 1 },
      { id: "pro-new", priority: 1, idleSince: 9 },
      { id: "pro-old", priority: 1, idleSince: 5 },
    ]).map((item) => item.id);
    expect(order).toEqual(["pro-old", "pro-new", "agency-old"]);
  });
});

function sleepDeps(candidates: Array<{ id: string; spaceId: string; updatedAt: Date }>) {
  const states = new Map(candidates.map((c) => [c.id, "running"]));
  const prisma = {
    computer: {
      findMany: vi.fn(async () => candidates),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
        state: states.get(where.id),
      })),
    },
    run: { findFirst: vi.fn(async () => null) },
  };
  return { deps: { prisma } as unknown as SleepDeps, states };
}

describe("provisionWithRoom", () => {
  const requester = { id: "new", spaceId: "s-new", kind: "docker" };
  const busy = () =>
    new ComputerCapacityError(503, "Computer is starting soon: the server is busy.");
  const old = new Date(Date.now() - 10 * MINUTE);

  it("returns straight away when the computer fits", async () => {
    const { deps } = sleepDeps([]);
    const sleep = vi.fn();
    const result = await provisionWithRoom(
      deps,
      sleep,
      requester,
      new AbortController().signal,
      async () => "ref",
    );
    expect(result).toBe("ref");
    expect(sleep).not.toHaveBeenCalled();
  });

  it("sleeps the idle computer of another workspace, then fits", async () => {
    const { deps, states } = sleepDeps([{ id: "idle", spaceId: "s-old", updatedAt: old }]);
    const sleep = vi.fn(async (_deps: SleepDeps, id: string) => {
      states.set(id, "suspended");
    });
    let attempts = 0;
    const result = await provisionWithRoom(
      deps,
      sleep,
      requester,
      new AbortController().signal,
      async () => {
        attempts += 1;
        if (attempts === 1) throw busy();
        return "ref";
      },
    );
    expect(result).toBe("ref");
    expect(sleep).toHaveBeenCalledWith(deps, "idle", { kryptonEvict: true });
  });

  it("refuses with the friendly error when nothing idle can be slept", async () => {
    vi.stubEnv("KRYPTON_COMPUTER_ADMISSION_WAIT_MS", "0");
    // The busy computer stays running: sleepComputerIfIdle found a run holding it.
    const { deps } = sleepDeps([{ id: "busy", spaceId: "s-old", updatedAt: old }]);
    const sleep = vi.fn(async () => undefined);
    const error = await provisionWithRoom(
      deps,
      sleep,
      requester,
      new AbortController().signal,
      async () => {
        throw busy();
      },
    ).catch((e) => e);
    expect(error).toBeInstanceOf(ComputerCapacityError);
    expect(error.message).toMatch(/starting soon/);
  });

  it("waits and retries until room frees up", async () => {
    vi.stubEnv("KRYPTON_COMPUTER_ADMISSION_WAIT_MS", "60000");
    vi.useFakeTimers();
    const { deps } = sleepDeps([]);
    let attempts = 0;
    const pending = provisionWithRoom(
      deps,
      vi.fn(),
      requester,
      new AbortController().signal,
      async () => {
        attempts += 1;
        if (attempts < 3) throw busy();
        return "ref";
      },
    );
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe("ref");
    expect(attempts).toBe(3);
  });

  it("retries upstream's transient 503 a few times, then gives up", async () => {
    vi.useFakeTimers();
    const { deps } = sleepDeps([]);
    let attempts = 0;
    const pending = provisionWithRoom(
      deps,
      vi.fn(),
      requester,
      new AbortController().signal,
      async () => {
        attempts += 1;
        if (attempts < 3) throw new ComputerCapacityError(503);
        return "ref";
      },
    );
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(pending).resolves.toBe("ref");
    attempts = 0;
    const never = provisionWithRoom(
      deps,
      vi.fn(),
      requester,
      new AbortController().signal,
      async () => {
        attempts += 1;
        throw new ComputerCapacityError(503);
      },
    ).catch((e) => e);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await never).toBeInstanceOf(ComputerCapacityError);
    expect(attempts).toBe(4);
  });

  it("passes other errors through untouched", async () => {
    const { deps } = sleepDeps([]);
    await expect(
      provisionWithRoom(deps, vi.fn(), requester, new AbortController().signal, async () => {
        throw new Error("image missing");
      }),
    ).rejects.toThrow("image missing");
  });
});
