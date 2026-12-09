// Krypton fork, October 2026: the account's "Sleep when idle" setting for its computers.
// Self-host: the member switches it; on by default with the deployment's idle time. A cloud build
// registers its own resolver (plan, admin override, dedicated-host default) with
// setKryptonComputerSleepResolver. Any failure leaves upstream's idle sleep exactly as it was.
import type { PrismaClient } from "@krypton/db";
import { runAsSystem } from "@krypton/db";
import { getLogger } from "@krypton/logging";

/** Why the member cannot switch it: the plan has no computer, an admin set it, or nothing sleeps. */
export type KryptonSleepLock = "plan" | "admin" | "always_awake";

export interface KryptonComputerSleepState {
  /** Computers sleep when idle, after every rule is applied. */
  enabled: boolean;
  /** Minutes without use before sleeping while enabled; 0 when sleep never applies. */
  idleMinutes: number;
  /** Set when the member cannot switch it. */
  locked: KryptonSleepLock | null;
  /** The member's own choice; null until they choose. */
  choice: boolean | null;
}

export interface KryptonSleepInput {
  organizationId: string;
  choice: boolean | null;
  /** The deployment's idle time; 0 when idle sleep is off for the whole deployment. */
  deploymentMinutes: number;
}

export type KryptonSleepResolver = (
  input: KryptonSleepInput,
) => Promise<KryptonComputerSleepState | undefined>;

let resolver: KryptonSleepResolver | undefined;

/** The cloud build registers its plan rules here once at startup. */
export function setKryptonComputerSleepResolver(next: KryptonSleepResolver | undefined) {
  resolver = next;
}

/** Self-host: on by default, the member decides, and a deployment with sleep off stays awake. */
export function kryptonDefaultSleepState(input: KryptonSleepInput): KryptonComputerSleepState {
  if (input.deploymentMinutes <= 0)
    return { enabled: false, idleMinutes: 0, locked: "always_awake", choice: input.choice };
  return {
    enabled: input.choice ?? true,
    idleMinutes: input.deploymentMinutes,
    locked: null,
    choice: input.choice,
  };
}

type SleepDb = Pick<PrismaClient, "kryptonComputerSetting" | "space">;

export async function kryptonComputerSleepState(
  prisma: SleepDb,
  organizationId: string,
  deploymentMinutes: number,
): Promise<KryptonComputerSleepState> {
  const row = await runAsSystem("krypton computer sleep", () =>
    prisma.kryptonComputerSetting.findUnique({ where: { organizationId } }),
  );
  const input = { organizationId, choice: row?.sleepWhenIdle ?? null, deploymentMinutes };
  return (await resolver?.(input)) ?? kryptonDefaultSleepState(input);
}

/**
 * The state for the account that owns a workspace, or undefined when it cannot be read: the
 * idle check then behaves like upstream (sleep on, deployment idle time).
 */
export async function kryptonComputerSleepForSpace(
  prisma: SleepDb,
  spaceId: string,
  deploymentMinutes: number,
): Promise<KryptonComputerSleepState | undefined> {
  try {
    const space = await runAsSystem("krypton computer sleep", () =>
      prisma.space.findUnique({ where: { id: spaceId }, select: { organizationId: true } }),
    );
    if (!space) return undefined;
    return await kryptonComputerSleepState(prisma, space.organizationId, deploymentMinutes);
  } catch (error) {
    getLogger().warn("computer.sleep_setting_unavailable", { "space.id": spaceId, error });
    return undefined;
  }
}

export async function saveKryptonComputerSleepChoice(
  prisma: SleepDb,
  organizationId: string,
  sleepWhenIdle: boolean,
  userId: string,
): Promise<void> {
  await runAsSystem("krypton computer sleep", () =>
    prisma.kryptonComputerSetting.upsert({
      where: { organizationId },
      create: { organizationId, sleepWhenIdle, updatedBy: userId },
      update: { sleepWhenIdle, updatedBy: userId },
    }),
  );
}
