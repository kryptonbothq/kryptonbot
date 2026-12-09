// Krypton fork, October 2026: the real TradingView chart in the mobile chat
// (show_chart, source tradingview). TradingView's Advanced Chart embed loads in a WebView from a
// URL built from the validated card fields; links leave the card for the system browser.
import type { KryptonTradingViewChartBlock } from "@krypton/contracts";
import { KRYPTON_TV_ATTRIBUTION, KRYPTON_TV_HOME_URL, kryptonTvEmbedUrl } from "@krypton/contracts";
import { fontWeight, tokensForAppearance, typeScale } from "@krypton/ui-tokens";
import { useMemo, useState } from "react";
import { ActivityIndicator, Linking, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { useI18n } from "../lib/i18n/i18n";
import { TV_CHART_HEIGHT, tradingViewNavigation } from "../lib/krypton-tradingview-chart";
import { useResolvedAppearance } from "../lib/native/native";
import { NativeActionButton } from "./native/native-action-button";

export function KryptonTradingViewChart({ block }: { block: KryptonTradingViewChartBlock }) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const appearance = useResolvedAppearance();
  const tokens = tokensForAppearance(appearance);
  const uri = useMemo(
    () => kryptonTvEmbedUrl(block, { theme: appearance, locale }),
    [block, appearance, locale],
  );

  return (
    <View
      accessibilityLabel={block.title}
      style={{
        width: "100%",
        borderRadius: 16,
        borderWidth: 1,
        borderColor: tokens.border,
        backgroundColor: tokens.muted,
        padding: 12,
        gap: 8,
      }}
    >
      <View style={{ flexShrink: 1 }}>
        <Text
          numberOfLines={2}
          style={{
            color: tokens.foreground,
            ...typeScale.secondary,
            fontWeight: fontWeight.medium,
          }}
        >
          {block.title}
        </Text>
        <Text style={{ color: tokens.mutedForeground, ...typeScale.footnote }}>
          TradingView · {block.symbol}
        </Text>
      </View>
      <View style={{ height: TV_CHART_HEIGHT, borderRadius: 12, overflow: "hidden" }}>
        <WebView
          key={attempt}
          source={{ uri }}
          originWhitelist={["*"]}
          accessibilityLabel={block.title}
          style={{ flex: 1, backgroundColor: "transparent" }}
          javaScriptEnabled
          domStorageEnabled
          allowsLinkPreview={false}
          dataDetectorTypes="none"
          javaScriptCanOpenWindowsAutomatically={false}
          setSupportMultipleWindows={false}
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          nestedScrollEnabled
          onLoadEnd={() => setState((value) => (value === "failed" ? value : "ready"))}
          onError={() => setState("failed")}
          onHttpError={() => setState("failed")}
          onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
            const action = tradingViewNavigation(url, isTopFrame !== false);
            if (action === "external") void Linking.openURL(url);
            return action === "allow";
          }}
        />
        {state !== "ready" ? (
          <View
            accessibilityRole={state === "failed" ? undefined : "progressbar"}
            accessibilityLabel={state === "failed" ? undefined : t("Loading chart…")}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              backgroundColor: tokens.muted,
            }}
          >
            {state === "failed" ? (
              <>
                <Text style={{ color: tokens.mutedForeground, ...typeScale.footnote }}>
                  {t("Could not load the chart.")}
                </Text>
                <NativeActionButton
                  label={t("Try again")}
                  prominence="secondary"
                  size="compact"
                  onPress={() => {
                    setState("loading");
                    setAttempt((value) => value + 1);
                  }}
                />
              </>
            ) : (
              <ActivityIndicator color={tokens.mutedForeground} />
            )}
          </View>
        ) : null}
      </View>
      <Text
        accessibilityRole="link"
        onPress={() => void Linking.openURL(KRYPTON_TV_HOME_URL)}
        style={{ color: tokens.mutedForeground, fontSize: 11, lineHeight: 14 }}
      >
        {KRYPTON_TV_ATTRIBUTION}
      </Text>
      <Text
        testID="not-financial-advice"
        style={{ color: tokens.mutedForeground, fontSize: 11, lineHeight: 14 }}
      >
        {t(
          "Not financial advice. Trading is at your own risk and you can lose all funds you trade.",
        )}
      </Text>
    </View>
  );
}
