// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { Actor } from "@krypton/contracts";
import { ClientError } from "@krypton/core";
import type { PrismaClient } from "@krypton/db";

export async function requireSpaceMembership(prisma: PrismaClient, actor: Actor) {
  const member = await prisma.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
    select: { userId: true },
  });
  if (!member) throw new ClientError("FORBIDDEN", "Not a member of this Space");
}
