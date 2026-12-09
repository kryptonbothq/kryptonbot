// Krypton, 2026-11-12: Settings, "Protect the computer's browser and screen" for the account's
// computers, like the web Settings, Computer (owner ruling 2026-11-12, off by default). Hidden
// when the server has no such setting or cannot answer.
import type { KryptonComputerProtectionView } from "@krypton/contracts";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Text } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import {
  kryptonComputerProtectionDetail,
  loadKryptonComputerProtection,
  saveKryptonComputerProtection,
} from "../lib/krypton-computer-protection";
import { SettingsGroup, SettingsSwitch } from "./settings/settings-group";

export function KryptonComputerProtectionSetting() {
  const { t } = useI18n();
  const [state, setState] = useState<KryptonComputerProtectionView | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadKryptonComputerProtection().then(
        (next) => live && setState(next),
        () => live && setState(null),
      );
      return () => {
        live = false;
      };
    }, []),
  );
  if (!state) return null;
  const change = (enabled: boolean) => {
    const previous = state;
    setState({ ...state, enabled });
    setSaving(true);
    setError(false);
    saveKryptonComputerProtection(enabled)
      .then(setState, () => {
        setState(previous);
        setError(true);
      })
      .finally(() => setSaving(false));
  };
  return (
    <SettingsGroup accessibilityLabel={t("Protect the computer's browser and screen")}>
      <SettingsSwitch
        label={t("Protect the computer's browser and screen")}
        detail={kryptonComputerProtectionDetail(state, t)}
        value={state.enabled}
        disabled={!state.canManage || saving}
        onChange={change}
      />
      {error ? (
        <Text accessibilityRole="alert" style={{ color: "#D93025", paddingHorizontal: 16 }}>
          {t("Could not save. Try again.")}
        </Text>
      ) : null}
    </SettingsGroup>
  );
}
