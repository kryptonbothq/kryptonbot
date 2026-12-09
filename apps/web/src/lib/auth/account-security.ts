// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Modified for the Krypton fork, November 2026: emailed-code account deletion steps.
// Modified for the Krypton fork, October 2026: set a first password (accounts without one).

import { accountSecuritySchema, legacyAccountSecurity } from "@krypton/contracts";
import { readBoundedJsonResponse } from "@krypton/core";
import { t } from "@lingui/core/macro";
import { authErrorText } from "../query/user-error";

export async function fetchAccountSecurity() {
  const response = await fetch("/api/auth/account-security", {
    signal: AbortSignal.timeout(8_000),
  });
  // Electron ships this client independently of the connected API version.
  if (response.status === 404) return legacyAccountSecurity;
  if (!response.ok) throw new Error(t`Could not load sign-in options`);
  try {
    return accountSecuritySchema.parse(await readBoundedJsonResponse<unknown>(response, 64 * 1024));
  } catch {
    throw new Error(t`Could not load sign-in options`);
  }
}

async function postAuth(path: string, body?: Record<string, string>) {
  const response = await fetch(`/api/auth${path}`, {
    method: "POST",
    signal: AbortSignal.timeout(8_000),
    ...(body
      ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
  if (!response.ok) {
    let error: unknown;
    try {
      error = await readBoundedJsonResponse<unknown>(response, 64 * 1024);
    } catch {
      // Gateways may return HTML or an empty body.
    }
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    // The code lets callers answer IDENTITY_CONFIRMATION_REQUIRED by confirming, then retrying.
    throw Object.assign(new Error(authErrorText(error, t`Could not continue`)), { code });
  }
}

export const requestAccountDeletionCode = () => postAuth("/request-account-deletion");

/** Krypton fork: an account deletion step failed; `code` is the server's error code. */
export class DeletionStepError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Krypton fork: account deletion steps (emailed code, then DELETE). Errors keep their code. */
async function deletionStep(path: string, body: Record<string, string>): Promise<unknown> {
  const response = await fetch(`/api/auth${path}`, {
    method: "POST",
    signal: AbortSignal.timeout(path === "/delete-user" ? 120_000 : 15_000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  let json: unknown = null;
  try {
    json = await readBoundedJsonResponse<unknown>(response, 64 * 1024);
  } catch {
    // Gateways may return HTML or an empty body.
  }
  if (response.ok) return json;
  const code =
    json && typeof json === "object" && "code" in json && typeof json.code === "string"
      ? json.code
      : undefined;
  const message =
    json && typeof json === "object" && "message" in json && typeof json.message === "string"
      ? json.message
      : t`Could not continue`;
  throw new DeletionStepError(message, code);
}

export const sendDeletionCode = () => deletionStep("/krypton/deletion-code/send", {});

export async function verifyDeletionCode(code: string): Promise<string> {
  const result = await deletionStep("/krypton/deletion-code/verify", { code });
  const token =
    result && typeof result === "object" && "token" in result ? String(result.token) : "";
  if (!token) throw new DeletionStepError(t`Could not continue`);
  return token;
}

/** The optional note kept in the audit log. */
export const DELETION_REASON_MAX = 500;

export const deleteAccount = (
  token: string,
  reason: { code?: string | null; text?: string } = {},
) =>
  deletionStep("/delete-user", {
    token,
    confirm: "DELETE",
    ...(reason.code ? { reasonCode: reason.code } : {}),
    ...(reason.text?.trim() ? { reason: reason.text.trim().slice(0, DELETION_REASON_MAX) } : {}),
  });

/** Emails a confirmation code to an account without a password. */
export const requestIdentityCode = () => postAuth("/request-identity-code");

/** Confirms this session's identity for the next few minutes. */
export const confirmIdentity = (proof: { password: string } | { code: string }) =>
  postAuth("/confirm-identity", proof);

/** Sets the first password on an account that signs in another way. Needs a recent sign-in or confirmation. */
export const addPassword = (newPassword: string) => postAuth("/add-password", { newPassword });
