// Modified for the Krypton fork, November 2026: application identity and runtime namespace.

import type { VoiceStatus } from "@krypton/contracts";
import { INCLUDED_VOICE } from "@krypton/contracts";
import { modelBillingFailure } from "@krypton/core";
import { t } from "@lingui/core/macro";

/** Never send raw provider diagnostics to speech synthesis. */
export function callFailureSpeech(error: string | null | undefined) {
  switch (modelBillingFailure(error)) {
    case "primary":
      return t`The model couldn't answer. Check your model credits or switch models.`;
    case "backup":
      return t`The backup model couldn't answer. Check its credits or switch models.`;
    default:
      return t`Something went wrong. Try again.`;
  }
}

export function cloudDefaultLabel() {
  return t`Cloud default`;
}

export function includedVoiceOption(status: VoiceStatus | null) {
  return status?.included ? [{ value: INCLUDED_VOICE, label: cloudDefaultLabel() }] : [];
}

export function liveBackupDisclosure() {
  return t`If the main voice service can’t connect, this backup receives your audio and call context. You can decline and still call.`;
}
