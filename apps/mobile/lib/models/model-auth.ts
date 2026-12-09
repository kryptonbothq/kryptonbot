// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { ModelOAuthBegin } from "@krypton/contracts";
import { waitForModelOAuthCompletion } from "@krypton/core";
import { rpc } from "../api/api";

export { cancelModelOAuthAttempt, finishModelOAuthAttempt } from "@krypton/core";

/** Polls with the caller's calls, which go to the Space that began the sign-in. */
export async function waitForModelOAuth(
  { loginId, expiresInSeconds }: Pick<ModelOAuthBegin, "loginId" | "expiresInSeconds">,
  signal?: AbortSignal,
  call = rpc,
) {
  return waitForModelOAuthCompletion(() => call("models/completeOAuth", { loginId }, { signal }), {
    expiresInSeconds,
    signal,
  });
}
