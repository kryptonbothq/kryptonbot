// Krypton fork, October 2026: a server with sign-ups switched off (or limited to an allowlist)
// answers sign-up with a code; the app shows a calm "closed" state for it, not an error.
const CLOSED_CODES = new Set(["REGISTRATION_CLOSED", "EMAIL_NOT_ALLOWED"]);

function closedCode(value: unknown): string | undefined {
  const code = value && typeof value === "object" && "code" in value ? value.code : undefined;
  return typeof code === "string" && CLOSED_CODES.has(code) ? code : undefined;
}

/** Keeps a closed-sign-up code from the auth response on the thrown error. */
export function withSignupsClosedCode(error: Error, body: unknown): Error {
  const code = closedCode(body);
  return code ? Object.assign(error, { code }) : error;
}

export function signupsClosedError(error: unknown): boolean {
  return closedCode(error) !== undefined;
}
