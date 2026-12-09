// Krypton fork, November 2026: Settings, account-wide bot alerts, like the web Settings,
// Notifications. A notice goes out only when this and the bot's own switch both allow it.
import { useRef, useState } from "react";
import { Text } from "react-native";
import { rpc } from "../lib/api/api";
import { useI18n } from "../lib/i18n/i18n";
import type { MobileMe } from "../lib/api/mobile-types";
import { SettingsGroup, SettingsSwitch } from "./settings/settings-group";

type AlertSwitch = "notifyBotReplies" | "notifyBotNeeds";

export function KryptonBotAlerts({
  me,
  onMe,
}: {
  me: MobileMe | null;
  onMe: (update: (current: MobileMe | null) => MobileMe | null) => void;
}) {
  const { t } = useI18n();
  const [error, setError] = useState(false);
  // Only the latest tap per switch may land, so a slower earlier save can't undo it.
  const requests = useRef({ notifyBotReplies: 0, notifyBotNeeds: 0 });
  if (!me) return null;
  const change = (name: AlertSwitch, value: boolean) => {
    const previous = me[name];
    const request = ++requests.current[name];
    setError(false);
    onMe((current) => (current ? { ...current, [name]: value } : current));
    rpc("preferences/update", { [name]: value }).then(
      (next) => {
        if (request !== requests.current[name]) return;
        onMe((current) => (current ? { ...current, [name]: next[name] } : current));
      },
      () => {
        if (request !== requests.current[name]) return;
        onMe((current) => (current ? { ...current, [name]: previous } : current));
        setError(true);
      },
    );
  };
  return (
    <SettingsGroup accessibilityLabel={t("Bot alerts")} label={t("Bot alerts")}>
      <SettingsSwitch
        label={t("Every bot reply")}
        detail={t("A notice each time any bot finishes a reply.")}
        value={me.notifyBotReplies !== false}
        onChange={(value) => change("notifyBotReplies", value)}
      />
      <SettingsSwitch
        label={t("When a bot needs me")}
        detail={t("Questions, approvals, logins and codes, or a takeover.")}
        value={me.notifyBotNeeds !== false}
        onChange={(value) => change("notifyBotNeeds", value)}
      />
      {error ? (
        <Text accessibilityRole="alert" style={{ color: "#D93025", paddingHorizontal: 16 }}>
          {t("Could not save. Try again.")}
        </Text>
      ) : null}
    </SettingsGroup>
  );
}
