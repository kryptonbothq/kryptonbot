// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { ComputerRef } from "@krypton/adapter-kit";
import type { PrismaClient } from "@krypton/db";
import { planComputerSize } from "@krypton/db";
import { toComputerRef } from "./screens/computer-support.js";

/**
 * A reference to a running computer that, if a call through it has to wake the machine, starts
 * it at its planned size. Kept out of the screen helpers, which the desktop app bundles without
 * the database.
 */
export async function wakeableComputerRef(
  prisma: Pick<PrismaClient, "computer" | "user">,
  computer: { id: string; homeKey: string; kind: string; providerRef: string | null },
): Promise<ComputerRef> {
  return { ...toComputerRef(computer), startSize: await planComputerSize(prisma, computer.id) };
}
