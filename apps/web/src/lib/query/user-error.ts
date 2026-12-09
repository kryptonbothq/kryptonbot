// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { errorHelpUrl } from "@krypton/core";
import { errorText } from "@krypton/i18n/user-error";

export { errorCode } from "@krypton/core";
export {
  authErrorText,
  credentialIssueText,
  errorText,
  voiceAccountErrorText,
} from "@krypton/i18n/user-error";

/** Keep the documented error code's help link when turning a failure into UI copy. */
export function errorDetails(error: unknown, fallback?: string) {
  return { message: errorText(error, fallback), helpUrl: errorHelpUrl(error) };
}

export type ErrorDetails = ReturnType<typeof errorDetails>;
