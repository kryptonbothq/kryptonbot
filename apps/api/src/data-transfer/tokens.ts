import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Short-lived HMAC tokens for the streaming upload and download routes, bound to one job, one
 * user and one purpose (and the declared size for uploads). The routes also require the session.
 */
export interface TransferTokenClaims {
  purpose: "upload" | "download";
  jobId: string;
  userId: string;
  bytes?: number;
  expiresAt: number;
}

export const TRANSFER_TOKEN_TTL_MS = 15 * 60_000;

function sign(secret: string, payload: string): string {
  return createHmac("sha256", `data-transfer:${secret}`).update(payload).digest("base64url");
}

export function issueTransferToken(secret: string, claims: TransferTokenClaims): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${payload}.${sign(secret, payload)}`;
}

export function verifyTransferToken(
  secret: string,
  token: string | undefined | null,
  expected: { purpose: TransferTokenClaims["purpose"]; jobId: string; userId: string },
  now = Date.now(),
): TransferTokenClaims | null {
  if (!token || token.length > 2_000) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const want = Buffer.from(sign(secret, payload));
  const got = Buffer.from(signature);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let claims: TransferTokenClaims;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as TransferTokenClaims;
  } catch {
    return null;
  }
  if (
    claims.purpose !== expected.purpose ||
    claims.jobId !== expected.jobId ||
    claims.userId !== expected.userId ||
    typeof claims.expiresAt !== "number" ||
    claims.expiresAt < now
  )
    return null;
  return claims;
}
