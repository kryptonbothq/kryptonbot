// Krypton fork, October 2026: Settings > Account > Text size, saved on this device only.
import { StyleSheet, View } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { setTextSize, useTextSize } from "../lib/text-size";
import { NativeSegmentedControl } from "./native/native-segmented-control";
import { SettingsFooter, SettingsLabel } from "./settings/settings-group";

export function TextSizeSetting() {
  const { t } = useI18n();
  const size = useTextSize();
  return (
    <View accessibilityLabel={t("Text size")} style={styles.section}>
      <SettingsLabel>{t("Text size")}</SettingsLabel>
      <NativeSegmentedControl
        accessibilityLabel={t("Text size")}
        onChange={(value) => void setTextSize(value)}
        options={[
          { value: "small", label: t("Small") },
          { value: "default", label: t("Default") },
          { value: "large", label: t("Large") },
          { value: "larger", label: t("Larger") },
        ]}
        value={size}
      />
      <SettingsFooter>{t("Saved on this device only.")}</SettingsFooter>
    </View>
  );
}

const styles = StyleSheet.create({ section: { gap: 7 } });
