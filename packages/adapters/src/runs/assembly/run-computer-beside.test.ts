import { deferred } from "@krypton/core/test-async";
import { beforeEach, expect, it, vi } from "vitest";
import {
  provisionComputer,
  releaseComputerExecutionLease,
  waitForRunComputerLease,
} from "../../computers/computer-lifecycle.js";
import { prepareRunComputer } from "./run-assembly-capabilities.js";

vi.mock("../../computers/computer-lifecycle.js", async (original) => ({
  ...(await original<object>()),
  provisionComputer: vi.fn(),
  releaseComputerExecutionLease: vi.fn(),
  waitForRunComputerLease: vi.fn(),
}));
vi.mock("../../computers/computer-idle.js", async (original) => ({
  ...(await original<object>()),
  scheduleComputerSleep: vi.fn(),
}));
vi.mock("../../computers/computer-disk.js", async (original) => ({
  ...(await original<object>()),
  recordComputerDisk: vi.fn(),
}));
const routeBrowser = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("./run-browser-routing.js", async (original) => ({
  ...(await original<object>()),
  runBrowserRouting: () => routeBrowser,
}));

const ref = { id: "ref-1", kind: "fake", providerRef: "ref-1" };
const mine = { computerId: "computer-1", botId: "bot-1", runId: "run-1", fence: 7 };
const side = { computerId: "computer-1", botId: "side:bot-1:run-1", runId: "run-1", fence: 1 };

async function fixture() {
  const context = { signal: new AbortController().signal, screenLeaseId: "before" };
  const hold = {
    deps: {
      prisma: {},
      jobs: {},
      sandbox: { describe: () => ({ capabilities: { graphical: false } }) },
    },
    run: { id: "run-1", spaceId: "space-1", trigger: "user" },
    runId: "run-1",
    workerId: "worker-1",
    fence: 1,
    lease: { valid: true, completed: false },
    computerLease: null as unknown,
    computerUse: { reason: "none" } as { screenRelease?: unknown; releaseComputer?: () => void },
    takeover: { heldForTakeover: false },
    handedOver: undefined as unknown,
    settleComputerRenewals: vi.fn(async () => undefined),
  };
  const computer = await prepareRunComputer(
    hold as never,
    {
      records: {
        bot: { id: "bot-1", computer: { id: "computer-1", scope: "team", kind: "fake" } },
        computerOff: false,
      },
      connected: { context, runAbortController: new AbortController() },
      turnContext: { history: [], historyMessages: [], turnBlocks: [] },
      model: { resolved: {}, runModelId: "m", runModelProvider: "p" },
    } as never,
  );
  return { context, hold, get: computer.getRunComputer };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(provisionComputer).mockResolvedValue(ref as never);
});

const askedBeside = () => vi.mocked(waitForRunComputerLease).mock.calls.map((call) => call[4]);

it("runs a command beside another run without taking the screen", async () => {
  vi.mocked(waitForRunComputerLease).mockResolvedValue(side);
  const { context, hold, get } = await fixture();
  await expect(get("tool", "shell", true)).resolves.toBe(ref);
  expect(askedBeside()).toEqual([true]);
  expect(hold.computerLease).toBe(side);
  // Without these, its end would close the other run's screen.
  expect(hold.computerUse.screenRelease).toBeUndefined();
  expect(routeBrowser).not.toHaveBeenCalled();
  expect(context.screenLeaseId).toBe("before");
  // Stop can still end the commands it left running.
  expect(hold.handedOver).toMatchObject({ computer: ref, computerId: "computer-1" });
});

it("waits for the bot's own turn when a call needs the screen, once for parallel calls", async () => {
  const turn = deferred<typeof mine>();
  vi.mocked(waitForRunComputerLease)
    .mockResolvedValueOnce(side)
    .mockImplementationOnce(() => turn.promise);
  const { context, hold, get } = await fixture();
  await get("tool", "shell", true);
  const screens = [get("tool", "browser_navigate"), get("tool", "computer_act")];
  await vi.waitFor(() => expect(askedBeside()).toEqual([true, false]));
  // The command still running stays covered until the turn comes.
  expect(hold.computerLease).toBe(side);
  expect(releaseComputerExecutionLease).not.toHaveBeenCalled();
  turn.resolve(mine);
  await expect(Promise.all(screens)).resolves.toEqual([ref, ref]);
  expect(waitForRunComputerLease).toHaveBeenCalledTimes(2);
  expect(hold.computerLease).toBe(mine);
  // A renewal still on its way for the row being let go must not read as a lost lease.
  expect(hold.settleComputerRenewals.mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(releaseComputerExecutionLease).mock.invocationCallOrder[0]!,
  );
  expect(releaseComputerExecutionLease).toHaveBeenCalledExactlyOnceWith(hold.deps.prisma, side);
  expect(context.screenLeaseId).not.toBe("before");
  expect(hold.computerUse.screenRelease).toBeDefined();
  await get("tool", "shell", true);
  expect(hold.computerLease).toBe(mine);
});

it("never settles for running beside when a screen call joins a command's start", async () => {
  const first = deferred<typeof side>();
  vi.mocked(waitForRunComputerLease)
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValueOnce(mine);
  const { hold, get } = await fixture();
  const calls = [get("tool", "shell", true), get("tool", "browser_navigate")];
  await vi.waitFor(() => expect(askedBeside()).toEqual([true]));
  first.resolve(side);
  await Promise.all(calls);
  expect(askedBeside()).toEqual([true, false]);
  expect(hold.computerLease).toBe(mine);
});

it("asks again for its next command after giving the lease up", async () => {
  vi.mocked(waitForRunComputerLease).mockResolvedValueOnce(side).mockResolvedValueOnce(mine);
  const { hold, get } = await fixture();
  await get("tool", "shell", true);
  hold.computerUse.releaseComputer?.();
  hold.computerLease = null;
  await get("tool", "shell", true);
  expect(askedBeside()).toEqual([true, true]);
  expect(hold.computerLease).toBe(mine);
});
