// Krypton fork, November 2026: the account controls of an installed app's page. "Add account" opens
// a small form (a name and, for a connector that takes a key, the new account's own key); each
// account of an app with several can be renamed or removed, and the others keep working.
import type { McpServer } from "@krypton/contracts";
import { useState } from "react";
import { Alert, StyleSheet, Text, TextInput, View } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { native, useMobileTokens } from "../lib/native/native";
import { accountName, addAccountReady } from "../lib/plugin-accounts";
import { NativeActionButton } from "./native/native-action-button";

function useFieldStyle() {
  const tokens = useMobileTokens();
  return {
    backgroundColor: tokens.background,
    borderRadius: 11,
    padding: 12,
    color: tokens.foreground,
    fontSize: 16,
  } as const;
}

export function AddAccountForm({
  initialLabel,
  keyNames,
  busy,
  onSubmit,
  onCancel,
}: {
  initialLabel: string;
  /** Header names the connector takes a key in; empty when the account signs in instead. */
  keyNames: readonly string[];
  busy: boolean;
  onSubmit: (label: string, headers: Record<string, string> | undefined) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const field = useFieldStyle();
  const [label, setLabel] = useState(initialLabel);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const ready = addAccountReady(label, keyNames, keys);
  const submit = () => {
    if (ready && !busy) onSubmit(label.trim(), keyNames.length ? keys : undefined);
  };
  return (
    <View testID="add-account-form" style={[styles.form, { backgroundColor: native.fill }]}>
      <Text style={[styles.label, { color: tokens.foreground }]}>{t("Name this account")}</Text>
      <TextInput
        accessibilityLabel={t("Name this account")}
        value={label}
        maxLength={60}
        autoFocus
        onChangeText={setLabel}
        placeholder={t("For example: Shop EU")}
        placeholderTextColor={tokens.mutedForeground}
        returnKeyType={keyNames.length ? "next" : "done"}
        onSubmitEditing={keyNames.length ? undefined : submit}
        style={field}
      />
      {keyNames.map((name) => (
        <View key={name} style={styles.gap}>
          <Text style={[styles.label, { color: tokens.foreground }]}>{name}</Text>
          <TextInput
            accessibilityLabel={name}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            value={keys[name] ?? ""}
            onChangeText={(value) => setKeys({ ...keys, [name]: value })}
            style={field}
          />
        </View>
      ))}
      <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>
        {keyNames.length
          ? t("This account uses its own key. Your other accounts keep working.")
          : t("Next you sign in with the account to add. Your other accounts keep working.")}
      </Text>
      <View style={styles.actions}>
        <NativeActionButton
          label={t("Cancel")}
          prominence="quiet"
          fill={false}
          disabled={busy}
          onPress={onCancel}
        />
        <NativeActionButton
          label={busy ? t("Adding…") : keyNames.length ? t("Add account") : t("Continue")}
          fill={false}
          disabled={!ready || busy}
          onPress={submit}
        />
      </View>
    </View>
  );
}

/** Renaming and removing one account of an app that has several. */
export function AccountControls({
  server,
  appName,
  busy,
  onRename,
  onRemove,
}: {
  server: McpServer;
  appName: string;
  busy: boolean;
  /** Resolves false when the rename failed, so the typed name stays. */
  onRename: (label: string) => Promise<boolean>;
  onRemove: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const field = useFieldStyle();
  const name = accountName(server, appName);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(name);
  const save = () => {
    const next = draft.trim();
    if (next) void onRename(next).then((ok) => ok && setRenaming(false));
  };
  if (renaming)
    return (
      <View style={[styles.gap, styles.indent]}>
        <TextInput
          accessibilityLabel={t("Name this account")}
          value={draft}
          maxLength={60}
          autoFocus
          onChangeText={setDraft}
          onSubmitEditing={save}
          returnKeyType="done"
          style={field}
        />
        <View style={styles.actions}>
          <NativeActionButton
            label={t("Cancel")}
            prominence="quiet"
            fill={false}
            onPress={() => setRenaming(false)}
          />
          <NativeActionButton
            label={t("Save")}
            fill={false}
            disabled={busy || !draft.trim()}
            onPress={save}
          />
        </View>
      </View>
    );
  return (
    <View style={[styles.actions, styles.indent]}>
      <NativeActionButton
        label={t("Rename")}
        prominence="quiet"
        fill={false}
        disabled={busy}
        onPress={() => {
          setDraft(name);
          setRenaming(true);
        }}
      />
      <NativeActionButton
        label={t("Remove account")}
        prominence="destructive"
        variant="text"
        fill={false}
        disabled={busy}
        onPress={() =>
          Alert.alert(t("Remove {name}? Your other accounts stay.", { name }), undefined, [
            { text: t("Cancel"), style: "cancel" },
            { text: t("Remove account"), style: "destructive", onPress: () => void onRemove() },
          ])
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { borderRadius: 14, padding: 14, gap: 10 },
  label: { fontSize: 14, fontWeight: "500" },
  gap: { gap: 6 },
  indent: { paddingLeft: 27 },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
});
