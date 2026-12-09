// Krypton fork, October 2026: Settings, "Sleep when idle" for the account's computers, like the
// web Settings, Computer. Hidden when the server has no such setting or cannot answer.
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Text } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import {
  type KryptonComputerSleep,
  kryptonComputerSleepDetail,
  loadKryptonComputerSleep,
  saveKryptonComputerSleep,
} from "../lib/krypton-computer-sleep";
import { SettingsGroup, SettingsSwitch } from "./settings/settings-group";

export function KryptonComputerSleepSetting() {
  const { t } = useI18n();
  const [state, setState] = useState<KryptonComputerSleep | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadKryptonComputerSleep().then(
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
    saveKryptonComputerSleep(enabled)
      .then(setState, () => {
        setState(previous);
        setError(true);
      })
      .finally(() => setSaving(false));
  };
  return (
    <SettingsGroup accessibilityLabel={t("Sleep when idle")}>
      <SettingsSwitch
        label={t("Sleep when idle")}
        detail={kryptonComputerSleepDetail(state, t)}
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
