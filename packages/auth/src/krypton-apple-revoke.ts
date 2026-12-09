// Added for the Krypton fork, November 2026: revoke Sign in with Apple tokens on account deletion
// (App Store guideline 5.1.1(v)). Sign-in itself is the built-in Apple provider (social.ts).
import type { PrismaClient } from "@krypton/db";
import { symmetricDecrypt } from "better-auth/crypto";
import { signAppleClientSecret } from "./apple-client-secret.js";
import type { AppleProviderConfig } from "./social.js";
import type { TokenKey } from "./token-storage.js";

const APPLE_REVOKE_URL = "https://appleid.apple.com/auth/revoke";
const APPLE_TIMEOUT_MS = 10_000;

/**
 * Revokes the stored tokens of a user's Apple accounts. Returns how many accounts had a
 * revocation accepted; never throws for Apple's answer, deletion goes on.
 */
export async function revokeAppleTokens(
  prisma: Pick<PrismaClient, "account">,
  key: TokenKey,
  userId: string,
  apple: AppleProviderConfig | undefined,
  options: { fetch?: typeof fetch; now?: Date; onError?: (error: unknown) => void } = {},
): Promise<number> {
  if (!apple) return 0;
  const fetcher = options.fetch ?? globalThis.fetch;
  const accounts = await prisma.account.findMany({
    where: { userId, providerId: "apple" },
    select: { refreshToken: true, accessToken: true },
  });
  let revoked = 0;
  for (const account of accounts) {
    const stored = account.refreshToken ?? account.accessToken;
    if (!stored) continue;
    const hint = account.refreshToken ? "refresh_token" : "access_token";
    const token = await symmetricDecrypt({ key, data: stored }).catch(() => stored);
    try {
      const response = await fetcher(APPLE_REVOKE_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: apple.clientId,
          client_secret: signAppleClientSecret(apple, options.now).token,
          token,
          token_type_hint: hint,
        }).toString(),
        signal: AbortSignal.timeout(APPLE_TIMEOUT_MS),
      });
      if (response.ok) revoked += 1;
    } catch (error) {
      options.onError?.(error);
    }
  }
  return revoked;
}
