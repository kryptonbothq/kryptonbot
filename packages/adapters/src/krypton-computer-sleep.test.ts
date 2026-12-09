// Krypton fork, October 2026: "Sleep when idle" resolution and its effect on the idle check.
import { afterEach, describe, expect, it, vi } from "vitest";
import { kryptonDeferIdleSleep, setKryptonComputerPolicy } from "./krypton-computer-capacity.js";
import {
  kryptonComputerSleepState,
  kryptonDefaultSleepState,
  saveKryptonComputerSleepChoice,
  setKryptonComputerSleepResolver,
} from "./krypton-computer-sleep.js";

const MINUTE = 60_000;

afterEach(() => {
  setKryptonComputerSleepResolver(undefined);
  setKryptonComputerPolicy(undefined);
});

function db(choice: boolean | null, lastRunAt?: Date) {
  const upsert = vi.fn(async () => ({}));
  const enqueue = vi.fn(async () => undefined);
  const prisma = {
    space: { findUnique: vi.fn(async () => ({ organizationId: "org1" })) },
    kryptonComputerSetting: {
      findUnique: vi.fn(async () => (choice === null ? null : { sleepWhenIdle: choice })),
      upsert,
    },
    run: { findFirst: vi.fn(async () => (lastRunAt ? { updatedAt: lastRunAt } : null)) },
  };
  return { prisma, upsert, enqueue, deps: { prisma, jobs: { enqueue } } as never };
}

describe("self-host default", () => {
  it("is on with the deployment's minutes until the member switches it", () => {
    const base = { organizationId: "org1", deploymentMinutes: 15 };
    expect(kryptonDefaultSleepState({ ...base, choice: null })).toEqual({
      enabled: true,
      idleMinutes: 15,
      locked: null,
      choice: null,
    });
    expect(kryptonDefaultSleepState({ ...base, choice: false }).enabled).toBe(false);
  });

  it("is locked awake when the deployment turned idle sleep off", () => {
    expect(
      kryptonDefaultSleepState({ organizationId: "org1", choice: true, deploymentMinutes: 0 }),
    ).toEqual({ enabled: false, idleMinutes: 0, locked: "always_awake", choice: true });
  });

  it("reads the stored choice and lets a registered resolver decide", async () => {
    const { prisma } = db(false);
    expect((await kryptonComputerSleepState(prisma as never, "org1", 15)).enabled).toBe(false);
    setKryptonComputerSleepResolver(async (input) => ({
      enabled: true,
      idleMinutes: 30,
      locked: "admin",
      choice: input.choice,
    }));
    expect(await kryptonComputerSleepState(prisma as never, "org1", 15)).toEqual({
      enabled: true,
      idleMinutes: 30,
      locked: "admin",
      choice: false,
    });
  });

  it("saves the choice per organization", async () => {
    const { prisma, upsert } = db(null);
    await saveKryptonComputerSleepChoice(prisma as never, "org1", false, "u1");
    expect(upsert).toHaveBeenCalledWith({
      where: { organizationId: "org1" },
      create: { organizationId: "org1", sleepWhenIdle: false, updatedBy: "u1" },
      update: { sleepWhenIdle: false, updatedBy: "u1" },
    });
  });
});

describe("idle check", () => {
  const computer = { id: "c1", spaceId: "s1", updatedAt: new Date(Date.now() - 20 * MINUTE) };

  it("sleeps as before when the setting is on", async () => {
    const { deps, enqueue } = db(true);
    expect(await kryptonDeferIdleSleep(deps, computer, 15 * MINUTE)).toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("stays awake when off and looks again after the idle time", async () => {
    const { deps, enqueue } = db(false);
    const before = Date.now();
    expect(await kryptonDeferIdleSleep(deps, computer, 15 * MINUTE)).toBe(true);
    const job = (enqueue.mock.calls[0] as unknown as [{ availableAt: Date }])[0];
    expect(job.availableAt.getTime()).toBeGreaterThanOrEqual(before + 15 * MINUTE);
  });

  it("takes a changed setting on the next check, without a restart", async () => {
    const off = db(false);
    expect(await kryptonDeferIdleSleep(off.deps, computer, 15 * MINUTE)).toBe(true);
    const on = db(true);
    expect(await kryptonDeferIdleSleep(on.deps, computer, 15 * MINUTE)).toBe(false);
  });

  it("waits for longer resolved minutes, measured from the last use", async () => {
    setKryptonComputerSleepResolver(async (input) => ({
      enabled: true,
      idleMinutes: 30,
      locked: null,
      choice: input.choice,
    }));
    const { deps, enqueue } = db(null);
    expect(await kryptonDeferIdleSleep(deps, computer, 15 * MINUTE)).toBe(true);
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        availableAt: new Date(computer.updatedAt.getTime() + 30 * MINUTE),
      }),
    );
  });

  it("still makes room on a full host when evicting", async () => {
    const { deps } = db(false);
    expect(await kryptonDeferIdleSleep(deps, computer, 15 * MINUTE, true)).toBe(false);
  });

  it("falls back to upstream's idle sleep when the setting cannot be read", async () => {
    const { deps, prisma, enqueue } = db(false);
    prisma.space.findUnique.mockRejectedValueOnce(new Error("db down"));
    expect(await kryptonDeferIdleSleep(deps, computer, 15 * MINUTE)).toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
  });
});
