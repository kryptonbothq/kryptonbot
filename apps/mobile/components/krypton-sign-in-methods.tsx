// Added for the Krypton fork, November 2026: Account, the Google and Apple sign-ins linked to this
// account. Tap a row to link it (auth browser) or unlink it (confirmed in a native alert). The last way
// to sign in cannot be unlinked; the server refuses it too.
import { useCallback, useEffect, useState } from "react";
import { Alert, Platform, Text } from "react-native";
import { passwordResetCapabilities } from "../lib/auth/api-auth";
import { useI18n } from "../lib/i18n/i18n";
import type { LinkedAccount, MobileSocialProvider } from "../lib/krypton-social";
import { listLinkedAccounts, mobileSocialProviders, unlinkAccount } from "../lib/krypton-social";
import { useMobileTokens } from "../lib/native/native";
import { continueWithSso } from "../lib/auth/sso";
import { errorText } from "../lib/api/user-error";
import { SettingsGroup, SettingsRow } from "./settings/settings-group";

export function KryptonSignInMethods() {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const [providers, setProviders] = useState<MobileSocialProvider[]>([]);
  const [accounts, setAccounts] = useState<LinkedAccount[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [capabilities, linked] = await Promise.all([
        passwordResetCapabilities(),
        listLinkedAccounts(),
      ]);
      // Android shows both; iOS follows guideline 4.8 like the sign-in screen.
      setProviders(mobileSocialProviders(capabilities, Platform.OS));
      setAccounts(linked);
    } catch {
      setAccounts(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!accounts) return null;
  const rows = (["apple", "google"] as const).filter(
    (provider) =>
      providers.includes(provider) || accounts.some((account) => account.providerId === provider),
  );
  if (!rows.length) return null;

  async function run(action: () => Promise<unknown>) {
    setPending(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (failure) {
      setError(errorText(failure, t("Could not continue")));
    } finally {
      setPending(false);
    }
  }

  const name = (provider: MobileSocialProvider) => (provider === "apple" ? "Apple" : "Google");

  return (
    <SettingsGroup label={t("Sign-in methods")}>
      {rows.map((provider) => {
        const account = accounts.find((item) => item.providerId === provider);
        const last = accounts.length <= 1;
        return (
          <SettingsRow
            key={provider}
            accessibilityRole="button"
            title={name(provider)}
            value={account ? t("Linked") : t("Not linked")}
            detail={account && last ? t("Add another way to sign in first") : undefined}
            disabled={pending || (Boolean(account) && last)}
            dimmed={pending || (Boolean(account) && last)}
            onPress={() => {
              if (!account) {
                void run(() => continueWithSso("link", provider));
                return;
              }
              Alert.alert(t("Unlink {name}?", { name: name(provider) }), undefined, [
                { text: t("Cancel"), style: "cancel" },
                {
                  text: t("Unlink"),
                  style: "destructive",
                  onPress: () => void run(() => unlinkAccount(account.id)),
                },
              ]);
            }}
          />
        );
      })}
      {error ? (
        <Text
          key="error"
          accessibilityRole="alert"
          style={{ color: tokens.destructive, padding: 12 }}
        >
          {error}
        </Text>
      ) : null}
    </SettingsGroup>
  );
}
