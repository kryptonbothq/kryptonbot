// Krypton fork, October 2026: the self-host app's only nudge toward Krypton Cloud, like the web
// account menu's "Get the cloud version".
import { Linking } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { KRYPTON_CLOUD_ORIGIN } from "../lib/krypton-flavor";
import { SettingsGroup, SettingsRow } from "./settings/settings-group";

export function KryptonCloudLink() {
  const { t } = useI18n();
  return (
    <SettingsGroup>
      <SettingsRow
        accessibilityRole="link"
        chevron="right"
        onPress={() => void Linking.openURL(KRYPTON_CLOUD_ORIGIN).catch(() => undefined)}
        title={t("Get the cloud version")}
      />
    </SettingsGroup>
  );
}
