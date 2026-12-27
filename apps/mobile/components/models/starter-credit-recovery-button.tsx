// Modified for the Krypton fork, November 2026: application identity and runtime namespace.

import { useStarterCreditRecovery } from "@krypton/chat-ui/hooks";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { analyticsClient, reportStarterCreditRecovery } from "../../lib/native/analytics-surface";
import { NativeActionButton } from "../native/native-action-button";

export function StarterCreditRecoveryButton() {
  const { t } = useLingui();
  const router = useRouter();
  const clicked = useStarterCreditRecovery(analyticsClient().surface, reportStarterCreditRecovery);
  return (
    <NativeActionButton
      label={t`Try with Krypton credits`}
      prominence="plain"
      onPress={() => {
        clicked();
        router.dismissTo("/");
      }}
    />
  );
}
