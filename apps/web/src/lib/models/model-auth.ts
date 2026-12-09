// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { ModelOAuthBegin } from "@krypton/contracts";
import { waitForModelOAuthCompletion } from "@krypton/core";
import type { RpcClient } from "../query/rpc";
import { rpc } from "../query/rpc";

export type { ModelCatalogEntry, ModelCredential, ModelOAuthBegin } from "@krypton/contracts";
export { cancelModelOAuthAttempt, finishModelOAuthAttempt } from "@krypton/core";

/** `client` must be the one that began the sign-in: the login belongs to its space. */
export async function waitForModelOAuth(
  { loginId, expiresInSeconds }: Pick<ModelOAuthBegin, "loginId" | "expiresInSeconds">,
  signal?: AbortSignal,
  client: RpcClient = rpc,
) {
  return waitForModelOAuthCompletion(() => client.models.completeOAuth({ loginId }, { signal }), {
    expiresInSeconds,
    signal,
  });
}
