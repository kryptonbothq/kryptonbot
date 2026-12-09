import { t } from "@lingui/core/macro";
import type { ImperativeRouter, NativeStackNavigationOptions } from "expo-router";
import { iosAtLeast } from "../../../lib/native/native-controls";
import { NativeSymbol } from "../../native/native-symbol";
import type { ReactElement } from "react";
import { Pressable, View } from "react-native";
import { trailingHeaderOptions } from "../../native/sheet-header";

export function openInvite(router: ImperativeRouter) {
  router.push("/invite");
}

/** Chat actions keep their shape from the route's first frame through the live header. */
export function threadHeaderRight({
  inGroup,
  readOnly,
  color,
  rowStyle,
  onGroupSettings,
  onInvite,
  contextRing,
  onShowPins,
  restore,
}: {
  inGroup: boolean;
  readOnly: boolean;
  color: string;
  rowStyle?: object;
  onGroupSettings: () => void;
  onInvite?: () => void;
  /** Krypton fork hook: the context ring, at the outermost end edge (mirrors in RTL). */
  contextRing?: ReactElement | null;
  onShowPins?: () => void;
  restore?: { onPress: () => void; pending?: boolean };
}): NativeStackNavigationOptions {
  const onChatAction = readOnly ? undefined : inGroup ? onGroupSettings : onInvite;
  const chatAction = onChatAction
    ? ({
        title: inGroup ? t`Group settings` : t`Invite a friend`,
        ios: inGroup ? "gearshape" : "gift",
        android: inGroup ? "settings-outline" : "gift-outline",
        onPress: onChatAction,
      } as const)
    : null;
  const pinsAction = onShowPins
    ? ({
        title: t`Pinned messages`,
        ios: "pin",
        android: "pin-outline",
        onPress: onShowPins,
      } as const)
    : null;
  const actions = [chatAction, pinsAction].filter((action) => action !== null);
  // An archived chat has no composer, so no ring.
  const ring = readOnly ? null : (contextRing ?? null);
  const restoreOptions = restore
    ? trailingHeaderOptions(t`Restore`, restore.onPress, restore.pending)
    : undefined;
  if (!actions.length && !ring) {
    return restoreOptions ?? { headerRight: undefined, unstable_headerRightItems: undefined };
  }
  return {
    unstable_headerRightItems: iosAtLeast(26)
      ? () => [
          ...(restoreOptions?.unstable_headerRightItems?.() ?? []),
          ...actions.map(
            ({ title, ios, onPress }) =>
              ({
                type: "button",
                label: title,
                accessibilityLabel: title,
                icon: { type: "sfSymbol", name: ios },
                onPress,
              }) as const,
          ),
          ...(ring
            ? [{ type: "custom" as const, element: ring, hidesSharedBackground: true }]
            : []),
        ]
      : undefined,
    headerRight: () => (
      <View style={[{ flexDirection: "row", alignItems: "center", gap: 16 }, rowStyle]}>
        {actions.toReversed().map(({ title, ios, android, onPress }) => (
          <Pressable
            key={ios}
            accessibilityRole="button"
            accessibilityLabel={title}
            hitSlop={8}
            onPress={onPress}
          >
            <NativeSymbol ios={ios} android={android} size={21} color={color} />
          </Pressable>
        ))}
        {ring}
        {restoreOptions?.headerRight?.()}
      </View>
    ),
  };
}
