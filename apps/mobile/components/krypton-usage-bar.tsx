// Krypton fork, October 2026: usage bars (the chat's context and a sign-in's limits). Percent only.
import { StyleSheet, Text, View } from "react-native";
import { useMobileTokens } from "../lib/native/native";

export type KryptonUsageTone = "normal" | "warning" | "critical";

/** Amber from 80%, red at 100%. */
export function kryptonUsageTone(ratio: number | null): KryptonUsageTone {
  if (ratio === null) return "normal";
  if (ratio >= 1) return "critical";
  return ratio >= 0.8 ? "warning" : "normal";
}

type BarProps = {
  label: string;
  value: string;
  detail?: string | null;
  ratio: number | null;
  tone: KryptonUsageTone;
  compact?: boolean;
};

/** One usage row: label, "42% used", reset date and a bar (amber from 80%, red at 100%). */
export function KryptonUsageBar({ label, value, detail, ratio, tone, compact }: BarProps) {
  const tokens = useMobileTokens();
  const color =
    tone === "critical"
      ? tokens.destructive
      : tone === "warning"
        ? tokens.warning
        : tokens.foreground;
  return (
    <View
      style={compact ? styles.compact : styles.meter}
      accessible
      accessibilityRole={ratio === null ? undefined : "progressbar"}
      accessibilityLabel={[label, value, detail].filter(Boolean).join(", ")}
      accessibilityValue={
        ratio === null ? undefined : { min: 0, max: 100, now: Math.round(ratio * 100) }
      }
    >
      <View style={styles.meterText}>
        <Text style={{ color: tokens.foreground, fontSize: compact ? 14 : 16 }}>{label}</Text>
        <Text style={{ color: tone === "normal" ? tokens.mutedForeground : color, fontSize: 15 }}>
          {value}
        </Text>
      </View>
      {ratio !== null ? (
        <View style={[styles.track, { backgroundColor: tokens.muted }]}>
          <View
            style={[styles.fill, { width: `${Math.max(2, ratio * 100)}%`, backgroundColor: color }]}
          />
        </View>
      ) : null}
      {detail ? (
        <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>{detail}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  meter: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  compact: { paddingHorizontal: 16, paddingVertical: 10, gap: 6 },
  meterText: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  track: { height: 4, borderRadius: 2, overflow: "hidden" },
  fill: { height: 4, borderRadius: 2 },
});
