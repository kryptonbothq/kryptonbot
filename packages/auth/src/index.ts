// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Modified for the Krypton fork, October 2026: optional sign-up admission hook and verified-email requirement for every new account.
// Modified for the Krypton fork, October 2026: set a first password (accounts without one).
// Modified for the Krypton fork, November 2026: Apple revoke on deletion, desktop browser return.
// Modified for the Krypton fork, November 2026: emailed-code account deletion (krypton-account-deletion).
import { expo } from "@better-auth/expo";
import type {
  PartnerProgram,
  ProductAnalytics,
  TransactionalEmailProvider,
} from "@krypton/adapter-kit";
import {
  AnalyticsVisitorId,
  EXACT_SIGN_IN_CALLBACK_URL,
  LAST_SIGN_IN_COOKIE,
  PartnerClickId,
  SignupAttribution,
} from "@krypton/contracts";
import {
  analyticsVisitorIdFromHeaders,
  ClientError,
  displayName,
  isMessagingEmail,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  parseEnvFlag,
  partnerClickFromHeaders,
  signupAttributionFromHeaders,
  signupPolicyFromEnv,
} from "@krypton/core";
import type { PrismaClient, SecurityEventType } from "@krypton/db";
import { clearAccountIdentity, recordSecurityEvent, runAsSystem } from "@krypton/db";
import { bestEffort } from "@krypton/logging";
import type { BetterAuthOptions } from "better-auth";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import {
  APIError,
  addOAuthServerContext,
  createAuthMiddleware,
  getOAuthState,
} from "better-auth/api";
import { parseSetCookieHeader } from "better-auth/cookies";
import { emailOTP, lastLoginMethod, organization } from "better-auth/plugins";
import {
  ACCOUNT_EXPORT_TOKEN_PREFIX,
  BOTS_EXPORT_TOKEN_PREFIX,
  consumeAccountExportToken,
  issueAccountExportToken,
  readAccountExportToken,
  spendAccountExportToken,
} from "./account-export-token.js";
import {
  accountSecurity,
  oidcProofKey,
  sessionForAuthHook,
  signedBearer,
} from "./account-security.js";
import { accountSwitching } from "./account-switching.js";
import { ADD_PASSWORD_PATH, addPassword } from "./add-password.js"; // Krypton fork hook
import { API_KEY_RATE_LIMIT, apiKeyMethods, apiKeys, syncApiKeyRateLimit } from "./api-keys.js";
import { createAppleClientSecretCache } from "./apple-client-secret.js";
import { breachedPasswordCheck } from "./breached-password.js";
import type { DirectoryEnrollment } from "./directory.js";
import { DEACTIVATED_AT_FIELD, directoryAdmission } from "./directory.js";
import type { EmailLocaleOf } from "./email.js";
import { emailLocale, passwordResetEmail, signInCodeEmail, verificationEmail } from "./email.js";
import { EXACT_SIGN_IN_CODE_PREFIX, exactSignIn } from "./exact-sign-in.js";
import {
  hasRecentIdentityConfirmation,
  identityConfirmation,
  reserveSignInCodeGuess,
} from "./identity-confirmation.js";
import {
  accountDeletedEmail,
  kryptonAccountDeletion,
  takeDeletionDetails,
} from "./krypton-account-deletion.js"; // Krypton fork hook
import { revokeAppleTokens } from "./krypton-apple-revoke.js"; // Krypton fork hook: Apple revoke on deletion
import { kryptonDesktopReturn } from "./krypton-desktop-return.js"; // Krypton fork hook
import type { mcpOAuthPlugins } from "./mcp-oauth.js";
import { MOBILE_PASSKEY_CODE_PREFIX, mobilePasskeySignIn } from "./mobile-passkey.js";
import type { OidcConfig } from "./oidc.js";
import { isCurrentOidcAccount, oidcDiscovery } from "./oidc.js";
import { passkeyRelyingParty, passkeySignIn } from "./passkey.js";
import { PHONE_PAIRING_CODE_PREFIX, phonePairing } from "./phone-pairing.js";
import { signupAdmission } from "./signup/admission.js";
import type { AppleProviderConfig, GoogleProviderConfig, SocialAuthConfig } from "./social.js";
import {
  appleUserInfo,
  googleEmailVerified,
  isBuiltinAuthorizationURL,
  requestProviderId,
  socialLinkRefusal,
  socialTrustedOrigins,
} from "./social.js";
import { socialCallbackProtection } from "./social-callback-protection.js";
import type { TokenKey } from "./token-storage.js";
import { encryptStoredOAuthTokens, openIdToken, sealIdToken } from "./token-storage.js";
import { CODE_SIGN_IN_PATH, SEND_SIGN_IN_CODE_PATH, unprovenAddress } from "./unproven-address.js";

export { hashPassword, verifyPassword } from "better-auth/crypto";
export { agentImportEmail } from "./agent-import-email.js";
export type { VerifiedApiKey } from "./api-keys.js";
export { API_KEY_PREFIX, API_KEY_RATE_LIMIT } from "./api-keys.js";
export { checkBreachedPassword } from "./breached-password.js";
export type { DirectoryAccountChange } from "./directory.js";
export { createDirectory } from "./directory.js";
export {
  emailLocale,
  passwordResetEmail,
  signInCodeEmail,
  verificationEmail,
} from "./email.js";
export { emailCopyAvailable } from "./email-copy/deployment-copy.js";
export type { HomeDeletionReason } from "./home-deletion-email.js";
export { homeDeletionEmail } from "./home-deletion-email.js";
export * from "./krypton-account-deletion.js"; // Krypton fork hook
export * from "./krypton-desktop-return.js"; // Krypton fork hook
export { MOBILE_PASSKEY_SIGN_IN_PATH } from "./mobile-passkey.js";
export { modelCreditEmail } from "./model-connection-email.js";
export type { OidcConfig } from "./oidc.js";
export { oidcAuthorizationParams } from "./oidc.js";
export {
  organizationInvitationEmail,
  spaceInvitationEmail,
} from "./organization-invitation-email.js";
export { passkeyRelyingParty } from "./passkey.js";
export {
  integrationClaimConfirmEmail,
  pluginSubmissionAdminEmail,
  pluginSubmissionReceivedEmail,
  pluginSubmissionReviewedEmail,
} from "./plugin-submission-email.js";
export { referralEmail } from "./referral-email.js";
export type { SocialAuthConfig } from "./social.js";
export { publicSignInProviders, socialAuthFromFields } from "./social.js";
export { unprovenAddressRecord } from "./unproven-address.js";
export { welcomeEmail } from "./welcome-email.js";

export interface AuthEnv {
  mcpOAuthPlugins?: ReturnType<typeof mcpOAuthPlugins>;
  analytics?: ProductAnalytics;
  partnerProgram?: PartnerProgram;
  passwordAuth?: boolean;
  /** Opt-in: rejects new passwords found in Have I Been Pwned. Calls an outside service. */
  breachedPasswordCheck?: boolean;
  oidc?: OidcConfig;
  /** Google and Apple, each present only when its credentials are set. */
  social?: SocialAuthConfig;
  secret: string;
  baseURL: string;
  webOrigin: string;
  signupsEnabled: string | undefined;
  signupAllowlist: string | undefined;
  blockDisposableEmails?: boolean;
  /** When set, only a request it accepts may create an account, whatever the signup policy. */
  admitsSignup?: (headers: Headers | undefined) => boolean;
  /** False on desktop `This computer` stacks while phone access is turned off. */
  phonePairingEnabled?: boolean;
  extraOrigins?: string[];
  /** SHA-256 signing certificate fingerprints of Android apps allowed to use this server's passkeys. */
  androidAppCertFingerprints?: string[];
  email?: TransactionalEmailProvider;
  logger?: BetterAuthOptions["logger"];
  onEmailError?: (error: unknown) => void;
  beforeDeleteUser?: (userId: string) => Promise<void>;
  /** Krypton fork hook: reports a failed Apple token revocation during account deletion. */
  onAppleRevokeError?: (error: unknown) => void;
  /** Runs once the account is gone. */
  afterDeleteUser?: (userId: string) => Promise<void>;
  /** Runs when a session row is deleted. Delivery also drops a token whose session is missing or expired. */
  afterDeleteSession?: (session: AuthSession) => Promise<void>;
  /** Runs when a password change replaces the caller's own session instead of ending it. */
  afterReplaceSession?: (previous: AuthSession, session: AuthSession) => Promise<void>;
  /** Runs after each sign-in, with the headers of the request that signed in. */
  afterSignIn?: (userId: string, headers?: Headers) => Promise<void>;
  /**
   * Krypton fork hook: with email delivery, no session (so no bot, computer or AI use) until the
   * address is verified, whatever the signup policy. Off keeps upstream: only an allowlist demands it.
   */
  requireEmailVerification?: boolean;
  /**
   * Krypton fork hook: decides registration for a new address instead of the env policy (which it
   * receives as the fallback). Returns a refusal code, or undefined to admit the address.
   */
  signupAdmission?: (
    email: string,
    envPolicy: { enabled: boolean; allowlist: string[] },
  ) => Promise<SignupRefusal | undefined>;
  /** The operator provisions accounts from a directory over SCIM (see `createDirectory`). */
  directoryProvisioning?: boolean;
  enrollMember?: DirectoryEnrollment;
  /** Requests one API key may make per minute; defaults to `API_KEY_RATE_LIMIT.maxRequests`. */
  apiKeyRequestsPerMinute?: number;
}

export type SignupRefusal = "REGISTRATION_CLOSED" | "EMAIL_NOT_ALLOWED" | "DISPOSABLE_EMAIL";

const SIGNUP_REFUSAL_MESSAGES: Record<SignupRefusal, string> = {
  REGISTRATION_CLOSED: "Registration is closed",
  EMAIL_NOT_ALLOWED: "Email is not allowed to register",
  DISPOSABLE_EMAIL: "Use a permanent email address",
};

type AuthSession = { id: string; userId: string };

const CREDENTIAL_PATHS = [
  "/sign-in/email",
  "/sign-up/email",
  "/request-password-reset",
  SEND_SIGN_IN_CODE_PATH,
  CODE_SIGN_IN_PATH,
] as const;
const SEND_VERIFICATION_EMAIL_PATH = "/send-verification-email";

/** Sign-in codes are short-lived, single use and hashed at rest. */
export const SIGN_IN_CODE_EXPIRES_IN_SECONDS = 10 * 60;

/**
 * The email OTP plugin also exposes OTP email verification, password reset and
 * email change. Krypton uses links for those, so only sign-in codes stay open.
 */
function isUnusedEmailCodePath(path: string, body: { type?: unknown } | undefined): boolean {
  if (path === SEND_SIGN_IN_CODE_PATH) return body?.type !== "sign-in";
  return path.startsWith("/email-otp/") || path === "/forget-password/email-otp";
}

/**
 * The only header Better Auth reads a client IP from. The API sets it from the socket peer and its
 * trusted proxies and drops any client-supplied copy, so a caller cannot choose its own address.
 */
export const CLIENT_IP_HEADER = "x-krypton-client-ip";

/** Routes that end sessions other than the caller's own sign-out. Recorded per deleted session. */
const REVOCATION_PATHS = new Set([
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/phone-pairing/revoke",
]);

/**
 * Whether a successful request ends every other sign-in, as someone does after losing a device.
 * Installed page apps hold their own tokens, so those end with it even when no session was left.
 */
function signsOutEverywhere(path: string, body: unknown): boolean {
  if (path === "/revoke-sessions" || path === "/revoke-other-sessions") return true;
  return path === "/change-password" && isRecord(body) && body.revokeOtherSessions === true;
}

/** Runs every cleanup even when one fails, then reports the first failure. */
async function allThenThrow(work: readonly (Promise<unknown> | undefined)[]) {
  const failed = (await Promise.allSettled(work)).find((outcome) => outcome.status === "rejected");
  if (failed) throw failed.reason;
}

function revokePageApps(prisma: PrismaClient, userId: string) {
  return runAsSystem("revoke page apps with every sign-in", () =>
    prisma.pageApp.deleteMany({ where: { userId } }),
  );
}

/** Successful account changes worth an audit row. Sign-in, sign-up, sign-out and deletion use hooks. */
const ACCOUNT_EVENT_PATHS: Record<string, SecurityEventType> = {
  "/change-password": "auth.password.changed",
  "/set-password": "auth.password.changed",
  [ADD_PASSWORD_PATH]: "auth.password.changed", // Krypton fork hook: first password
  "/passkey/verify-registration": "auth.passkey.added",
  "/passkey/update-passkey": "auth.passkey.changed",
  "/passkey/delete-passkey": "auth.passkey.removed",
};

/**
 * Shared across API processes. Off outside production so tests can sign in freely, unless
 * `AUTH_RATE_LIMIT_ENABLED` says otherwise.
 */
export function authRateLimitOptions(
  nodeEnv = process.env.NODE_ENV,
  override = process.env.AUTH_RATE_LIMIT_ENABLED,
) {
  const rule = { window: 15 * 60, max: 10 };
  return {
    enabled: parseEnvFlag("AUTH_RATE_LIMIT_ENABLED", override, nodeEnv === "production"),
    storage: "database" as const,
    customRules: {
      ...Object.fromEntries(CREDENTIAL_PATHS.map((path) => [path, rule])),
      "/request-account-deletion": { window: 600, max: 3 },
      "/delete-user": { window: 600, max: 5 },
      [SEND_VERIFICATION_EMAIL_PATH]: { window: 600, max: 3 },
      "/request-identity-code": { window: 600, max: 3 },
      "/confirm-identity": rule,
      [ADD_PASSWORD_PATH]: rule, // Krypton fork hook
      "/passkey/verify-authentication": rule,
      "/passkey/verify-registration": rule,
      // Sign-in pages request a challenge on load for passkey autofill.
      "/passkey/generate-authenticate-options": { window: 60, max: 30 },
      "/mobile-passkey/start": { window: 60, max: 30 },
      "/mobile-passkey/exchange": rule,
      "/phone-pairing/create": { window: 600, max: 10 },
      "/phone-pairing/exchange": rule,
    },
  };
}

export function createAuth(prisma: PrismaClient, env: AuthEnv) {
  if (env.passwordAuth === false && !env.oidc && !env.social?.providers.length)
    throw new Error("Disabling password auth requires OIDC, Google or Apple sign-in");
  // A failed lookup still sends the email, in the asking browser's language.
  const emailLocaleOf: EmailLocaleOf = async (account, headers) => {
    try {
      const saved = await prisma.user.findUnique({ where: account, select: { locale: true } });
      return emailLocale(saved?.locale, headers);
    } catch {
      return emailLocale(null, headers);
    }
  };
  const discovery = env.oidc ? oidcDiscovery(env.oidc) : undefined;
  const { admission, signupEmailAllowed } = signupAdmission(env);
  const { provisioned, claimable, setupWorkspace } = directoryAdmission(
    prisma,
    env.directoryProvisioning,
  );
  const emailCodeSignIn = Boolean(env.email) && env.passwordAuth !== false;
  const relyingParty =
    env.passwordAuth === false
      ? null
      : passkeyRelyingParty(env.webOrigin, env.androidAppCertFingerprints);
  const google = env.social?.providers.find(
    (provider): provider is GoogleProviderConfig => provider.id === "google",
  );
  const apple = env.social?.providers.find(
    (provider): provider is AppleProviderConfig => provider.id === "apple",
  );
  const appleSecret = apple ? createAppleClientSecretCache(apple) : undefined;
  // Better Auth's own token key, so every stored token shares one cipher and key.
  let authContext: Promise<{ secretConfig: TokenKey }> | undefined;
  // An allowlist always demands a verified address; requireEmailVerification demands it whenever
  // the deployment can send the proof. Without email delivery nothing could verify it.
  const verificationRequired = () =>
    (env.requireEmailVerification === true && Boolean(env.email)) ||
    signupPolicyFromEnv(env).allowlist.length > 0;
  const signupRefusal = async (
    email: string,
    headers: Headers | undefined,
  ): Promise<SignupRefusal | undefined> => {
    // admission(): the request's own signup policy (a local desktop host admits only its own).
    const policy = admission(headers);
    const normalized = email.trim().toLowerCase();
    if (env.signupAdmission) return env.signupAdmission(normalized, policy);
    if (!policy.enabled) return "REGISTRATION_CLOSED";
    if (!signupEmailAllowed(normalized, policy.allowlist)) return "EMAIL_NOT_ALLOWED";
    return undefined;
  };
  // The OIDC signup bypass skips the allowlist, never a closed registration.
  const registrationClosed = async (email: string, headers: Headers | undefined) =>
    (await signupRefusal(email, headers)) === "REGISTRATION_CLOSED";
  const tokenKey = async () => (await authContext!).secretConfig;
  const attributionField = {
    type: "string",
    required: false,
    input: false,
    returned: false,
  } as const;
  const auth = betterAuth({
    appName: "Krypton",
    logger: env.logger,
    secret: env.secret,
    baseURL: env.baseURL,
    disabledPaths: ["/token"],
    trustedOrigins: (request) => [
      ...buildTrustedOrigins({
        origins: [env.webOrigin, env.baseURL],
        extraOrigins: env.extraOrigins,
      }),
      APP_SCHEME_ORIGIN,
      EXACT_SCHEME_ORIGIN,
      ...socialTrustedOrigins(env.social, request),
    ],
    account: {
      accountLinking: { enabled: true, disableImplicitLinking: true, trustedProviders: [] },
      encryptOAuthTokens: true,
    },
    // Store only a hash of identifiers that carry an emailed token. Other
    // identifiers hold no secret and stay readable.
    verification: {
      storeIdentifier: {
        default: "plain",
        overrides: {
          "reset-password:": "hashed",
          "delete-account-": "hashed",
          [ACCOUNT_EXPORT_TOKEN_PREFIX]: "hashed",
          [BOTS_EXPORT_TOKEN_PREFIX]: "hashed",
          [EXACT_SIGN_IN_CODE_PREFIX]: "hashed",
          [MOBILE_PASSKEY_CODE_PREFIX]: "hashed",
          [PHONE_PAIRING_CODE_PREFIX]: "hashed",
        },
      },
    },
    rateLimit: authRateLimitOptions(),
    advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
    socialProviders: {
      ...(google
        ? {
            google: {
              clientId: google.clientId,
              clientSecret: google.clientSecret,
              mapProfileToUser: async (profile) => ({
                // An explicit link already proves control of the local account through
                // signed OAuth state; historical mailbox proof alone never admits signup.
                emailVerified:
                  googleEmailVerified(profile) ||
                  (profile.email_verified === true && Boolean((await getOAuthState())?.link)),
              }),
            },
          }
        : {}),
      ...(apple && appleSecret
        ? {
            apple: {
              clientId: apple.clientId,
              get clientSecret() {
                return appleSecret.current();
              },
              getUserInfo: async (token: Parameters<typeof appleUserInfo>[1]) =>
                appleUserInfo(prisma, token, Boolean((await getOAuthState())?.link)),
            },
          }
        : {}),
    },
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    emailAndPassword: {
      enabled: env.passwordAuth !== false,
      // Signup policy is mutable deployment state, so the request hook below
      // enforces it instead of freezing an environment value at process start.
      disableSignUp: false,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
        await revokePageApps(prisma, user.id);
        await recordSecurityEvent({
          type: "auth.password.changed",
          userId: user.id,
          metadata: { via: "/reset-password" },
        });
      },
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: env.email
        ? async ({ user, url }, request) => {
            // Keep the response timing generic. Production providers track and retry the promise,
            // while the composition root drains accepted delivery during graceful shutdown.
            void emailLocaleOf({ id: user.id }, request?.headers)
              .then(async (locale) => env.email?.send(await passwordResetEmail(user, url, locale)))
              .catch((error) => env.onEmailError?.(error));
          }
        : undefined,
    },
    emailVerification: {
      // Open signups get a session at once unless requireEmailVerification holds it until this link.
      sendOnSignUp: Boolean(env.email),
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      sendVerificationEmail: env.email
        ? async ({ user, url }, request) => {
            const verificationUrl = new URL(url);
            verificationUrl.searchParams.set(
              "callbackURL",
              new URL("/sign-in?verified=1", env.webOrigin).href,
            );
            const locale = await emailLocaleOf({ id: user.id }, request?.headers);
            await env.email!.send(
              await verificationEmail(user.email, verificationUrl.href, locale),
            );
          }
        : undefined,
    },
    user: {
      // Set by the directory; read with every session so a deactivated account is refused.
      additionalFields: {
        ...DEACTIVATED_AT_FIELD,
        labs: { type: "string[]", required: false, input: false, returned: true },
        signupSurface: attributionField,
        signupUtmSource: attributionField,
        signupUtmMedium: attributionField,
        signupUtmCampaign: attributionField,
        signupUtmContent: attributionField,
        signupUtmTerm: attributionField,
        signupReferringDomain: attributionField,
        signupPartnerClickId: attributionField,
      },
      validateUserInfo: async ({ user, source }, ctx) => {
        if (source.method !== "oauth") return;
        const providerId = source.oauth?.providerId;
        const reauthentication = (await getOAuthState())?.serverContext;
        const expectedUser = reauthentication?.reauthUserId;
        if (
          typeof expectedUser === "string" &&
          (source.action !== "sign-in" || user.id !== expectedUser)
        )
          return { error: "REAUTHENTICATION_REQUIRED" };
        if (typeof expectedUser === "string") {
          const current = await sessionForAuthHook(ctx);
          if (current && current.session.token !== reauthentication?.reauthSessionToken)
            return { error: "REAUTHENTICATION_REQUIRED" };
        }
        const builtinSocial = providerId === "google" || providerId === "apple";
        if (!builtinSocial && providerId !== "oidc") return;
        const verified = user.emailVerified === true;
        const email = String(user.email ?? "").toLowerCase();
        if (isMessagingEmail(email)) return { error: "EMAIL_NOT_AVAILABLE" };
        if (source.action === "create-user") {
          // Krypton fork: the same admission as email sign-up (signupAdmission, Admin policy).
          if (providerId === "oidc" && env.oidc?.allowSignupBypass) {
            if (await registrationClosed(email, ctx?.headers))
              return { error: "REGISTRATION_CLOSED" };
            return;
          }
          const refusal = await signupRefusal(email, ctx?.headers);
          if (refusal) return { error: refusal };
          if (!verified && (builtinSocial || verificationRequired()))
            return { error: "EMAIL_VERIFICATION_REQUIRED" };
          return;
        }
        if (builtinSocial) {
          if (source.action !== "link-account") return;
          const requested = Boolean((await getOAuthState())?.link);
          return socialLinkRefusal(prisma, String(user.id), { email, verified, requested });
        }
        if (source.action === "link-account") {
          if (!verified) return { error: "unable_to_link_account" };
          // SSO links only from a signed-in account (Settings), never implicitly by address,
          // except to claim an account the directory made and nobody has signed in to yet.
          const link = (await getOAuthState())?.link;
          if (!link)
            return (await claimable(String(user.id))) ? undefined : { error: "account_not_linked" };
          // allowDifferentEmails is for Google / Apple (Hide My Email); SSO keeps the same address.
          if (String(link.email ?? "").toLowerCase() !== email)
            return { error: "email_doesn't_match" };
          // Anyone can register an address, so linking waits for verification. Without email
          // nothing can verify; then only the account's own browser may link, since the
          // native authorization proxy can plant a link state in any other.
          const target = await ctx.context.internalAdapter.findUserById(String(user.id));
          if (
            !target ||
            (!target.emailVerified &&
              (env.email || (await sessionForAuthHook(ctx))?.user.id !== target.id))
          )
            return { error: "unable_to_link_account" };
          return;
        }
        if (source.action === "sign-in" && user.id) {
          const collision = await ctx.context.internalAdapter.findUserByEmail(email);
          if (collision && collision.user.id !== user.id) return { error: "account_not_linked" };
          const stored = await ctx.context.internalAdapter.findUserById(user.id);
          const credential = await ctx.context.internalAdapter.findCredentialAccount(user.id);
          if (credential?.password && stored?.email.toLowerCase() !== email)
            return { error: "email_does_not_match" };
          // A previous verified claim must not mask a later false/missing claim, and an
          // unverified claim must not move the account onto an address nobody proved.
          await ctx.context.internalAdapter.updateUser(
            user.id,
            verified || stored?.email.toLowerCase() === email
              ? { email, emailVerified: verified }
              : { emailVerified: false },
          );
        }
      },
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          try {
            await env.beforeDeleteUser?.(user.id);
          } catch (error) {
            if (error instanceof ClientError && error.kind === "CONFLICT")
              throw new APIError("CONFLICT", { message: error.message });
            throw error;
          }
          // Krypton fork hook: App Store 5.1.1(v), revoke Sign in with Apple tokens. Never blocks.
          await revokeAppleTokens(prisma, await tokenKey(), user.id, apple, {
            onError: env.onAppleRevokeError,
          }).catch((error) => env.onAppleRevokeError?.(error));
          await prisma.$transaction((tx) => clearAccountIdentity(tx, user.id));
        },
        afterDelete: async (user) => {
          const details = takeDeletionDetails(user.id); // Krypton fork hook
          await recordSecurityEvent({
            type: "auth.account.deleted",
            userId: user.id,
            ...(details
              ? {
                  metadata: {
                    method: details.method,
                    proof: details.proof,
                    reasonKind: details.reasonCode, // metadata drops keys named like code
                    reason: details.reason,
                  },
                }
              : {}),
          });
          // Best effort: the account is already gone, so a mail failure must not fail the request.
          if (details?.proof === "email_code")
            await env.email?.send(await accountDeletedEmail(user.email)).catch(() => undefined);
          await env.afterDeleteUser?.(user.id);
        },
      },
    },
    plugins: [
      ...(env.mcpOAuthPlugins ?? []),
      socialCallbackProtection(),
      unprovenAddress(),
      signedBearer,
      expo(),
      ...(env.passwordAuth !== false
        ? [phonePairing(prisma, { enabled: env.phonePairingEnabled === true })]
        : []),
      accountSwitching(),
      // After account switching, so an app's return carries the cookies it changed as well.
      exactSignIn(),
      accountSecurity(
        env.email,
        emailLocaleOf,
        env.oidc?.name,
        env.oidc?.issuer,
        env.passwordAuth !== false,
      ),
      kryptonAccountDeletion(env.email), // Krypton fork hook
      identityConfirmation(env.email, emailLocaleOf),
      // Krypton fork hook: first password for SSO / email-code / passkey accounts.
      addPassword((input): Promise<unknown> => auth.api.setPassword(input)),
      ...(discovery ? [discovery.plugin] : []),
      kryptonDesktopReturn(), // Krypton fork hook: server-only, unreachable over HTTP
      ...(emailCodeSignIn
        ? [
            emailOTP({
              otpLength: 6,
              expiresIn: SIGN_IN_CODE_EXPIRES_IN_SECONDS,
              allowedAttempts: 3,
              storeOTP: "hashed",
              sendVerificationOTP: async ({ email, otp }, ctx) => {
                // Like password reset, do not wait on delivery: a refused address
                // answers at once, so waiting would reveal which addresses are admitted.
                void emailLocaleOf({ email }, ctx?.headers)
                  .then(async (locale) =>
                    env.email?.send(await signInCodeEmail(email, otp, locale)),
                  )
                  .catch((error) => env.onEmailError?.(error));
              },
            }),
          ]
        : []),
      ...(env.breachedPasswordCheck ? [breachedPasswordCheck()] : []),
      // Registration keeps the plugin default: a fresh session of the signed-in user.
      // Sign-in creates its session through the session hooks below like every other method.
      ...(relyingParty ? [passkeySignIn(relyingParty), mobilePasskeySignIn(env.webOrigin)] : []),
      apiKeys(env.apiKeyRequestsPerMinute),
      // Marks the method on the sign-in page; written only alongside a new session cookie.
      lastLoginMethod({ cookieName: LAST_SIGN_IN_COOKIE }),
      organization({
        allowUserToCreateOrganization: false,
        disableOrganizationDeletion: true,
        creatorRole: "owner",
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const providerId = requestProviderId(ctx);
        if (
          (ctx.path === "/sign-in/social" || ctx.path === "/link-social") &&
          ctx.body?.idToken &&
          (providerId === "google" || providerId === "apple")
        )
          throw new APIError("FORBIDDEN", { message: "Browser sign-in required" });

        if (ctx.path === "/sign-in/social") {
          await addOAuthServerContext({
            signupAttribution: signupAttributionFromHeaders(ctx.headers),
            partnerClickId: partnerClickFromHeaders(ctx.headers),
            analyticsVisitorId: analyticsVisitorIdFromHeaders(ctx.headers),
          });
        }
        if (
          ctx.path === "/sign-in/social" &&
          typeof providerId === "string" &&
          ctx.body?.additionalData?.reauthenticate === true
        ) {
          if (providerId !== "oidc") throw new APIError("FORBIDDEN");
          const session = await sessionForAuthHook(ctx);
          if (!session || isMessagingEmail(session.user.email)) throw new APIError("UNAUTHORIZED");
          const accounts = await ctx.context.internalAdapter.findAccounts(session.user.id);
          const current = await Promise.all(
            accounts.map((account) =>
              isCurrentOidcAccount(account, env.oidc?.issuer, ctx.context.secretConfig),
            ),
          );
          const accountIds = accounts
            .filter((_, index) => current[index])
            .map((account) => account.accountId);
          if (!accountIds.length || ctx.body.idToken) throw new APIError("FORBIDDEN");
          await addOAuthServerContext({
            reauthProviderId: providerId,
            reauthUserId: session.user.id,
            reauthSessionToken: session.session.token,
            reauthAccountIds: accountIds,
            reauthStartedAt: Math.floor(Date.now() / 1_000),
          });
        }
        if (ctx.path === "/expo-authorization-proxy") {
          const authorizationURL = String(ctx.query?.authorizationURL ?? "");
          const builtin =
            env.social?.providers.some((provider) =>
              isBuiltinAuthorizationURL(provider.id, authorizationURL),
            ) ?? false;
          if (!(builtin || (await discovery?.isAuthorizationURL(authorizationURL)))) {
            throw new APIError("BAD_REQUEST", { message: "Invalid authorizationURL" });
          }
        }
        for (const value of [ctx.body?.email, ctx.body?.newEmail]) {
          if (typeof value === "string" && isMessagingEmail(value)) {
            throw new APIError("BAD_REQUEST", { message: "Email is not available" });
          }
        }
        if (
          env.passwordAuth === false &&
          [
            ...CREDENTIAL_PATHS,
            "/reset-password",
            "/change-password",
            "/set-password",
            ADD_PASSWORD_PATH,
          ].includes(ctx.path)
        ) {
          throw new APIError("FORBIDDEN", {
            code: "PASSWORD_AUTH_DISABLED",
            message: "Password authentication is disabled",
          });
        }
        if (ctx.path === "/reset-password") {
          // A reset proves the mailbox, not the logins someone added before it. Clean up
          // first, so a failure leaves the token unused for another try.
          const token = ctx.body?.token ?? ctx.query?.token;
          const reset =
            typeof token === "string"
              ? await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`)
              : null;
          const user =
            reset && reset.expiresAt > new Date()
              ? await ctx.context.internalAdapter.findUserById(reset.value)
              : null;
          if (user && !user.emailVerified) await revokeUnprovenCredentials(prisma, user.id);
        }
        if (isUnusedEmailCodePath(ctx.path, ctx.body)) throw new APIError("NOT_FOUND");
        if (ctx.path === SEND_SIGN_IN_CODE_PATH || ctx.path === CODE_SIGN_IN_PATH) {
          // A code for an unknown address creates an account, so it passes the
          // same registration policy as password signup. A refused address is
          // answered like any other so replies do not reveal which accounts exist.
          const email = String(ctx.body?.email ?? "")
            .trim()
            .toLowerCase();
          // Krypton fork: a limit per address, whichever networks the guesses come from.
          if (
            ctx.path === CODE_SIGN_IN_PATH &&
            !(await reserveSignInCodeGuess(ctx.context.internalAdapter, email))
          )
            throw new APIError("TOO_MANY_REQUESTS", {
              message: "Too many attempts. Please try again later.",
            });
          if (!(await ctx.context.internalAdapter.findUserByEmail(email))) {
            const refusal = await signupRefusal(email, ctx?.headers);
            // A throwaway domain says nothing about which accounts exist, so it is named.
            if (refusal === "DISPOSABLE_EMAIL") {
              throw new APIError("BAD_REQUEST", {
                code: refusal,
                message: SIGNUP_REFUSAL_MESSAGES[refusal],
              });
            }
            if (refusal) {
              if (ctx.path === SEND_SIGN_IN_CODE_PATH) return ctx.json({ success: true });
              throw new APIError("BAD_REQUEST", { code: "INVALID_OTP", message: "Invalid OTP" });
            }
          }
        }
        const passwordPath = ctx.path === "/sign-up/email" || ctx.path === "/sign-in/email";
        if (ctx.path === "/sign-up/email") {
          const refusal = await signupRefusal(String(ctx.body?.email ?? ""), ctx.headers);
          if (refusal) {
            throw new APIError("BAD_REQUEST", {
              code: refusal,
              message: SIGNUP_REFUSAL_MESSAGES[refusal],
            });
          }
          if (signupPolicyFromEnv(env).allowlist.length > 0 && !env.email) {
            throw new APIError("BAD_REQUEST", {
              message: "Registration requires email delivery",
            });
          }
        }
        const { findSession, updateUser } = ctx.context.internalAdapter;
        // An SSO sign-in may find an account the directory made; validateUserInfo decides.
        const directoryClaim = Boolean(env.directoryProvisioning) && isOidcCallback(ctx);
        // Google and Apple mark an email verified only for mailboxes they host, which proves
        // current control, so their sign-in may join a verified account with that address.
        const providerHostedClaim = isProviderHostedCallback(ctx);
        // Return a request-local override; mutating the shared auth options
        // would leak a concurrent request's policy into another signup.
        return {
          context: {
            context: {
              ...(passwordPath || directoryClaim || providerHostedClaim
                ? {
                    options: {
                      ...(passwordPath
                        ? { emailAndPassword: { requireEmailVerification: verificationRequired() } }
                        : {}),
                      ...(directoryClaim
                        ? {
                            account: {
                              accountLinking: {
                                disableImplicitLinking: false,
                                requireLocalEmailVerified: false,
                              },
                            },
                          }
                        : {}),
                      ...(providerHostedClaim
                        ? { account: { accountLinking: { disableImplicitLinking: false } } }
                        : {}),
                    },
                  }
                : {}),
              internalAdapter: {
                ...ctx.context.internalAdapter,
                // Better Auth drops an unverified account's logins and sessions when a
                // code proves the mailbox; credentials Krypton stores elsewhere go too.
                ...(ctx.path === CODE_SIGN_IN_PATH
                  ? {
                      updateUser: async (...args: Parameters<typeof updateUser>) => {
                        if (args[1].emailVerified === true)
                          await revokeUnprovenCredentials(prisma, args[0]);
                        return updateUser(...args);
                      },
                    }
                  : {}),
                // Authorize at lookup: bearer conversion happens after before
                // hooks, and auth mutations also read sessions through here.
                findSession: async (token: string) => {
                  const session = await findSession(token);
                  if (!session || isMessagingEmail(session.user.email)) return null;
                  if (deactivated(session.user)) return null;
                  if (session.user.emailVerified) return session;
                  if (env.oidc?.allowSignupBypass) {
                    const accounts = await ctx.context.internalAdapter.findAccounts(
                      session.user.id,
                    );
                    if (accounts.some((account) => account.providerId === "oidc")) return session;
                  }
                  // No bot, computer or AI use before the address is proven.
                  return verificationRequired() ? null : session;
                },
              },
            },
          },
        };
      }),
      after: createAuthMiddleware(async (ctx) => {
        const accountEvent = ACCOUNT_EVENT_PATHS[ctx.path];
        if (accountEvent && !(ctx.context.returned instanceof APIError)) {
          await recordSecurityEvent({
            type: accountEvent,
            userId: ctx.context.session?.user.id,
            metadata: { via: ctx.path },
          });
        }
        const signedIn = ctx.context.session?.user.id;
        if (
          signedIn &&
          signsOutEverywhere(ctx.path, ctx.body) &&
          !(ctx.context.returned instanceof APIError)
        )
          await revokePageApps(prisma, signedIn);
        const returned = ctx.context.returned;
        // These routes fall back to the stored ID token, which is sealed at rest.
        if (
          (ctx.path === "/get-access-token" || ctx.path === "/refresh-token") &&
          isRecord(returned) &&
          typeof returned.idToken === "string"
        ) {
          const idToken = await openIdToken(ctx.context.secretConfig, returned.idToken);
          return ctx.json({ ...returned, idToken: idToken ?? undefined });
        }
        const redacted = withoutSessionTokens(ctx.path, returned);
        if (redacted) return ctx.json(redacted);
        const signed = withSignedSessionToken(ctx.context, returned);
        if (signed) return ctx.json(signed);
      }),
    },
    databaseHooks: {
      account: {
        create: {
          before: async (account) => ({
            data: { ...account, idToken: await sealIdToken(await tokenKey(), account.idToken) },
          }),
        },
        update: {
          before: async (account) =>
            account.idToken === undefined
              ? undefined
              : {
                  data: {
                    ...account,
                    idToken: await sealIdToken(await tokenKey(), account.idToken),
                  },
                },
        },
      },
      session: {
        create: {
          before: async (session, ctx) => {
            // The auth adapter can still be inside the signup transaction.
            const user = await ctx?.context.internalAdapter.findUserById(session.userId);
            const oidcSignIn = isOidcCallback(ctx);
            const bypassAllowlist = oidcSignIn && env.oidc?.allowSignupBypass;
            if (!user || isMessagingEmail(user.email)) {
              throw new APIError("FORBIDDEN", {
                code: "EMAIL_VERIFICATION_REQUIRED",
                message: "Email verification required",
              });
            }
            if (deactivated(user)) {
              throw new APIError("FORBIDDEN", {
                code: "ACCOUNT_DEACTIVATED",
                message: "This account is deactivated",
              });
            }
            if (!user.emailVerified && verificationRequired() && !bypassAllowlist) {
              throw new APIError("FORBIDDEN", {
                code: "EMAIL_VERIFICATION_REQUIRED",
                message: "Email verification required",
              });
            }
            // Only admitted sessions provision a workspace; never assign administration.
            const membership = await prisma.spaceMember.findFirst({ where: { userId: user.id } });
            if (!membership) {
              // The same admission as the signup itself, so a hook-opened policy holds here too.
              const refusal = bypassAllowlist
                ? (await registrationClosed(user.email, ctx?.headers))
                  ? "REGISTRATION_CLOSED"
                  : undefined
                : await signupRefusal(user.email, ctx?.headers);
              if (refusal && !(await provisioned(user.id))) {
                throw new APIError("FORBIDDEN", {
                  code: refusal,
                  message: SIGNUP_REFUSAL_MESSAGES[refusal],
                });
              }
              await setupWorkspace(user, oidcSignIn && Boolean(env.oidc), env.enrollMember);
            }
          },
          after: async (session, ctx) => {
            await env.afterSignIn?.(session.userId, ctx?.headers);
            env.analytics?.capture(
              session.userId,
              { name: "signed_in" },
              { id: session.id, at: session.createdAt },
            );
            if (!replacedSession(ctx)) {
              await recordSecurityEvent({
                type: "auth.sign_in",
                userId: session.userId,
                ip: session.ipAddress,
                userAgent: session.userAgent,
                metadata: { via: ctx?.path ?? null, providerId: requestProviderId(ctx) },
              });
            }
            const context =
              ctx && ctx.path === "/callback/:id"
                ? (await getOAuthState())?.serverContext
                : undefined;
            // Set only after ID-token verification and exact linked-account binding.
            if (
              ctx &&
              context?.reauthProviderId === "oidc" &&
              context.reauthUserId === session.userId &&
              typeof context.reauthExpiresAt === "number" &&
              context.reauthExpiresAt > Date.now()
            ) {
              await ctx.context.internalAdapter.createVerificationValue({
                identifier: oidcProofKey(session.id),
                value: session.userId,
                expiresAt: new Date(context.reauthExpiresAt),
              });
              await recordSecurityEvent({
                type: "auth.identity.confirmed",
                userId: session.userId,
                metadata: {
                  method: "sso",
                  providerId: "oidc",
                },
              });
            }
            const previous = replacedSession(ctx);
            if (previous) {
              await allThenThrow([
                runAsSystem("move page apps to the replacing sign-in", () =>
                  prisma.pageApp.updateMany({
                    where: { sessionId: previous.id },
                    data: { sessionId: session.id },
                  }),
                ),
                env.afterReplaceSession?.(previous, session),
              ]);
            }
          },
        },
        delete: {
          after: async (session, ctx) => {
            if (ctx?.path === "/sign-out") {
              await recordSecurityEvent({ type: "auth.sign_out", userId: session.userId });
            } else if (ctx?.path && REVOCATION_PATHS.has(ctx.path)) {
              await recordSecurityEvent({
                type: "auth.session.revoked",
                userId: session.userId,
                metadata: { via: ctx.path },
              });
            }
            if (replacedSession(ctx)?.id !== session.id) {
              // A page app ends with the sign-in it was installed through, as a paired computer does.
              await allThenThrow([
                runAsSystem("end page apps with their sign-in", () =>
                  prisma.pageApp.deleteMany({ where: { sessionId: session.id } }),
                ),
                env.afterDeleteSession?.(session),
              ]);
            }
          },
        },
      },
      user: {
        create: {
          after: async (user, ctx) => {
            const attribution = SignupAttribution.safeParse({
              surface: user.signupSurface ?? undefined,
              utmSource: user.signupUtmSource ?? undefined,
              utmMedium: user.signupUtmMedium ?? undefined,
              utmCampaign: user.signupUtmCampaign ?? undefined,
              utmContent: user.signupUtmContent ?? undefined,
              utmTerm: user.signupUtmTerm ?? undefined,
              referringDomain: user.signupReferringDomain ?? undefined,
            });
            env.analytics?.capture(
              user.id,
              { name: "account_created", ...(attribution.success ? attribution.data : {}) },
              { id: user.id, at: user.createdAt },
            );
            const callbackVisitor = AnalyticsVisitorId.safeParse(
              ctx?.path === "/callback/:id"
                ? (await getOAuthState())?.serverContext?.analyticsVisitorId
                : undefined,
            );
            const analyticsVisitorId = callbackVisitor.success
              ? callbackVisitor.data
              : analyticsVisitorIdFromHeaders(ctx?.headers);
            if (analyticsVisitorId) env.analytics?.aliasVisitor?.(user.id, analyticsVisitorId);
            await recordSecurityEvent({
              type: "auth.sign_up",
              userId: user.id,
              metadata: { via: ctx?.path ?? null },
            });
            // Never holds up the signup it reports.
            const partnerClick = PartnerClickId.safeParse(user.signupPartnerClickId);
            if (env.partnerProgram && partnerClick.success)
              void bestEffort(
                "partner program signup",
                env.partnerProgram.trackSignup({
                  clickId: partnerClick.data,
                  customerId: user.id,
                  name: user.name,
                  email: user.email,
                }),
              );
          },
          before: async (user, ctx = null) => {
            if (isMessagingEmail(user.email)) {
              throw new APIError("BAD_REQUEST", { message: "Email is not available" });
            }
            const callbackAttribution = SignupAttribution.safeParse(
              ctx?.path === "/callback/:id"
                ? (await getOAuthState())?.serverContext?.signupAttribution
                : undefined,
            );
            const attribution = callbackAttribution.success
              ? callbackAttribution.data
              : signupAttributionFromHeaders(ctx?.headers);
            const callbackClick = PartnerClickId.safeParse(
              ctx?.path === "/callback/:id"
                ? (await getOAuthState())?.serverContext?.partnerClickId
                : undefined,
            );
            const partnerClickId = callbackClick.success
              ? callbackClick.data
              : partnerClickFromHeaders(ctx?.headers);
            return {
              data: {
                ...user,
                signupSurface: attribution.surface,
                signupUtmSource: attribution.utmSource,
                signupUtmMedium: attribution.utmMedium,
                signupUtmCampaign: attribution.utmCampaign,
                signupUtmContent: attribution.utmContent,
                signupUtmTerm: attribution.utmTerm,
                signupReferringDomain: attribution.referringDomain,
                signupPartnerClickId: partnerClickId,
                ...(user.name !== undefined ? { name: displayName(user.name, "") } : {}),
              },
            };
          },
        },
        update: {
          before: async (user) => {
            if (user.email && isMessagingEmail(user.email)) {
              throw new APIError("BAD_REQUEST", { message: "Email is not available" });
            }
            return {
              data: {
                ...user,
                ...(user.name !== undefined ? { name: displayName(user.name, "") } : {}),
              },
            };
          },
        },
      },
    },
  });
  authContext = auth.$context;
  return Object.assign(auth, {
    emailCodeSignIn,
    registrationOpen: (headers: Headers) => admission(headers).enabled,
    /** Encrypts OAuth tokens stored before encryption was enabled. Safe to rerun. */
    encryptStoredOAuthTokens: async () => encryptStoredOAuthTokens(prisma, await tokenKey()),
    /** Updates existing API keys to the deployment's configured per-minute request limit. */
    syncApiKeyRateLimit: async () =>
      syncApiKeyRateLimit(prisma, env.apiKeyRequestsPerMinute ?? API_KEY_RATE_LIMIT.maxRequests),
    ssoAvailability: () => discovery?.availability(),
    passkeyRpId: relyingParty?.rpID ?? null,
    hasRecentIdentityConfirmation: async (session: { sessionId: string; userId: string }) =>
      hasRecentIdentityConfirmation((await auth.$context).internalAdapter, session),
    issueAccountExportToken: async (userId: string) =>
      issueAccountExportToken((await auth.$context).internalAdapter, userId),
    readAccountExportToken: async (token: string) =>
      readAccountExportToken((await auth.$context).internalAdapter, token),
    spendAccountExportToken: async (token: string) =>
      spendAccountExportToken((await auth.$context).internalAdapter, token),
    /** For a download of chosen bots, holding whose and which as text. */
    issueBotsExportToken: async (grant: string) =>
      issueAccountExportToken(
        (await auth.$context).internalAdapter,
        grant,
        BOTS_EXPORT_TOKEN_PREFIX,
      ),
    consumeBotsExportToken: async (token: string) =>
      consumeAccountExportToken(
        (await auth.$context).internalAdapter,
        token,
        BOTS_EXPORT_TOKEN_PREFIX,
      ),
    ...apiKeyMethods(auth.api),
    disposeOidcDiscovery: () => {
      discovery?.dispose();
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

async function revokeUnprovenCredentials(prisma: PrismaClient, userId: string) {
  // Auth requests carry a database context, which a batch $transaction([...]) cannot.
  await prisma.$transaction(async (tx) => {
    await tx.passkey.deleteMany({ where: { userId } });
    await tx.account.deleteMany({ where: { userId, providerId: { not: "credential" } } });
    await tx.messagingIdentity.deleteMany({ where: { userId } });
    await tx.messagingLinkCode.deleteMany({ where: { userId } });
    await tx.pageApp.deleteMany({ where: { userId } });
    await tx.userDevice.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });
}

/**
 * Changing the password with revokeOtherSessions deletes every session, then signs the
 * caller in again, so the caller's device stays signed in under a new session.
 */
function replacedSession(
  ctx: { path?: string; context: { session?: { session: AuthSession } | null } } | null,
): AuthSession | undefined {
  return ctx?.path === "/change-password" ? ctx.context.session?.session : undefined;
}

/**
 * A session token is a bearer credential. Session reads describe sessions
 * without handing any of them out; sign-in and sign-up still return the token
 * they just issued. Returns the redacted body, or undefined to keep it.
 */
function withoutSessionTokens(
  path: string,
  returned: unknown,
): Record<string, unknown> | unknown[] | undefined {
  if (path === "/list-sessions" && Array.isArray(returned)) {
    return returned.map(withoutToken);
  }
  if (
    (path === "/get-session" || path === "/update-session") &&
    isRecord(returned) &&
    isRecord(returned.session)
  ) {
    return { ...returned, session: withoutToken(returned.session) };
  }
  return undefined;
}

/**
 * A sign-in body carries the new session's raw token, which the bearer plugin
 * refuses. Swap in the signed value from the session cookie, so a native client
 * that keeps the body token stores a bearer that works.
 */
function withSignedSessionToken(
  context: {
    newSession: { session: { token: string } } | null;
    responseHeaders?: Headers;
    authCookies: { sessionToken: { name: string } };
  },
  returned: unknown,
): Record<string, unknown> | undefined {
  const token = context.newSession?.session.token;
  if (!token || !isRecord(returned)) return undefined;
  const cookie = parseSetCookieHeader(context.responseHeaders?.get("set-cookie") ?? "").get(
    context.authCookies.sessionToken.name,
  );
  if (!cookie?.value || cookie["max-age"] === 0) return undefined;
  const signed = decodeURIComponent(cookie.value);
  if (!signed.startsWith(`${token}.`)) return undefined;
  if (returned.token === token) return { ...returned, token: signed };
  if (isRecord(returned.session) && returned.session.token === token) {
    return { ...returned, session: { ...returned.session, token: signed } };
  }
  return undefined;
}

function withoutToken(session: unknown): unknown {
  if (!isRecord(session)) return session;
  const { token: _token, ...rest } = session;
  return rest;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export interface TrustedOriginsInput {
  /** Trusted along with their localhost↔127.0.0.1 twins. */
  origins: string[];
  /** Trusted exactly as given. */
  extraOrigins?: string[];
  /**
   * For matching a request's Origin header: also trust each origin's normalized form and its
   * [::1] twin, and leave out empty values and the app scheme, which that check accepts first.
   */
  requestOrigins?: boolean;
}

/** The one trusted-origin list, for Better Auth and the API's request origin check. */
export function buildTrustedOrigins({
  origins,
  extraOrigins = [],
  requestOrigins = false,
}: TrustedOriginsInput): string[] {
  const listed = requestOrigins
    ? origins.filter((origin) => origin && origin !== APP_SCHEME_ORIGIN)
    : origins;
  const variants = listed.flatMap(requestOrigins ? requestOriginVariants : loopbackTwinOrigins);
  return [...new Set([...listed, ...extraOrigins, ...variants])];
}

const APP_SCHEME_ORIGIN = "krypton://";
const EXACT_SCHEME_ORIGIN = `${new URL(EXACT_SIGN_IN_CALLBACK_URL).protocol}//`;

function requestOriginVariants(origin: string): string[] {
  const variants = loopbackTwinOrigins(origin);
  try {
    const url = new URL(origin);
    if (url.protocol === "http:" || url.protocol === "https:") {
      variants.push(url.origin);
    }
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
      const v6 = new URL(origin);
      v6.hostname = "[::1]";
      variants.push(v6.origin);
    }
  } catch {
    return variants;
  }
  return variants;
}

function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

/** Same-scheme/port localhost and 127.0.0.1 variants when `origin` is loopback. */
function loopbackTwinOrigins(origin: string): string[] {
  try {
    const url = new URL(origin);
    if (!isLoopbackHost(url.hostname)) return [];
    const twins: string[] = [];
    for (const host of ["localhost", "127.0.0.1"] as const) {
      if (host === url.hostname) continue;
      const twin = new URL(origin);
      twin.hostname = host;
      twins.push(twin.origin);
    }
    return twins;
  } catch {
    return [];
  }
}

/**
 * Spaces are Better Auth organizations, but their lifecycle belongs to the
 * product RPCs. No client calls the organization plugin over HTTP, so every
 * route under it stays closed, including ones a future plugin version adds.
 */
export function isBlockedAuthPath(path: string): boolean {
  // API keys are managed through the app's procedures, which ask the person to confirm it's them.
  return (
    path.startsWith("/organization") ||
    path.startsWith("/api-key") ||
    path === "/oauth2/consent" ||
    // Krypton fork hook: Krypton ships no "exact" app; its sign-in exchange stays closed.
    path.startsWith("/exact-sign-in") ||
    // Krypton fork hook: the browser passkey hand-off to the mobile app sends a session code to
    // the app's URL scheme, which another installed app could claim. Store apps use native passkeys.
    path.startsWith("/mobile-passkey")
  );
}

/** Set while the directory has turned the account off. */
function deactivated(user: object): boolean {
  return "deactivatedAt" in user && Boolean(user.deactivatedAt);
}

function isProviderHostedCallback(
  ctx: { path?: string; params?: Record<string, unknown> } | null | undefined,
): boolean {
  return (
    ctx?.path === "/callback/:id" && (ctx.params?.id === "google" || ctx.params?.id === "apple")
  );
}

function isOidcCallback(
  ctx: { path?: string; params?: Record<string, unknown> } | null | undefined,
): boolean {
  return ctx?.path === "/callback/:id" && ctx.params?.id === "oidc";
}
