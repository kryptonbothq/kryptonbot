// Krypton, 2026-11-12: the account's "Protect the computer's browser and screen" switch (owner
// ruling 2026-11-12: "Put ui and toggle in settings and off by default"). When on, the shell
// tools' desktop-protection guard refuses commands that could stop the browser, the screen or
// other programs on a graphical computer. Off (the default, and whenever it cannot be read) lets
// bots clean up stuck programs themselves.
import type { PrismaClient } from "./database/client.js";
import { runAsSystem } from "./database/row-security.js";

type ProtectionDb = Pick<PrismaClient, "kryptonComputerSetting">;

/** The account's switch; off when the account never chose. */
export async function kryptonComputerProtection(
  db: ProtectionDb,
  organizationId: string,
): Promise<boolean> {
  const row = await runAsSystem("krypton computer protection", () =>
    db.kryptonComputerSetting.findUnique({
      where: { organizationId },
      select: { computerProtection: true },
    }),
  );
  return row?.computerProtection === true;
}

export async function kryptonSaveComputerProtection(
  db: ProtectionDb,
  input: { organizationId: string; enabled: boolean; userId: string },
): Promise<void> {
  await runAsSystem("krypton computer protection", () =>
    db.kryptonComputerSetting.upsert({
      where: { organizationId: input.organizationId },
      create: {
        organizationId: input.organizationId,
        computerProtection: input.enabled,
        updatedBy: input.userId,
      },
      update: { computerProtection: input.enabled, updatedBy: input.userId },
    }),
  );
}

/** The switch for the account that owns a workspace; off when it cannot be read. */
export async function kryptonComputerProtectionForSpace(
  db: ProtectionDb & Pick<PrismaClient, "space">,
  spaceId: string,
): Promise<boolean> {
  try {
    const space = await runAsSystem("krypton computer protection", () =>
      db.space.findUnique({ where: { id: spaceId }, select: { organizationId: true } }),
    );
    return space ? await kryptonComputerProtection(db, space.organizationId) : false;
  } catch {
    return false;
  }
}
