// Krypton fork: first password for accounts that sign in with Google, Apple, SSO or an email code.
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import {
  handoffSessionKey,
  hasRecentIdentityConfirmation,
  IDENTITY_CONFIRMATION_MS,
} from "./identity-confirmation.js";

export const ADD_PASSWORD_PATH = "/add-password";

/** Same code as `IDENTITY_CONFIRMATION_REQUIRED` in @krypton/contracts; clients confirm, then retry. */
const IDENTITY_CONFIRMATION_REQUIRED = "IDENTITY_CONFIRMATION_REQUIRED";

type SetPassword = (input: { body: { newPassword: string }; headers: Headers }) => Promise<unknown>;

/**
 * `POST /add-password` sets the first password. Better Auth's `setPassword` is server-only, so this
 * route guards it: refused (409) once a password exists, and only from a session that signed in
 * within the confirmation window or confirmed its identity (emailed code or fresh SSO) since.
 * Length, breach check, password-auth switch, rate limit and audit row run as for other password
 * routes, keyed on this path.
 */
export function addPassword(setPassword: SetPassword): BetterAuthPlugin {
  return {
    id: "krypton-add-password",
    endpoints: {
      addPassword: createAuthEndpoint(
        ADD_PASSWORD_PATH,
        { method: "POST", use: [sessionMiddleware] },
        async (ctx) => {
          const { session, user } = ctx.context.session;
          const newPassword = (ctx.body as { newPassword?: unknown } | undefined)?.newPassword;
          if (typeof newPassword !== "string" || !newPassword) {
            throw new APIError("BAD_REQUEST", {
              code: "INVALID_PASSWORD",
              message: "Enter a password",
            });
          }
          const adapter = ctx.context.internalAdapter;
          if ((await adapter.findCredentialAccount(user.id))?.password) throw passwordAlreadySet();
          // A young session counts as a recent sign-in unless a handoff minted it.
          const signedInRecently =
            Date.now() - new Date(session.createdAt).getTime() < IDENTITY_CONFIRMATION_MS &&
            !(await adapter.findVerificationValue(handoffSessionKey(session.id)));
          const fresh =
            signedInRecently ||
            (await hasRecentIdentityConfirmation(adapter, {
              sessionId: session.id,
              userId: user.id,
            }));
          if (!fresh) {
            throw new APIError("FORBIDDEN", {
              code: IDENTITY_CONFIRMATION_REQUIRED,
              message: "Confirm it's you",
            });
          }
          try {
            await setPassword({
              body: { newPassword },
              headers: ctx.headers ?? new Headers(),
            });
          } catch (error) {
            // A parallel request won the race between the check above and the write.
            if (error instanceof APIError && error.body?.code === "PASSWORD_ALREADY_SET")
              throw passwordAlreadySet();
            throw error;
          }
          return ctx.json({ success: true });
        },
      ),
    },
  };
}

const passwordAlreadySet = () =>
  new APIError("CONFLICT", {
    code: "PASSWORD_ALREADY_SET",
    message: "This account already has a password",
  });
