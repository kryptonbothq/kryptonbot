// Krypton fork, October 2026: resend the emailed sign-in code after a short wait.
import { useEffect, useState } from "react";
import { AccessibilityInfo, Text } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import { NativeActionButton } from "./native/native-action-button";

// The server allows 10 sends per 15 minutes, so a minute between sends never hits that limit.
export const RESEND_WAIT_SECONDS = 60;

/** Seconds left until `until` (epoch ms), ticking once a second. */
function useSecondsLeft(until: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** Mounts when a code was just sent; `onResend` returns true once a new code is on its way. */
export function KryptonResendCode({
  disabled,
  onResend,
}: {
  disabled: boolean;
  onResend: () => Promise<boolean>;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const [until, setUntil] = useState(() => Date.now() + RESEND_WAIT_SECONDS * 1000);
  const [sending, setSending] = useState(false);
  const [resent, setResent] = useState(false);
  const seconds = useSecondsLeft(until);

  async function resend() {
    setSending(true);
    setResent(false);
    try {
      if (await onResend()) {
        setResent(true);
        setUntil(Date.now() + RESEND_WAIT_SECONDS * 1000);
        AccessibilityInfo.announceForAccessibility(t("New code sent"));
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      {resent ? (
        <Text
          accessibilityRole="text"
          style={{ color: tokens.mutedForeground, marginTop: 16, textAlign: "center" }}
        >
          {t("New code sent")}
        </Text>
      ) : null}
      <NativeActionButton
        label={
          seconds > 0
            ? t("Resend code in {seconds}s", { seconds: String(seconds) })
            : t("Resend code")
        }
        prominence="quiet"
        disabled={disabled || sending || seconds > 0}
        onPress={() => void resend()}
        style={{ alignSelf: "center", marginTop: 16 }}
      />
    </>
  );
}
