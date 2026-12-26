// Modified for the Krypton fork, October 2026: every row numbered by priority, Move up and Move
// down on each. November 2026: every row has an on/off switch; an off row is dimmed and skipped.
import type { MenuAction } from "@expo/ui/community/menu";
import type { ModelCatalogEntry, ModelCredential } from "@krypton/contracts";
import { canonicalPiProviderId, modelConnectionNames } from "@krypton/contracts";
import { daysUntilSignInExpiry } from "@krypton/core";
import { localizeModelEntry } from "@krypton/i18n/model-provider";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRef } from "react";
import type { ViewInstance } from "react-native";
import { Alert, Platform, StyleSheet, Text, View } from "react-native";
import { useConfirmModelDisconnect } from "../../lib/models/model-disconnect";
import { renameLabel } from "../../lib/models/rename-label";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeSwitch } from "../native/native-switch";
import { ProviderLogoTile } from "../provider-logo-tile";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { RowMenu } from "./model-role-settings";

/** `order` with the row at `from` moved one place up (-1) or down (1). */
export function moveRow(order: readonly string[], from: number, step: -1 | 1) {
  const to = from + step;
  if (from < 0 || to < 0 || to >= order.length) return [...order];
  const next = [...order];
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row!);
  return next;
}

/** Whether a connection is switched on; the API leaves the flag out for one that is. */
export function connectionOn(credential: Pick<ModelCredential, "enabled">) {
  return credential.enabled !== false;
}

/** Krypton fork: a row's place in the order, 1 first: the order bots try connections in. */
function PriorityNumber({ value }: { value: number }) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  return (
    <View
      accessible
      accessibilityLabel={t`Priority ${ph({ value: String(value) })}`}
      style={styles.priority}
    >
      <Text style={styles.priorityText}>{value}</Text>
    </View>
  );
}

/** Every connection the account has, with the actions that act on one of them. */
export function ModelProviders({
  focusId,
  onFocusRow,
  catalog,
  credentials,
  onSetEnabled,
  onManage,
  onAdd,
  onRename,
  onDisconnect,
  onReorder,
}: {
  /** The connection the chat's model runs on, shown in the accent color. */
  focusId?: string | undefined;
  /** Called with the focused row once it is laid out, so the screen can measure it against its scroller. */
  onFocusRow?: ((row: ViewInstance) => void) | undefined;
  catalog: ModelCatalogEntry[];
  credentials: ModelCredential[];
  /** Switches a connection on or off; without it rows have no switch. */
  onSetEnabled?: (credential: ModelCredential, enabled: boolean) => void;
  onManage: (credential: ModelCredential) => void;
  onAdd: () => void;
  onRename: (credential: ModelCredential, label: string) => void;
  onDisconnect: (credential: ModelCredential) => void;
  /** Saves the member's connection order, first to last. */
  onReorder: (credentialIds: string[]) => void;
}) {
  const { t } = useLingui();
  const focusRowRef = useRef<ViewInstance>(null);
  // The row is laid out again whenever the list changes: scroll to it once per focus param only.
  const scrolledFor = useRef<string | null>(null);
  const confirmModelDisconnect = useConfirmModelDisconnect();
  const catalogEntry = (credential: ModelCredential) =>
    catalog.find(
      (entry) =>
        canonicalPiProviderId(entry.provider) === canonicalPiProviderId(credential.provider),
    );
  // Krypton fork: provider and connection name as upstream words them, for the rows and menus.
  const connectionNames = (credential: ModelCredential) =>
    modelConnectionNames(
      localizeModelEntry(catalogEntry(credential) ?? { provider: credential.provider }),
      credential,
      credentials,
    );
  // The member's priority order: runs start on a provider's first connection of any kind, its
  // primary, and fail over only within the same kind (sign-in to sign-in, API key to API key).
  const sameGroup = (a: ModelCredential, b: ModelCredential) => a.provider === b.provider;
  const shared = (credential: ModelCredential) =>
    credentials.filter((entry) => sameGroup(entry, credential)).length > 1;
  // Runs start on the provider's first connection that is on.
  const isPrimary = (credential: ModelCredential) =>
    shared(credential) &&
    credentials.find((entry) => sameGroup(entry, credential) && connectionOn(entry))?.id ===
      credential.id;
  const order = credentials.map((entry) => entry.id);
  const byId = new Map(credentials.map((credential) => [credential.id, credential]));
  function saveOrder(next: string[]) {
    if (next.length === 0 || next.join() === order.join()) return;
    onReorder(next);
  }
  function makePrimary(credential: ModelCredential) {
    const ids = credentials.map((entry) => entry.id).filter((id) => id !== credential.id);
    const first = credentials.findIndex((entry) => sameGroup(entry, credential));
    ids.splice(Math.max(first, 0), 0, credential.id);
    onReorder(ids);
  }
  const moves = (position: number): MenuAction[] =>
    order.length > 1
      ? [
          ...(position > 0 ? [{ id: "up", title: t`Move up` }] : []),
          ...(position < order.length - 1 ? [{ id: "down", title: t`Move down` }] : []),
        ]
      : [];

  const expiryDetail = (expiresAt: string) => {
    const days = daysUntilSignInExpiry(expiresAt);
    if (days <= 0) return t`Ends today`;
    if (days === 1) return t`Ends tomorrow`;
    return t`Ends in ${ph({ days })} days`;
  };

  function act(credential: ModelCredential, name: string, id: string, position: number) {
    if (id === "up" || id === "down") saveOrder(moveRow(order, position, id === "up" ? -1 : 1));
    else if (id === "manage") onManage(credential);
    else if (id === "primary") makePrimary(credential);
    else if (id === "rename")
      // Alert.prompt, which renames, exists only on iOS.
      Alert.prompt(
        t`Rename`,
        undefined,
        [
          { text: t`Cancel`, style: "cancel" },
          {
            text: t`Save`,
            onPress: (value?: string) => {
              const label = renameLabel(value);
              if (label && label !== credential.label) onRename(credential, label);
            },
          },
        ],
        "plain-text",
        credential.label,
      );
    else if (id === "disconnect")
      void confirmModelDisconnect(name, credential, () => onDisconnect(credential));
  }

  return (
    <SettingsGroup
      accessibilityLabel={t`Providers`}
      label={t`Providers`}
      footer={[
        t`Bots use the first connection in this list that can run their model, unless you set one for a bot. When a connection hits its limit or fails, the bot moves to the next connection below it that can run its model. Use Move up and Move down to change the order.`,
        t`Switch a connection off to skip it without removing it.`,
      ].join(" ")}
    >
      {order.map((id, position) => {
        const credential = byId.get(id);
        if (!credential) return null;
        const { providerName: provider, connectionName: name } = connectionNames(credential);
        const on = connectionOn(credential);
        const detail = [
          on ? undefined : `${t`Off`} · ${t`Bots skip it until you turn it on`}`,
          credential.authKind === "oauth" && !credential.reconnectRequired
            ? credential.planTier
            : undefined,
          credential.reconnectRequired
            ? t`Sign in again`
            : credential.signInExpiresAt
              ? expiryDetail(credential.signInExpiresAt)
              : name.startsWith(provider)
                ? undefined
                : provider,
          isPrimary(credential) ? t`Primary` : undefined,
        ]
          .filter(Boolean)
          .join(" · ");
        const actions: MenuAction[] = [
          ...(Platform.OS === "ios"
            ? [{ id: "rename", title: t`Rename`, image: "pencil" as const }]
            : []),
          ...(shared(credential) && !isPrimary(credential)
            ? [{ id: "primary", title: t`Make primary` }]
            : []),
          ...moves(position),
          ...(credential.authKind !== "oauth"
            ? [{ id: "manage", title: t`Replace API key`, image: "key" as const }]
            : credential.reconnectRequired || credential.signInExpiresAt
              ? [{ id: "manage", title: t`Sign in again`, image: "arrow.clockwise" as const }]
              : []),
          {
            id: "disconnect",
            title: t`Disconnect`,
            image: "minus.circle",
            attributes: { destructive: true },
          },
        ];
        const row = (
          <RowMenu
            key={credential.id}
            title={name}
            actions={actions}
            onAction={(action) => act(credential, name, action, position)}
          >
            <SettingsRow
              accessibilityRole="button"
              title={name}
              detail={detail || undefined}
              dimTitle={!on}
              trailing={
                onSetEnabled ? (
                  <NativeSwitch
                    accessibilityLabel={t`Use ${name}`}
                    value={on}
                    onValueChange={(next) => onSetEnabled(credential, next)}
                  />
                ) : undefined
              }
              leading={
                <View style={rowStyles.leading}>
                  <PriorityNumber value={position + 1} />
                  <ProviderLogoTile provider={credential.provider} name={name} />
                </View>
              }
              chevron="right"
              tinted={credential.id === focusId}
              onPress={() => onManage(credential)}
              accessibilityActions={actions.map((action) => ({
                name: action.id ?? action.title,
                label: action.title,
              }))}
              onAccessibilityAction={({ nativeEvent }) =>
                act(credential, name, nativeEvent.actionName, position)
              }
            />
          </RowMenu>
        );
        return credential.id === focusId && onFocusRow ? (
          <View
            key={credential.id}
            ref={focusRowRef}
            onLayout={() => {
              if (!focusRowRef.current || scrolledFor.current === focusId) return;
              scrolledFor.current = focusId;
              onFocusRow(focusRowRef.current);
            }}
          >
            {row}
          </View>
        ) : (
          row
        );
      })}
      <SettingsRow key="add" title={t`Add provider`} tinted onPress={onAdd} />
    </SettingsGroup>
  );
}

const rowStyles = StyleSheet.create({
  leading: { flexDirection: "row", alignItems: "center", gap: 8 },
});

function createStyles() {
  return StyleSheet.create({
    priority: {
      minWidth: 20,
      height: 20,
      paddingHorizontal: 4,
      borderRadius: 6,
      backgroundColor: native.fillPressed,
      alignItems: "center",
      justifyContent: "center",
    },
    priorityText: {
      color: native.secondaryLabel,
      fontSize: 12,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
    },
  });
}
