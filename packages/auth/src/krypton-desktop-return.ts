// Added for the Krypton fork, November 2026: browser-to-desktop sign-in return. One server-only
// Better Auth endpoint that signs the desktop app in as a user the API has already verified (from a
// one-time code the system browser asked for after Continue with Google / Apple). It goes through
// internalAdapter.createSession, so the session hooks apply the same admission rules as any other
// sign-in, then sets the normal cookie.
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { handoffSessionKey, IDENTITY_CONFIRMATION_MS } from "./identity-confirmation.js";

export interface KryptonDesktopReturnSessionBody {
  userId: string;
  ip: string | null;
  userAgent: string | null;
}

export function kryptonDesktopReturn(): BetterAuthPlugin {
  return {
    id: "krypton-desktop-return",
    endpoints: {
      kryptonDesktopReturnSession: createAuthEndpoint(
        "/krypton-desktop-return/session",
        { method: "POST", metadata: { SERVER_ONLY: true } },
        async (ctx) => {
          const input = ctx.body as KryptonDesktopReturnSessionBody;
          const user = await ctx.context.internalAdapter.findUserById(input.userId);
          if (!user) throw new APIError("NOT_FOUND");
          const session = await ctx.context.internalAdapter.createSession(user.id, false, {
            ipAddress: input.ip ?? undefined,
            userAgent: input.userAgent ?? undefined,
          });
          if (!session) throw new APIError("INTERNAL_SERVER_ERROR");
          // Not an interactive sign-in: /add-password must not take this session's age as proof.
          await ctx.context.internalAdapter.createVerificationValue({
            identifier: handoffSessionKey(session.id),
            value: user.id,
            expiresAt: new Date(Date.now() + IDENTITY_CONFIRMATION_MS),
          });
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true });
        },
      ),
    },
  };
}
