// Krypton fork, October 2026: the sleeping and waking states in the mobile computer preview, like
// the web. Sleeping: a moon, "Sleeping" and Wake (which opens it the same way as tapping the
// preview). Waking: "Waking up…" with a gentle pulse that stays still under Reduce Motion.
import type { ComputerStatus } from "@krypton/contracts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Text, View } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { KRYPTON_WAKE_FLASH_MS, kryptonSleepView } from "../lib/krypton-computer-sleep-view";
import { useMobileTokens } from "../lib/native/native";
import { NativeActionButton } from "./native/native-action-button";
import { NativeSymbol } from "./native/native-symbol";

function usePulse(): Animated.Value {
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => true)
      .then((reduced) => {
        if (!active || reduced) return;
        loop = Animated.loop(
          Animated.sequence([
            Animated.timing(opacity, { toValue: 0.35, duration: 700, useNativeDriver: true }),
            Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
          ]),
        );
        loop.start();
      });
    return () => {
      active = false;
      loop?.stop();
    };
  }, [opacity]);
  return opacity;
}

function Moon({ waking }: { waking: boolean }) {
  const tokens = useMobileTokens();
  const pulse = usePulse();
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: 56,
        height: 56,
        borderRadius: 28,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: tokens.muted,
        opacity: waking ? pulse : 1,
      }}
    >
      <NativeSymbol
        ios={waking ? "moon.fill" : "moon.zzz.fill"}
        android="moon-outline"
        size={24}
        color={waking ? tokens.primary : tokens.mutedForeground}
      />
    </Animated.View>
  );
}

export function KryptonComputerSleeping({ onWake }: { onWake?: () => void }) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  return (
    <View testID="krypton-computer-sleeping" style={{ alignItems: "center", gap: 10 }}>
      <Moon waking={false} />
      <Text style={{ color: tokens.foreground, fontSize: 16, fontWeight: "600" }}>
        {t("Sleeping")}
      </Text>
      <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>
        {t("Opens in a few seconds")}
      </Text>
      {onWake ? (
        <NativeActionButton
          label={t("Wake")}
          prominence="secondary"
          fill={false}
          onPress={onWake}
        />
      ) : null}
    </View>
  );
}

export function KryptonComputerWaking() {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  return (
    <View
      testID="krypton-computer-waking"
      accessibilityRole="progressbar"
      accessibilityLabel={t("Waking up…")}
      accessibilityState={{ busy: true }}
      style={{ alignItems: "center", gap: 10 }}
    >
      <Moon waking />
      <Text style={{ color: tokens.foreground, fontSize: 16, fontWeight: "600" }}>
        {t("Waking up…")}
      </Text>
    </View>
  );
}

/** The sleep or wake view for the preview, or null when the regular preview applies. */
export function useKryptonComputerSleep(
  computer: ComputerStatus | null,
  booting: boolean,
  /** The screen's own open: a wake boots it the same way as tapping the preview. */
  openComputer: (options: { takeControl: boolean }) => Promise<void>,
): ReactNode {
  const starting = booting || computer?.state === "booting";
  const settled = useRef<{ botId: string; state: ComputerStatus["state"] } | null>(null);
  if (computer && !starting) settled.current = { botId: computer.botId, state: computer.state };
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!starting) return;
    const timer = setTimeout(() => setSlow(true), KRYPTON_WAKE_FLASH_MS);
    return () => clearTimeout(timer);
  }, [starting]);
  const view = kryptonSleepView({
    state: computer?.state,
    booting,
    wasSuspended:
      settled.current?.state === "suspended" && settled.current.botId === computer?.botId,
    slow,
  });
  const content =
    view === "waking" ? (
      <KryptonComputerWaking />
    ) : view === "sleeping" ? (
      <KryptonComputerSleeping
        onWake={starting ? undefined : () => void openComputer({ takeControl: false })}
      />
    ) : null;
  return content ? (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 16 }}>
      {content}
    </View>
  ) : null;
}
