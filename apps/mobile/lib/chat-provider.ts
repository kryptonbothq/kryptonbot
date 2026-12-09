import { connectionDisplayName } from "@krypton/contracts";
import type { ChatContextView, ChatLimits } from "@krypton/core";
import { chatLimits } from "@krypton/core";
import type { MobileModel, MobileModelCredential } from "./api/mobile-types";

export type ChatProvider = { limits: ChatLimits; name: string; focus: string };

/**
 * The connection a bot chat runs on now, as the limits section reads it: the connection of the
 * latest answer, else the bot's own. Null when no named connection can be read (none yet, still
 * loading or removed): the Provider row then stays hidden.
 */
export function chatProvider({
  view,
  usedCredentialId,
  botCredentialId,
  credentials,
  catalog,
}: {
  view: ChatContextView | null;
  usedCredentialId: string | null | undefined;
  botCredentialId: string | null | undefined;
  credentials: readonly MobileModelCredential[] | undefined;
  catalog: readonly MobileModel[] | undefined;
}): ChatProvider | null {
  const credentialId = usedCredentialId || botCredentialId || null;
  const credential = credentials?.find((entry) => entry.id === credentialId);
  const limits = view
    ? view.limits
    : !credentialId
      ? ({ kind: "included" } as const)
      : credential
        ? chatLimits(credential, credential.provider)
        : null;
  if (!limits || limits.kind === "included") return null;
  const id = limits.kind === "subscription" ? limits.credentialId : credentialId;
  const named = credentials?.find((entry) => entry.id === id);
  if (!named) return null;
  const provider =
    catalog?.find((entry) => entry.provider === named.provider)?.providerName ?? named.provider;
  return { limits, name: connectionDisplayName(named, provider), focus: named.id };
}
