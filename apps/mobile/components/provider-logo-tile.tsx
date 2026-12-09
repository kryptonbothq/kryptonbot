// Krypton fork, October 2026: a Providers row's tile, the provider's own mark or the name's first letter.
import { canonicalPiProviderId } from "@krypton/contracts";
import { PROVIDER_LOGO_VIEWBOX, providerLogoPath } from "@krypton/core";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { native, useThemedStyles } from "../lib/native/native";

const TILE = 32;
const MARK = 18;

export function ProviderLogoTile({ provider, name }: { provider: string; name: string }) {
  const styles = useThemedStyles(createStyles);
  const path = providerLogoPath(canonicalPiProviderId(provider));
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.tile}
    >
      {path ? (
        <Svg
          width={MARK}
          height={MARK}
          viewBox={`0 0 ${PROVIDER_LOGO_VIEWBOX} ${PROVIDER_LOGO_VIEWBOX}`}
        >
          <Path d={path} fill={native.label} fillRule="evenodd" />
        </Svg>
      ) : (
        <Text style={styles.letter}>{(name.trim()[0] || "?").toUpperCase()}</Text>
      )}
    </View>
  );
}

function createStyles() {
  return StyleSheet.create({
    tile: {
      width: TILE,
      height: TILE,
      borderRadius: 8,
      backgroundColor: native.fillPressed,
      alignItems: "center",
      justifyContent: "center",
    },
    letter: { color: native.label, fontSize: 14, fontWeight: "600" },
  });
}
