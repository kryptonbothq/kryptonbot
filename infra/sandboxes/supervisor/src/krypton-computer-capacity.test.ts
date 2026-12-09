// Krypton fork, October 2026: memory admission and disk limit tests.
import type Docker from "dockerode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ComputerAdmissionError } from "./computer-admission.js";
import {
  assertKryptonMemoryRoom,
  detectDiskQuotaSupport,
  kryptonMemoryOpt,
  kryptonStorageOpt,
  MEMORY_BUSY_MESSAGE,
  memoryFits,
  resetKryptonCapacityCaches,
  resolveDiskLimit,
  resolveMemoryBudget,
  resolveRequestedMemory,
  withStorageOpt,
} from "./krypton-computer-capacity.js";

const GIB = 1024 ** 3;

afterEach(() => {
  resetKryptonCapacityCaches();
  vi.unstubAllEnvs();
});

describe("resolveMemoryBudget", () => {
  it("derives host total minus the 6g reserve by default", () => {
    expect(resolveMemoryBudget(16 * GIB, {})).toBe(10 * GIB);
  });
  it("honours an explicit reserve and budget, and 0 turns the check off", () => {
    expect(resolveMemoryBudget(16 * GIB, { KRYPTON_HOST_RESERVE: "4g" })).toBe(12 * GIB);
    expect(resolveMemoryBudget(16 * GIB, { KRYPTON_COMPUTER_MEMORY_BUDGET: "8g" })).toBe(8 * GIB);
    expect(resolveMemoryBudget(16 * GIB, { KRYPTON_COMPUTER_MEMORY_BUDGET: "0" })).toBe(0);
  });
  it("keeps room for one computer on a tiny host and none when the total is unknown", () => {
    expect(resolveMemoryBudget(4 * GIB, {})).toBe(GIB);
    expect(resolveMemoryBudget(0, {})).toBe(0);
  });
  it("rejects a malformed setting", () => {
    expect(() => resolveMemoryBudget(16 * GIB, { KRYPTON_HOST_RESERVE: "lots" })).toThrow(
      /KRYPTON_HOST_RESERVE/,
    );
  });
});

describe("memoryFits", () => {
  it("fits when the sum stays within the budget", () => {
    expect(memoryFits([4 * GIB], 4 * GIB, 10 * GIB)).toBe(true);
    expect(memoryFits([4 * GIB, 4 * GIB], 4 * GIB, 10 * GIB)).toBe(false);
    expect(memoryFits([4 * GIB, 4 * GIB], 4 * GIB, 0)).toBe(true);
  });
});

function fakeDocker(
  containers: Array<{ id: string; running: boolean; memory: number }>,
  options: { memTotal?: number; createFails?: boolean; writeSucceeds?: boolean } = {},
) {
  const created: unknown[] = [];
  const docker = {
    info: vi.fn(async () => ({ MemTotal: options.memTotal ?? 16 * GIB, Driver: "overlay2" })),
    listContainers: vi.fn(async () => containers.map((c) => ({ Id: c.id }))),
    getContainer: vi.fn((id: string) => ({
      inspect: async () => {
        const c = containers.find((item) => item.id === id)!;
        return { State: { Running: c.running }, HostConfig: { Memory: c.memory } };
      },
    })),
    createContainer: vi.fn(async (opts: unknown) => {
      if (options.createFails)
        throw new Error("--storage-opt is supported only for overlay over xfs with 'pquota'");
      created.push(opts);
      return {
        start: vi.fn(async () => undefined),
        // dd exits non-zero when the quota stops the write.
        wait: vi.fn(async () => ({ StatusCode: options.writeSucceeds ? 0 : 1 })),
        remove: vi.fn(async () => undefined),
      };
    }),
  };
  return { docker: docker as unknown as Docker, created };
}

describe("assertKryptonMemoryRoom", () => {
  it("admits when the new computer fits", async () => {
    vi.stubEnv("KRYPTON_COMPUTER_MEMORY", "4g");
    const { docker } = fakeDocker([{ id: "a", running: true, memory: 4 * GIB }]);
    await expect(assertKryptonMemoryRoom(docker, undefined, {})).resolves.toBeUndefined();
  });

  it("refuses with a friendly 503 when it does not fit", async () => {
    vi.stubEnv("KRYPTON_COMPUTER_MEMORY", "4g");
    const { docker } = fakeDocker([
      { id: "a", running: true, memory: 4 * GIB },
      { id: "b", running: true, memory: 4 * GIB },
    ]);
    const refusal = await assertKryptonMemoryRoom(docker, undefined, {}).catch((e) => e);
    expect(refusal).toBeInstanceOf(ComputerAdmissionError);
    expect(refusal).toMatchObject({ status: 503, message: MEMORY_BUSY_MESSAGE });
  });

  it("never refuses a computer that is already running, and ignores stopped ones", async () => {
    vi.stubEnv("KRYPTON_COMPUTER_MEMORY", "4g");
    const { docker } = fakeDocker([
      { id: "a", running: true, memory: 4 * GIB },
      { id: "b", running: true, memory: 4 * GIB },
      { id: "c", running: false, memory: 4 * GIB },
    ]);
    await expect(assertKryptonMemoryRoom(docker, "b", {})).resolves.toBeUndefined();
  });

  it("is off with a zero budget", async () => {
    const { docker } = fakeDocker([{ id: "a", running: true, memory: 64 * GIB }]);
    await expect(
      assertKryptonMemoryRoom(docker, undefined, { KRYPTON_COMPUTER_MEMORY_BUDGET: "0" }),
    ).resolves.toBeUndefined();
  });
});

describe("disk limit", () => {
  it("reads KRYPTON_COMPUTER_DISK and a per-workspace override", () => {
    expect(resolveDiskLimit({})).toBeUndefined();
    expect(resolveDiskLimit({ KRYPTON_COMPUTER_DISK: "0" })).toBeUndefined();
    expect(resolveDiskLimit({ KRYPTON_COMPUTER_DISK: "20G" })).toBe("20g");
    expect(resolveDiskLimit({ KRYPTON_COMPUTER_DISK: "20g" }, "50g")).toBe("50g");
  });

  it("detects support by writing past a tiny limit in a probe container", async () => {
    const supported = fakeDocker([]);
    expect(await detectDiskQuotaSupport(supported.docker, "img")).toMatchObject({
      supported: true,
      driver: "overlay2",
    });
    expect(supported.created[0]).toMatchObject({
      HostConfig: { NetworkMode: "none", StorageOpt: { size: "64m" } },
    });
    resetKryptonCapacityCaches();
    // Accepted but not enforced (Docker Desktop's containerd snapshotter): unsupported.
    const ignored = fakeDocker([], { writeSucceeds: true });
    expect(await detectDiskQuotaSupport(ignored.docker, "img")).toMatchObject({
      supported: false,
      reason: expect.stringContaining("does not enforce"),
    });
    resetKryptonCapacityCaches();
    const unsupported = fakeDocker([], { createFails: true });
    expect(await detectDiskQuotaSupport(unsupported.docker, "img")).toMatchObject({
      supported: false,
      reason: expect.stringContaining("pquota"),
    });
  });

  it("adds StorageOpt only when a limit is set and the driver enforces it", async () => {
    const { docker } = fakeDocker([]);
    expect(await kryptonStorageOpt(docker, "img", undefined, {})).toEqual({});
    const opt = await kryptonStorageOpt(docker, "img", undefined, { KRYPTON_COMPUTER_DISK: "20g" });
    expect(opt).toEqual({ StorageOpt: { size: "20g" } });
    expect(withStorageOpt({ HostConfig: { Memory: 1 } }, opt)).toEqual({
      HostConfig: { Memory: 1, StorageOpt: { size: "20g" } },
    });
    resetKryptonCapacityCaches();
    const off = fakeDocker([], { createFails: true });
    expect(await kryptonStorageOpt(off.docker, "img", "20g", {})).toEqual({});
  });
});

describe("plan memory", () => {
  it("parses the plan's request and ignores a missing, off or malformed one", () => {
    vi.stubEnv("KRYPTON_COMPUTER_MEMORY", "1g");
    expect(resolveRequestedMemory("6g")).toBe(6 * GIB);
    expect(resolveRequestedMemory("1536m")).toBe(1536 * 1024 ** 2);
    expect(resolveRequestedMemory(undefined)).toBeUndefined();
    expect(resolveRequestedMemory("0")).toBeUndefined();
    expect(resolveRequestedMemory("lots")).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it("never goes below the host's own computer size", () => {
    // The host runs computers at 12g; a request for 4g gets the host's 12g.
    vi.stubEnv("KRYPTON_COMPUTER_MEMORY", "12g");
    expect(resolveRequestedMemory("4g")).toBeUndefined();
    expect(resolveRequestedMemory("12g")).toBeUndefined();
    expect(resolveRequestedMemory("16g")).toBe(16 * GIB);
    // A request equal to the host size changes nothing.
    vi.stubEnv("KRYPTON_COMPUTER_MEMORY", "8g");
    expect(resolveRequestedMemory("8g")).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it("sets Memory and MemorySwap together over the deployment default", () => {
    const base = { HostConfig: { Memory: 4 * GIB, MemorySwap: 4 * GIB, ShmSize: 1 } };
    expect(withStorageOpt(base, kryptonMemoryOpt(6 * GIB))).toEqual({
      HostConfig: { Memory: 6 * GIB, MemorySwap: 6 * GIB, ShmSize: 1 },
    });
    expect(withStorageOpt(base, kryptonMemoryOpt(undefined))).toBe(base);
  });

  it("admits against the plan's memory, not the deployment default", async () => {
    const { docker } = fakeDocker([]);
    // A 3 GiB budget fits a 2 GiB plan computer but not the 4 GiB default.
    const env = { KRYPTON_COMPUTER_MEMORY_BUDGET: "3g" };
    await expect(assertKryptonMemoryRoom(docker, undefined, env, 2 * GIB)).resolves.toBeUndefined();
    await expect(assertKryptonMemoryRoom(docker, undefined, env, 4 * GIB)).rejects.toThrow(
      MEMORY_BUSY_MESSAGE,
    );
  });
});
