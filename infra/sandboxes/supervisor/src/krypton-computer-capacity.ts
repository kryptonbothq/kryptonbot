// Krypton fork, October 2026: host memory admission and per-computer disk limits.
// Builds on upstream's ComputerAdmission (global lock, 429/503 mapping) and computer-spec
// size parsing. Every control here is off when its setting is "0".
import { getLogger } from "@krypton/logging";
import type Docker from "dockerode";
import { ComputerAdmissionError } from "./computer-admission.js";
import { computerResourceLimits, parseMemoryBytes } from "./computer-spec.js";

const GIB = 1024 ** 3;
const DEFAULT_HOST_RESERVE = "6g";

/** The client matches this text to wait and retry instead of failing the tool call. */
export const MEMORY_BUSY_MESSAGE = "Computer is starting soon: the server is busy.";

function setting(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const raw = env[name]?.trim();
  return raw ? raw : undefined;
}

function isOff(raw: string): boolean {
  return ["0", "none", "unlimited", "off"].includes(raw.toLowerCase());
}

/**
 * Bytes running computers may reserve in total. KRYPTON_COMPUTER_MEMORY_BUDGET wins; otherwise
 * the Docker host total minus KRYPTON_HOST_RESERVE (default 6g) kept for the app. 0 = no check.
 */
export function resolveMemoryBudget(hostTotalBytes: number, env = process.env): number {
  const budget = setting(env, "KRYPTON_COMPUTER_MEMORY_BUDGET");
  if (budget !== undefined) {
    return isOff(budget) ? 0 : parseMemoryBytes("KRYPTON_COMPUTER_MEMORY_BUDGET", budget);
  }
  const reserveRaw = setting(env, "KRYPTON_HOST_RESERVE") ?? DEFAULT_HOST_RESERVE;
  const reserve = isOff(reserveRaw) ? 0 : parseMemoryBytes("KRYPTON_HOST_RESERVE", reserveRaw);
  // ponytail: an unknown host total means no budget; admission then behaves like upstream.
  if (!Number.isFinite(hostTotalBytes) || hostTotalBytes <= 0) return 0;
  // Never below one GiB: a tiny host still admits one computer rather than none.
  return Math.max(hostTotalBytes - reserve, GIB);
}

/** True when the requested computer fits next to the running ones. */
export function memoryFits(running: readonly number[], requested: number, budget: number) {
  if (budget <= 0) return true;
  return running.reduce((sum, bytes) => sum + bytes, 0) + requested <= budget;
}

/** A computer without a memory ceiling counts as the configured default. */
function reservedBytes(info: Docker.ContainerInspectInfo, fallback: number): number {
  const memory = info.HostConfig?.Memory ?? 0;
  return memory > 0 ? memory : fallback;
}

function counts(info: Docker.ContainerInspectInfo): boolean {
  const state = info.State;
  return Boolean(state?.Running || state?.Restarting || state?.Paused);
}

let hostTotal: Promise<number> | undefined;

/**
 * Must run under ComputerAdmission.withLifecycle so concurrent starts are serialized.
 * A computer that is already running needs no new memory. When the host total or the
 * inventory cannot be read, this admits (upstream behaviour); upstream's own admission
 * already refuses an unreadable inventory with 503.
 */
export async function assertKryptonMemoryRoom(
  docker: Docker,
  targetId: string | undefined,
  env = process.env,
  /** The plan's memory for this computer; unset uses KRYPTON_COMPUTER_MEMORY. */
  requestedBytes?: number,
): Promise<void> {
  let fits = true;
  try {
    hostTotal ??= docker.info().then((info) => Number(info.MemTotal ?? 0));
    const budget = resolveMemoryBudget(await hostTotal, env);
    if (budget <= 0) return;
    const requested = requestedBytes || computerResourceLimits().Memory || GIB * 2;
    const running: number[] = [];
    for (const item of await docker.listContainers({
      filters: { label: ["krypton.managed=true"] },
    })) {
      const info = await docker.getContainer(item.Id).inspect();
      if (!counts(info)) continue;
      if (item.Id === targetId) return;
      running.push(reservedBytes(info, requested));
    }
    fits = memoryFits(running, requested, budget);
  } catch (error) {
    hostTotal = undefined;
    getLogger().warn("computer.memory_admission_skipped", { error });
    return;
  }
  if (!fits) throw new ComputerAdmissionError(MEMORY_BUSY_MESSAGE, 503);
}

/** Docker size string for the computer's writable layer, or undefined when unset or "0". */
export function resolveDiskLimit(env = process.env, requested?: string): string | undefined {
  const raw = requested?.trim() || setting(env, "KRYPTON_COMPUTER_DISK");
  if (!raw || isOff(raw)) return undefined;
  parseMemoryBytes("KRYPTON_COMPUTER_DISK", raw);
  return raw.toLowerCase().replace(/b$/, "").replace(/\s+/g, "");
}

export type DiskQuotaSupport = { supported: boolean; driver: string; reason?: string };

let diskSupport: Promise<DiskQuotaSupport> | undefined;

const PROBE_LIMIT = "64m";
const PROBE_WRITE_MIB = 96;
const PROBE_TIMEOUT_MS = 60_000;

/**
 * Asks the daemon itself, once: a throwaway container with StorageOpt size 64m tries to write
 * 96 MiB. Docker refuses the option on drivers without quota support, and some (Docker Desktop's
 * containerd snapshotter) accept it without enforcing it, so only a refused write counts.
 */
export function detectDiskQuotaSupport(docker: Docker, image: string): Promise<DiskQuotaSupport> {
  diskSupport ??= (async () => {
    const driver = String((await docker.info().catch(() => ({ Driver: "unknown" }))).Driver);
    let probe: Docker.Container | undefined;
    try {
      probe = await docker.createContainer({
        Image: image,
        Entrypoint: ["sh", "-c"],
        Cmd: [
          `dd if=/dev/zero of=/var/tmp/krypton-disk-probe bs=1M count=${PROBE_WRITE_MIB} 2>/dev/null`,
        ],
        Labels: { "krypton.diskProbe": "true" },
        HostConfig: { NetworkMode: "none", StorageOpt: { size: PROBE_LIMIT } },
      });
      await probe.start();
      const result = (await Promise.race([
        probe.wait(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("disk probe timed out")), PROBE_TIMEOUT_MS),
        ),
      ])) as { StatusCode?: number };
      return result.StatusCode === 0
        ? {
            supported: false,
            driver,
            reason: `${driver} accepts StorageOpt but does not enforce it`,
          }
        : { supported: true, driver };
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 300) : String(error);
      return { supported: false, driver, reason };
    } finally {
      await probe?.remove({ force: true }).catch(() => undefined);
    }
  })();
  return diskSupport;
}

/** StorageOpt for a new computer, only when a limit is set and the driver enforces it. */
export async function kryptonStorageOpt(
  docker: Docker,
  image: string,
  requested?: string,
  env = process.env,
): Promise<{ StorageOpt?: Record<string, string> }> {
  const size = resolveDiskLimit(env, requested);
  if (!size) return {};
  return (await detectDiskQuotaSupport(docker, image)).supported ? { StorageOpt: { size } } : {};
}

/**
 * Memory bytes from the plan's request (body.krypton.memory), or undefined to keep
 * KRYPTON_COMPUTER_MEMORY. The host's own size is the floor: a request asking for less gets
 * KRYPTON_COMPUTER_MEMORY. A malformed value is ignored rather than failing the start.
 */
export function resolveRequestedMemory(requested?: string): number | undefined {
  const raw = requested?.trim();
  if (!raw || isOff(raw)) return undefined;
  try {
    const bytes = parseMemoryBytes("krypton.memory", raw);
    return bytes > (computerResourceLimits().Memory ?? 0) ? bytes : undefined;
  } catch (error) {
    getLogger().warn("computer.requested_memory_ignored", { error });
    return undefined;
  }
}

/** HostConfig memory ceiling for a plan's request; Memory and MemorySwap move together. */
export function kryptonMemoryOpt(bytes?: number): { Memory?: number; MemorySwap?: number } {
  return bytes ? { Memory: bytes, MemorySwap: bytes } : {};
}

export function withStorageOpt<T extends { HostConfig?: object }>(
  options: T,
  extra: { StorageOpt?: Record<string, string>; Memory?: number; MemorySwap?: number },
): T {
  const defined = Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined));
  return Object.keys(defined).length > 0
    ? { ...options, HostConfig: { ...options.HostConfig, ...defined } }
    : options;
}

export interface ComputerDiskUsage {
  /** Bytes written to the computer's own layer (packages, caches outside the home). */
  rootfsBytes: number | null;
  /** Bytes in the persistent home, measured inside a running computer. */
  homeBytes: number | null;
  limit: string | null;
  enforced: boolean;
  driver: string;
}

/** Docker's own SizeRw, plus `du` of the home when the computer is running. */
export async function computerDiskUsage(
  docker: Docker,
  container: Docker.Container,
  image: string,
  measureHome: () => Promise<number | null>,
  env = process.env,
): Promise<ComputerDiskUsage> {
  const info = await container.inspect();
  // The list endpoint is where Docker reports the writable layer size (SizeRw).
  const [listed] = (await docker.listContainers({
    all: true,
    size: true,
    filters: { id: [container.id] },
  })) as Array<Docker.ContainerInfo & { SizeRw?: number }>;
  const support = await detectDiskQuotaSupport(docker, image);
  const limit = info.HostConfig?.StorageOpt?.size ?? resolveDiskLimit(env) ?? null;
  return {
    rootfsBytes: typeof listed?.SizeRw === "number" ? listed.SizeRw : null,
    homeBytes: info.State?.Running ? await measureHome().catch(() => null) : null,
    limit,
    enforced: Boolean(info.HostConfig?.StorageOpt?.size) && support.supported,
    driver: support.driver,
  };
}

/** Exposed for tests. */
export function resetKryptonCapacityCaches() {
  hostTotal = undefined;
  diskSupport = undefined;
}
