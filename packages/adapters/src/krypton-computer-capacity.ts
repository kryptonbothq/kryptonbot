// Krypton fork, October 2026: computer capacity on top of upstream's idle sleep.
// - KRYPTON_COMPUTER_IDLE_MINUTES feeds upstream's sandboxIdleMs()/computerIdleSleepEnabled().
// - The account's "Sleep when idle" setting (krypton-computer-sleep.ts) decides idle sleep first.
// - A per-workspace policy hook (plans) can lengthen idle time, set disk and admission priority.
// - When the host is full, upstream's sleepComputerIfIdle sleeps the longest-idle computer of
//   another workspace, then provisioning retries. Busy computers are never touched: that
//   function itself refuses while a run, lease, takeover grace or background job holds one.
import type { AgentHomeStore, JobPublisher, SandboxProvider } from "@krypton/adapter-kit";
import { computerSleepJob } from "@krypton/adapter-kit";
import type { PrismaClient, ThreadEvents } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import { ComputerCapacityError } from "./providers/computer/docker/docker-sandbox.js";
import {
  type KryptonComputerSleepState,
  kryptonComputerSleepForSpace,
} from "./krypton-computer-sleep.js";

const MINUTE = 60_000;
const DEFAULT_IDLE_MINUTES = 15;
const DEFAULT_ADMISSION_WAIT_MS = 2 * MINUTE;
const ADMISSION_RETRY_MS = 5_000;
/** Viewers heartbeat every 60 s and refresh updatedAt; three beats of silence before eviction. */
export const EVICTION_MIN_IDLE_MS = 3 * MINUTE;
const EVICTION_CANDIDATES = 10;
const MAX_EVICTIONS_PER_START = 2;
const TRANSIENT_RETRIES = 3;
const TRANSIENT_RETRY_MS = 5_000;

/**
 * Idle time in ms from KRYPTON_COMPUTER_IDLE_MINUTES (the Krypton compose files default it to
 * 15), 0 when set to 0 (idle sleep off), or undefined when unset so upstream's SANDBOX_IDLE_MS
 * and its 10-minute default apply unchanged.
 */
export function kryptonIdleMs(env = process.env): number | undefined {
  const raw = env.KRYPTON_COMPUTER_IDLE_MINUTES?.trim();
  if (!raw) return undefined;
  const minutes = Number(raw);
  // ponytail: a malformed value keeps the safe default rather than disabling sleep or crashing.
  if (!Number.isFinite(minutes) || minutes < 0) return DEFAULT_IDLE_MINUTES * MINUTE;
  return minutes === 0 ? 0 : Math.max(Math.round(minutes * MINUTE), 30_000);
}

/** What a workspace's plan says about its computer. Every field is optional. */
export interface KryptonComputerPolicy {
  /** Idle time before sleep; longer than the global default only (0 = never sleep). */
  idleMs?: number;
  /** Docker size string for the computer's disk, e.g. "20g". */
  disk?: string;
  /** Docker memory limit for the computer, e.g. "4g"; unset keeps KRYPTON_COMPUTER_MEMORY. */
  memory?: string;
  /** Higher keeps a computer awake longer when the host must make room. */
  priority?: number;
}

type PolicyResolver = (spaceId: string) => Promise<KryptonComputerPolicy | undefined>;
let resolvePolicy: PolicyResolver | undefined;

/** The cloud build registers its plan lookup here once at startup. */
export function setKryptonComputerPolicy(resolver: PolicyResolver | undefined) {
  resolvePolicy = resolver;
}

export async function kryptonComputerPolicy(spaceId: string): Promise<KryptonComputerPolicy> {
  if (!resolvePolicy || !spaceId) return {};
  try {
    return (await resolvePolicy(spaceId)) ?? {};
  } catch (error) {
    // Unknown policy: behave like upstream.
    getLogger().warn("computer.policy_unavailable", { "space.id": spaceId, error });
    return {};
  }
}

/** Provision request extras the Docker supervisor understands; undefined sends nothing new. */
export async function kryptonProvisionLimits(spaceId: string) {
  const { disk, memory } = await kryptonComputerPolicy(spaceId);
  if (!disk && !memory) return undefined;
  return { ...(disk ? { disk } : {}), ...(memory ? { memory } : {}) };
}

type IdleDeps = { prisma: PrismaClient; jobs: JobPublisher };

/** Newest sign of use: a viewer heartbeat or state change, or a run on this computer. */
async function lastActivity(prisma: PrismaClient, computer: { id: string; updatedAt: Date }) {
  const run = await prisma.run.findFirst({
    where: { bot: { computerId: computer.id } },
    orderBy: { updatedAt: "desc" },
    select: { updatedAt: true },
  });
  return Math.max(computer.updatedAt.getTime(), run?.updatedAt.getTime() ?? 0);
}

/**
 * Called by sleepComputerIfIdle before it checks anything else. True means "not yet": a plan
 * with a longer idle time pushes the sleep job to last use + that time. Without a plan policy
 * this returns false immediately, so upstream behaviour is unchanged.
 */
export async function kryptonDeferIdleSleep(
  deps: IdleDeps,
  computer: { id: string; spaceId: string; updatedAt: Date },
  globalIdleMs: number,
  evicting = false,
): Promise<boolean> {
  // A host that must make room still sleeps idle computers, whatever the account chose.
  if (evicting) return false;
  const sleep = await kryptonComputerSleepForSpace(
    deps.prisma,
    computer.spaceId,
    globalIdleMs / MINUTE,
  );
  if (sleep) return deferForSleepSetting(deps, computer, sleep, globalIdleMs);
  if (!resolvePolicy) return false;
  const { idleMs } = await kryptonComputerPolicy(computer.spaceId);
  if (idleMs === undefined || (idleMs > 0 && idleMs <= globalIdleMs)) return false;
  if (idleMs === 0) return true;
  const due = (await lastActivity(deps.prisma, computer)) + idleMs;
  if (due <= Date.now()) return false;
  await deps.jobs.enqueue(computerSleepJob(computer.id, new Date(due)));
  return true;
}

/**
 * "Sleep when idle" off: stay awake and look again after the deployment idle time, so switching
 * it back on takes effect on the next check without a restart. On: sleep after its minutes,
 * which only ever lengthen the deployment's own idle time.
 */
async function deferForSleepSetting(
  deps: IdleDeps,
  computer: { id: string; updatedAt: Date },
  sleep: KryptonComputerSleepState,
  globalIdleMs: number,
): Promise<boolean> {
  if (!sleep.enabled) {
    await deps.jobs.enqueue(computerSleepJob(computer.id, new Date(Date.now() + globalIdleMs)));
    return true;
  }
  const idleMs = sleep.idleMinutes * MINUTE;
  if (idleMs <= globalIdleMs) return false;
  const due = (await lastActivity(deps.prisma, computer)) + idleMs;
  if (due <= Date.now()) return false;
  await deps.jobs.enqueue(computerSleepJob(computer.id, new Date(due)));
  return true;
}

/** The supervisor's memory-admission text, kept so the user sees it instead of a generic 503. */
export function kryptonBusyMessage(detail: string): string | undefined {
  return /Computer is starting soon: the server is busy\./.test(detail)
    ? "Computer is starting soon: the server is busy. Retrying automatically."
    : undefined;
}

/** Host-capacity refusals only; a workspace's own computer limit is not something to wait out. */
export function isHostCapacityError(error: unknown): error is ComputerCapacityError {
  if (!(error instanceof ComputerCapacityError)) return false;
  if (error.status === 503) return /server is busy/i.test(error.message);
  return !/for space/i.test(error.message);
}

/** Upstream's 503 for an inventory or reservation it could not confirm; the next try usually can. */
export function isTransientCapacityError(error: unknown): boolean {
  return (
    error instanceof ComputerCapacityError &&
    error.status === 503 &&
    !/server is busy/i.test(error.message)
  );
}

export function admissionWaitMs(env = process.env): number {
  const raw = env.KRYPTON_COMPUTER_ADMISSION_WAIT_MS?.trim();
  const value = raw ? Number(raw) : DEFAULT_ADMISSION_WAIT_MS;
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_ADMISSION_WAIT_MS;
}

export type SleepDeps = {
  prisma: PrismaClient;
  sandbox: SandboxProvider;
  home: AgentHomeStore;
  jobs: JobPublisher;
  events: ThreadEvents;
};
type SleepIfIdle = (
  deps: SleepDeps,
  computerId: string,
  options?: { kryptonEvict?: boolean },
) => Promise<void>;

/** Eviction order: lowest plan priority first, then longest since last use. */
export function evictionOrder<T extends { priority: number; idleSince: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.priority - b.priority || a.idleSince - b.idleSince);
}

/** Sleep one idle computer of another workspace. Returns whether one was stopped. */
export async function sleepIdleComputerForRoom(
  deps: SleepDeps,
  sleepIfIdle: SleepIfIdle,
  requester: { id: string; spaceId: string; kind: string },
): Promise<boolean> {
  const idleBefore = new Date(Date.now() - EVICTION_MIN_IDLE_MS);
  const candidates = await deps.prisma.computer.findMany({
    where: {
      id: { not: requester.id },
      spaceId: { not: requester.spaceId },
      kind: requester.kind,
      state: "running",
      providerRef: { not: null },
      maintenanceId: null,
      executionRunId: null,
      controlLeaseId: null,
      updatedAt: { lt: idleBefore },
    },
    orderBy: { updatedAt: "asc" },
    take: EVICTION_CANDIDATES,
    select: { id: true, spaceId: true, updatedAt: true },
  });
  const ranked = evictionOrder(
    await Promise.all(
      candidates.map(async (candidate) => ({
        ...candidate,
        priority: (await kryptonComputerPolicy(candidate.spaceId)).priority ?? 0,
        idleSince: await lastActivity(deps.prisma, candidate),
      })),
    ),
  ).filter((candidate) => candidate.idleSince < idleBefore.getTime());
  for (const candidate of ranked) {
    try {
      await sleepIfIdle(deps, candidate.id, { kryptonEvict: true });
    } catch (error) {
      getLogger().warn("computer.evict_failed", { "computer.id": candidate.id, error });
      continue;
    }
    const after = await deps.prisma.computer.findUnique({
      where: { id: candidate.id },
      select: { state: true },
    });
    if (after?.state === "suspended") {
      getLogger().info("computer.evicted_for_room", {
        "computer.id": candidate.id,
        "computer.for": requester.id,
      });
      return true;
    }
  }
  return false;
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

/**
 * Wraps the provider call in provisionComputer. On a host-capacity refusal: sleep an idle
 * computer elsewhere and retry; otherwise wait and retry until KRYPTON_COMPUTER_ADMISSION_WAIT_MS
 * (default 2 min, 0 = no wait), then rethrow the friendly capacity error. Upstream's transient
 * "being reconciled" 503 (it asks the client to retry after 5 s) is retried a few times too.
 */
export async function provisionWithRoom<T>(
  deps: SleepDeps,
  sleepIfIdle: SleepIfIdle,
  requester: { id: string; spaceId: string; kind: string },
  signal: AbortSignal,
  provision: () => Promise<T>,
): Promise<T> {
  const deadline = Date.now() + admissionWaitMs();
  let evictions = 0;
  let transient = 0;
  for (;;) {
    try {
      return await provision();
    } catch (error) {
      if (isTransientCapacityError(error) && transient < TRANSIENT_RETRIES) {
        transient += 1;
        await delay(TRANSIENT_RETRY_MS, signal);
        continue;
      }
      if (!isHostCapacityError(error)) throw error;
      // ponytail: at most two evictions per start, so a race cannot empty the host.
      if (
        evictions < MAX_EVICTIONS_PER_START &&
        (await sleepIdleComputerForRoom(deps, sleepIfIdle, requester).catch(() => false))
      ) {
        evictions += 1;
        continue;
      }
      if (Date.now() + ADMISSION_RETRY_MS > deadline) throw error;
      getLogger().info("computer.admission_wait", { "computer.id": requester.id });
      await delay(ADMISSION_RETRY_MS, signal);
    }
  }
}
