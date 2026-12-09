/** @jsxRuntime automatic */
// Added for the Krypton fork, November 2026 (owner 2026-10-29): account deletion is confirmed with a 6-digit code
// emailed to the account, then by typing DELETE. Every account deletes this way, password or not,
// so social and passkey accounts can delete too. The server enforces both steps:
//   1. /krypton/deletion-code/send emails a code bound to this session and the account's address.
//   2. /krypton/deletion-code/verify checks it (single use, hashed, 10 minutes, 5 tries then a
//      15-minute lock for the account) and returns a one-time deletion token.
//   3. /delete-user needs that token, from this session, for the same address, with confirm "DELETE".
// Clients that send no `confirm` (older apps, or a server without a mailer, where the web and
// mobile screens keep the older form) use the earlier proofs: password, the emailed link token,
// or a fresh SSO sign-in.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { TransactionalEmail, TransactionalEmailProvider } from "@krypton/adapter-kit";
import { recordSecurityEvent } from "@krypton/db";
import type { BetterAuthPlugin } from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  sessionMiddleware,
} from "better-auth/api";
import { Text } from "react-email";
import { oidcProofKey, sessionForAuthHook } from "./account-security.js";
import { message } from "./email.js";
import { reservePasswordAttempt } from "./identity-confirmation.js";

export const DELETION_CODE_EXPIRES_MS = 10 * 60_000;
export const DELETION_CODE_ATTEMPTS = 5;
export const DELETION_LOCK_MS = 15 * 60_000;
export const DELETION_RESEND_MS = 60_000;
/** Typed by the customer, exactly, before the account goes. */
export const DELETION_CONFIRM_WORD = "DELETE";

const codeKey = (sessionId: string) => `krypton-delete-code-${sessionId}`;
const verifiedKey = (sessionId: string) => `krypton-delete-verified-${sessionId}`;
const sentKey = (userId: string) => `krypton-delete-sent-${userId}`;
const failuresKey = (userId: string) => `krypton-delete-failures-${userId}`;

/** Quick-pick reasons offered in step 1; the free-text reason is optional and capped. */
export const DELETION_REASON_CODES = [
  "missing_features",
  "switched_service",
  "unused",
  "too_complex",
  "low_quality",
  "other",
] as const;
export type DeletionReasonCode = (typeof DELETION_REASON_CODES)[number];
export const DELETION_REASON_MAX = 500;

/** How the account was deleted, handed from the /delete-user hook to afterDelete. */
export interface DeletionDetails {
  method: "in_app" | "web";
  proof: "email_code" | "password" | "email_link" | "sso";
  reasonCode: DeletionReasonCode | null;
  reason: string | null;
}

// ponytail: per-process hand-off from the /delete-user hook to afterDelete in the same request.
// An entry left by a deletion that failed later is overwritten by the next attempt.
const pendingDetails = new Map<string, DeletionDetails>();

/** The details the /delete-user hook saw for this user, once. */
export function takeDeletionDetails(userId: string): DeletionDetails | undefined {
  const details = pendingDetails.get(userId);
  pendingDetails.delete(userId);
  return details;
}

/** Reason fields from the request: unknown codes dropped, text trimmed and capped. */
export function deletionReason(body: { reasonCode?: unknown; reason?: unknown }): {
  reasonCode: DeletionReasonCode | null;
  reason: string | null;
} {
  const reasonCode = (DELETION_REASON_CODES as readonly unknown[]).includes(body.reasonCode)
    ? (body.reasonCode as DeletionReasonCode)
    : null;
  const text = typeof body.reason === "string" ? body.reason.trim() : "";
  return { reasonCode, reason: text ? text.slice(0, DELETION_REASON_MAX) : null };
}

type Verification = { value: string; expiresAt: Date };
type Adapter = {
  findVerificationValue(identifier: string): Promise<Verification | null>;
  consumeVerificationValue(identifier: string): Promise<Verification | null>;
  createVerificationValue(data: Verification & { identifier: string }): Promise<unknown>;
  deleteVerificationByIdentifier(identifier: string): Promise<unknown>;
};

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const live = (row: Verification | null): row is Verification =>
  Boolean(row && row.expiresAt.getTime() > Date.now());

function sameHash(stored: string, candidate: string): boolean {
  const left = Buffer.from(stored, "hex");
  const right = Buffer.from(candidate, "hex");
  return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

function parse(row: Verification | null): Record<string, string> | null {
  if (!live(row)) return null;
  try {
    const value = JSON.parse(row.value) as unknown;
    return value && typeof value === "object" ? (value as Record<string, string>) : null;
  } catch {
    return null;
  }
}

const fail = (
  status: "BAD_REQUEST" | "FORBIDDEN" | "TOO_MANY_REQUESTS" | "CONFLICT",
  code: string,
  text: string,
) => new APIError(status, { code, message: text });

async function failures(adapter: Adapter, userId: string): Promise<number> {
  const row = await adapter.findVerificationValue(failuresKey(userId));
  return live(row) ? Number(row.value) || 0 : 0;
}

async function assertNotLocked(adapter: Adapter, userId: string) {
  if ((await failures(adapter, userId)) >= DELETION_CODE_ATTEMPTS)
    throw fail(
      "TOO_MANY_REQUESTS",
      "TOO_MANY_ATTEMPTS",
      "Too many wrong codes. Try again in 15 minutes.",
    );
}

export function accountDeletionCodeEmail(email: string, code: string): Promise<TransactionalEmail> {
  return message(
    email,
    "en", // Krypton fork: these emails are English only
    "Your Krypton account deletion code",
    <>
      <Text>Someone asked to delete the Krypton account for {email}.</Text>
      <Text>Enter this code in Krypton to continue:</Text>
      <Text>
        <strong>{code}</strong>
      </Text>
      <Text>
        This code expires in ten minutes. If you did not ask to delete your account, ignore this
        email and change your password: your account stays as it is.
      </Text>
    </>,
  );
}

export function accountDeletedEmail(email: string): Promise<TransactionalEmail> {
  return message(
    email,
    "en", // Krypton fork: these emails are English only
    "Your Krypton account was deleted",
    <>
      <Text>Your Krypton account for {email} was deleted.</Text>
      <Text>Your bots, chats, files, memories, computers and connected apps are gone.</Text>
      <Text>If you did not do this, reply to this email right away.</Text>
    </>,
  );
}

type LegacyAdapter = Adapter & {
  findCredentialAccount(userId: string): Promise<{ password?: string | null } | null>;
  reserveVerificationValue(data: {
    identifier: string;
    value: string;
    expiresAt: Date;
  }): Promise<boolean>;
};

/** The proofs store builds from before the three-step flow send (no `confirm` in the body). */
async function legacyProof(
  adapter: LegacyAdapter,
  session: { session: { id: string }; user: { id: string } },
  body: { password?: unknown; token?: unknown },
): Promise<DeletionDetails["proof"]> {
  const credential = await adapter.findCredentialAccount(session.user.id);
  if (credential?.password) {
    // Better Auth checks the password itself.
    if (!body.password) throw fail("BAD_REQUEST", "INVALID_PASSWORD", "Invalid password");
    // Same per-account lockout as /confirm-identity; a wrong guess keeps its attempt until it expires.
    if (!(await reservePasswordAttempt(adapter, session.user.id)))
      throw fail("TOO_MANY_REQUESTS", "TOO_MANY_REQUESTS", "Too many attempts. Try again later.");
    return "password";
  }
  // Better Auth consumes and checks the emailed deletion token against this user.
  if (typeof body.token === "string" && body.token) return "email_link";
  const proof = await adapter.findVerificationValue(oidcProofKey(session.session.id));
  if (!proof || proof.value !== session.user.id || proof.expiresAt.getTime() <= Date.now())
    throw fail(
      "FORBIDDEN",
      "REAUTHENTICATION_REQUIRED",
      "Sign in again or use an email code to delete your account",
    );
  return "sso";
}

export function kryptonAccountDeletion(email: TransactionalEmailProvider | undefined) {
  return {
    id: "krypton-account-deletion",
    endpoints: {
      kryptonSendDeletionCode: createAuthEndpoint(
        "/krypton/deletion-code/send",
        { method: "POST", use: [sessionMiddleware] },
        async (ctx) => {
          const { session, user } = ctx.context.session;
          const adapter = ctx.context.internalAdapter;
          if (!email)
            throw fail("BAD_REQUEST", "EMAIL_CODE_UNAVAILABLE", "Email codes are not available");
          await assertNotLocked(adapter, user.id);
          const sent = await adapter.findVerificationValue(sentKey(user.id));
          if (live(sent)) {
            const wait = Math.ceil((sent.expiresAt.getTime() - Date.now()) / 1000);
            throw fail(
              "TOO_MANY_REQUESTS",
              "RESEND_TOO_SOON",
              `Wait ${wait} seconds before asking for a new code.`,
            );
          }
          await adapter.deleteVerificationByIdentifier(sentKey(user.id));
          await adapter.createVerificationValue({
            identifier: sentKey(user.id),
            value: user.id,
            expiresAt: new Date(Date.now() + DELETION_RESEND_MS),
          });
          const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
          await adapter.deleteVerificationByIdentifier(verifiedKey(session.id));
          await adapter.deleteVerificationByIdentifier(codeKey(session.id));
          await adapter.createVerificationValue({
            identifier: codeKey(session.id),
            value: JSON.stringify({ u: user.id, e: user.email, h: hash(code) }),
            expiresAt: new Date(Date.now() + DELETION_CODE_EXPIRES_MS),
          });
          await email.send(await accountDeletionCodeEmail(user.email, code));
          return ctx.json({
            success: true,
            expiresInSeconds: DELETION_CODE_EXPIRES_MS / 1000,
            resendInSeconds: DELETION_RESEND_MS / 1000,
          });
        },
      ),
      kryptonVerifyDeletionCode: createAuthEndpoint(
        "/krypton/deletion-code/verify",
        { method: "POST", use: [sessionMiddleware] },
        async (ctx) => {
          const { session, user } = ctx.context.session;
          const adapter = ctx.context.internalAdapter;
          const body = (ctx.body ?? {}) as { code?: unknown };
          const code = typeof body.code === "string" ? body.code.replace(/\s/g, "") : "";
          await assertNotLocked(adapter, user.id);
          // Consuming first makes each code single use, even under concurrent guesses.
          const stored = await adapter.consumeVerificationValue(codeKey(session.id));
          const value = parse(stored);
          if (!stored || !value || value.u !== user.id || value.e !== user.email)
            throw fail("BAD_REQUEST", "OTP_EXPIRED", "Request a new code");
          if (!/^\d{6}$/.test(code) || !sameHash(value.h ?? "", hash(code))) {
            const next = (await failures(adapter, user.id)) + 1;
            await adapter.deleteVerificationByIdentifier(failuresKey(user.id));
            await adapter.createVerificationValue({
              identifier: failuresKey(user.id),
              value: String(next),
              expiresAt: new Date(Date.now() + DELETION_LOCK_MS),
            });
            if (next >= DELETION_CODE_ATTEMPTS) {
              await recordSecurityEvent({
                type: "rate_limit.hit",
                userId: user.id,
                metadata: { purpose: "account_deletion", locked: true },
              });
              throw fail(
                "TOO_MANY_REQUESTS",
                "TOO_MANY_ATTEMPTS",
                "Too many wrong codes. Try again in 15 minutes.",
              );
            }
            await adapter.createVerificationValue({
              identifier: codeKey(session.id),
              value: stored.value,
              expiresAt: stored.expiresAt,
            });
            throw fail("BAD_REQUEST", "INVALID_OTP", "Invalid code");
          }
          await adapter.deleteVerificationByIdentifier(failuresKey(user.id));
          const token = randomBytes(16).toString("hex");
          const expiresAt = new Date(Date.now() + DELETION_CODE_EXPIRES_MS);
          // Better Auth's own deletion token; the before hook below also demands the matching
          // verified row, so a token alone (or one from the old email link) never deletes.
          await adapter.createVerificationValue({
            identifier: `delete-account-${token}`,
            value: user.id,
            expiresAt,
          });
          await adapter.deleteVerificationByIdentifier(verifiedKey(session.id));
          await adapter.createVerificationValue({
            identifier: verifiedKey(session.id),
            value: JSON.stringify({
              u: user.id,
              e: user.email,
              t: hash(token),
            }),
            expiresAt,
          });
          await recordSecurityEvent({
            type: "auth.identity.confirmed",
            userId: user.id,
            metadata: { method: "email", purpose: "account_deletion" },
          });
          return ctx.json({ success: true, token });
        },
      ),
    },
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/delete-user",
          handler: createAuthMiddleware(async (ctx) => {
            const session = await sessionForAuthHook(ctx);
            if (!session) throw new APIError("UNAUTHORIZED");
            const adapter = ctx.context.internalAdapter;
            const body = (ctx.body ?? {}) as {
              token?: unknown;
              confirm?: unknown;
              password?: unknown;
              reasonCode?: unknown;
              reason?: unknown;
            };
            const method = ctx.headers?.get("origin")?.startsWith("krypton:") ? "in_app" : "web";
            const record = (proof: DeletionDetails["proof"]) =>
              pendingDetails.set(session.user.id, { method, proof, ...deletionReason(body) });
            // Owner 2026-10-29: builds already in the stores (1.0.4) send no `confirm`. Their
            // older proofs keep working so their in-app deletion (and store review) succeeds.
            if (body.confirm === undefined) {
              record(await legacyProof(adapter as LegacyAdapter, session, body));
              return;
            }
            if (typeof body.token !== "string" || !body.token)
              throw fail(
                "FORBIDDEN",
                "REAUTHENTICATION_REQUIRED",
                "Confirm the emailed code first",
              );
            // Checked before the token is used up, so a typo keeps the verified code.
            if (body.confirm !== DELETION_CONFIRM_WORD)
              throw fail("BAD_REQUEST", "CONFIRMATION_REQUIRED", "Type DELETE to confirm");
            // Single use: a second, concurrent request finds nothing and stops here.
            const value = parse(
              await adapter.consumeVerificationValue(verifiedKey(session.session.id)),
            );
            if (
              !value ||
              value.u !== session.user.id ||
              value.e !== session.user.email ||
              !sameHash(value.t ?? "", hash(body.token))
            )
              throw fail(
                "FORBIDDEN",
                "REAUTHENTICATION_REQUIRED",
                "Confirm the emailed code first",
              );
            record("email_code");
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
