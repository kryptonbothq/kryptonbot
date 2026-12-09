// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { aiRecipient, voiceEndpoint } from "@krypton/adapters";
import type { Actor } from "@krypton/contracts";
import { AI_DISCLOSURE_VERSION } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";

export async function hasCredentialVoiceConsent(
  prisma: Pick<PrismaClient, "aiDataConsent">,
  actor: Pick<Actor, "userId" | "spaceId">,
  provider: string,
  credential: string,
  operation: "synthesize" | "transcribe" = "transcribe",
): Promise<boolean> {
  const recipient = aiRecipient({
    provider,
    use: "voice",
    baseUrl: voiceEndpoint(provider, credential, operation),
  });
  if (!recipient) return true;
  const allowed = await prisma.aiDataConsent.findFirst({
    where: {
      userId: actor.userId,
      spaceId: actor.spaceId,
      version: AI_DISCLOSURE_VERSION,
      recipientKey: recipient.key,
    },
    select: { recipientKey: true },
  });
  return Boolean(allowed);
}
