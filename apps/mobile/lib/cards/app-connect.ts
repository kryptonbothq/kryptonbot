// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { t } from "@lingui/core/macro";
import type { MessageBlock } from "@krypton/contracts";

export type AppConnectBlock = Extract<MessageBlock, { kind: "app_connect" }>;

export function appConnectPresentation(block: AppConnectBlock, busy = false) {
  const connected = block.status === "connected";
  return {
    title: block.name,
    description: block.description,
    showAuthorize: !connected,
    actionLabel: connected ? t`Connected` : busy ? t`Waiting…` : t`Connect`,
    connected,
  };
}
