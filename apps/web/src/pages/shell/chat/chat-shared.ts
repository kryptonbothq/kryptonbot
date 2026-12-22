// Modified for the Krypton fork, October 2026: application identity and runtime namespace.

import type { ThreadMessage } from "@krypton/contracts";
import { previewMessageText as previewText } from "@krypton/core";
import { t } from "@lingui/core/macro";

export type PendingAttachment = {
  id: string;
  threadKey: string;
  file: File;
  previewUrl?: string;
  /** Going out with a send under way, so it can no longer be removed. */
  sending?: true;
};

/** Identity colour for bots the roster no longer knows about. */
export const FALLBACK_BOT_COLOR = "#85858A";

export function previewMessageText(message: ThreadMessage): string {
  return previewText(message, { photo: t`Photo`, attachment: t`Attachment`, message: t`Message` });
}
