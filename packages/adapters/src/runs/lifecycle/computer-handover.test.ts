import { deferred } from "@krypton/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyRunComputer } from "../assembly/run-computer.js";
import { awaitScreenTurn, forgetScreen, PERSON_HANDED_BACK } from "../turn/screen-turn.js";
import type { RunHold } from "./run-attempt.js";
import { holdRun, releaseRunHold } from "./run-attempt.js";

vi.mock("./run-lifecycle.js", async (original) => ({
  ...(await original<object>()),
  finishRunAttempt: vi.fn(),
}));

const computer = { id: "computer-1", kind: "fake", providerRef: "ref-1" };
const holds: RunHold[] = [];

function fixture({ yields = true, renewed = 1, trigger = "tickets" } = {}) {
  const order: string[] = [];
  const prisma = {
    $queryRaw: vi.fn(async () => [{ yields }]),
    run: { updateMany: vi.fn(async () => ({ count: 1 })) },
    computerExecutionLease: {
      updateMany: vi.fn(async () => {
        order.push("release lease");
        return { count: renewed };
      }),
    },
  };
  const sandbox = {
    releaseScreen: vi.fn(async () => {
      order.push("release screen");
    }),
  };
  const lease = { computerId: "computer-1", botId: "bot-1", runId: "run-1", fence: 3 };
  const hold = holdRun(
    { prisma, sandbox, secrets: [], events: {} } as never,
    {
      run: { id: "run-1", spaceId: "space-1", trigger, threadId: "t", botId: "bot-1" },
      runId: "run-1",
      workerId: "worker-1",
      fence: 1,
      takeover: { heldForTakeover: false },
      computerLease: lease,
    } as never,
  );
  hold.computerUse.screenRelease = { computer, context: {}, keepWarm: false } as never;
  hold.computerUse.releaseComputer = vi.fn();
  holds.push(hold);
  return { hold, prisma, sandbox, order, lease };
}

afterEach(() => {
  for (const hold of holds.splice(0)) clearInterval(hold.heartbeat);
});

describe("computer handover between tool calls", () => {
  it("releases the screen, then the lease, once a person waits", async () => {
    const { hold, order } = fixture();
    await expect(hold.runTool(async () => "done")).resolves.toBe("done");
    expect(order).toEqual(["release screen", "release lease"]);
    expect(hold.computerLease).toBeNull();
    expect(hold.computerUse.screenRelease).toBeUndefined();
    expect(hold.computerUse.releaseComputer).toHaveBeenCalledOnce();
  });

  it("keeps the computer when nobody waits, or while it is held for a takeover", async () => {
    const idle = fixture({ yields: false });
    await idle.hold.runTool(async () => undefined);
    expect(idle.hold.computerLease).toBe(idle.lease);

    const takeover = fixture();
    await takeover.hold.blockComputerHandover();
    await takeover.hold.runTool(async () => undefined);
    expect(takeover.hold.computerLease).toBe(takeover.lease);
    expect(takeover.sandbox.releaseScreen).not.toHaveBeenCalled();
  });

  it("waits for parallel calls to finish, and holds a new call until the handover ends", async () => {
    const { hold, sandbox, prisma } = fixture({ yields: false });
    const slow = deferred<void>();
    const second = hold.runTool(() => slow.promise);
    await hold.runTool(async () => undefined);
    prisma.$queryRaw.mockResolvedValue([{ yields: true }]);
    expect(sandbox.releaseScreen).not.toHaveBeenCalled();

    const releasing = deferred<void>();
    sandbox.releaseScreen.mockImplementationOnce(() => releasing.promise);
    slow.resolve();
    await vi.waitFor(() => expect(sandbox.releaseScreen).toHaveBeenCalledOnce());
    let leaseAtStart: unknown = "not started";
    const next = hold.runTool(async () => {
      leaseAtStart = hold.computerLease;
    });
    await Promise.resolve();
    expect(leaseAtStart).toBe("not started");
    releasing.resolve();
    await Promise.all([second, next]);
    expect(leaseAtStart).toBeNull();
  });

  it("hands over before a call when a person arrived while the model was thinking", async () => {
    const { hold } = fixture();
    let leaseAtStart: unknown;
    await hold.runTool(async () => {
      leaseAtStart = hold.computerLease;
    });
    expect(leaseAtStart).toBeNull();
  });

  it("lets a takeover wait out a handover under way, then keeps the computer", async () => {
    const { hold, sandbox, lease } = fixture();
    const releasing = deferred<void>();
    sandbox.releaseScreen.mockImplementationOnce(() => releasing.promise);
    const tool = hold.runTool(async () => undefined);
    await vi.waitFor(() => expect(sandbox.releaseScreen).toHaveBeenCalledOnce());
    let blocked = false;
    const block = hold.blockComputerHandover().then(() => {
      blocked = true;
    });
    await Promise.resolve();
    expect(blocked).toBe(false);
    releasing.resolve();
    await Promise.all([tool, block]);
    hold.computerLease = lease;
    await hold.runTool(async () => undefined);
    expect(hold.computerLease).toBe(lease);
  });

  it("gives up a lease beside another run after its calls, and leaves the screen alone", async () => {
    const { hold, sandbox, prisma } = fixture({ trigger: "user" });
    const side = { computerId: "computer-1", botId: "side:bot-1:run-1", runId: "run-1", fence: 2 };
    hold.computerLease = null;
    hold.computerUse.screenRelease = undefined;
    const slow = deferred<void>();
    const first = hold.runTool(async () => {
      hold.computerLease = side;
      await slow.promise;
    });
    await hold.runTool(async () => undefined);
    // Another of its commands still runs.
    expect(hold.computerLease).toBe(side);
    slow.resolve();
    await first;
    expect(hold.computerLease).toBeNull();
    expect(hold.computerUse.releaseComputer).toHaveBeenCalledOnce();
    // The run it ran beside need not make way for it any more.
    expect(prisma.run.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { computerUseStartedAt: null } }),
    );
    expect(prisma.computerExecutionLease.updateMany).toHaveBeenCalledWith({
      where: side,
      data: { expiresAt: new Date(0) },
    });
    expect(sandbox.releaseScreen).not.toHaveBeenCalled();
  });

  it("never asks for a run a person started", async () => {
    const { hold, prisma } = fixture({ trigger: "user" });
    await hold.runTool(async () => undefined);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("makes the run look again before acting on a screen another run used", async () => {
    const state = {
      screen: { turn: { controlFence: 1, mustLook: false } },
      pageUrlUncertain: false,
    };
    forgetScreen(state);
    const turn = (look: boolean) =>
      awaitScreenTurn({
        turn: state.screen.turn,
        look,
        readControl: async () => ({ held: false, fence: 1 }),
        sleep: async () => undefined,
      });
    await expect(turn(false)).resolves.toBe(PERSON_HANDED_BACK);
    await expect(turn(true)).resolves.toBeUndefined();
    expect(state.pageUrlUncertain).toBe(true);
  });

  it("keeps the run's browser open, and forgets the lease even if the release fails", async () => {
    const { hold, sandbox, prisma } = fixture();
    prisma.computerExecutionLease.updateMany.mockRejectedValueOnce(new Error("reply lost"));
    await hold.runTool(async () => undefined);
    expect(sandbox.releaseScreen).toHaveBeenCalledWith(
      computer,
      expect.objectContaining({ keepScreenWarm: true }),
    );
    expect(hold.computerLease).toBeNull();
  });

  it("ends commands a stopped run left on a computer it handed over", async () => {
    for (const [status, handOver, cancels] of [
      ["cancelled", true, 1],
      ["completed", true, 0],
      ["cancelled", false, 0],
    ] as const) {
      const { hold, sandbox, prisma } = fixture({ yields: handOver });
      const cancelRunWork = vi.fn(async () => undefined);
      Object.assign(sandbox, { cancelRunWork });
      Object.assign(prisma.run, { findUnique: vi.fn(async () => ({ status })) });
      Object.assign(hold, { attempt: { id: "attempt-1" } });
      await hold.runTool(async () => undefined);
      sandbox.releaseScreen.mockClear();
      await releaseRunHold(hold, vi.fn());
      expect(cancelRunWork).toHaveBeenCalledTimes(cancels);
      if (cancels)
        expect(cancelRunWork).toHaveBeenCalledWith(
          computer,
          "computer-1",
          "run-1",
          expect.objectContaining({ cancelRunWork: true }),
        );
      expect(sandbox.releaseScreen).not.toHaveBeenCalled();
    }
  });

  it("returns the tool's result when the check fails, and still passes on its error", async () => {
    const { hold, prisma, lease } = fixture();
    prisma.$queryRaw.mockRejectedValue(new Error("database down"));
    await expect(hold.runTool(async () => "ok")).resolves.toBe("ok");
    expect(hold.computerLease).toBe(lease);
    await expect(hold.runTool(() => Promise.reject(new Error("tool failed")))).rejects.toThrow(
      "tool failed",
    );
  });

  it("claims the computer again at the next use after a release", async () => {
    const start = vi.fn(async () => computer as never);
    const lazy = lazyRunComputer(start);
    await lazy.get();
    await lazy.get();
    expect(start).toHaveBeenCalledTimes(1);
    lazy.release();
    // The final workspace save still needs to know which computer the run used.
    expect(lazy.ready).toBe(computer);
    await lazy.get();
    expect(start).toHaveBeenCalledTimes(2);
  });
});
