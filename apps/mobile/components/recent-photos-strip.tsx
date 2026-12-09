// Krypton fork, October 2026: recent photos strip in the chat composer (attach a screenshot in one tap).
import type { ComponentProps } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { dateLocaleForUi, useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import type { RecentPhoto } from "../lib/recent-photos";
import { useRecentPhotos } from "../lib/recent-photos";
import { NativeSymbol } from "./native/native-symbol";

const TILE = 56;

type RecentPhotosStripProps = {
  active: boolean;
  selectedIds: ReadonlySet<string>;
  onToggle: (photo: RecentPhoto) => void;
  onOpenLibrary: () => void;
};

export function RecentPhotosStrip({
  active,
  selectedIds,
  onToggle,
  onOpenLibrary,
}: RecentPhotosStripProps) {
  const tokens = useMobileTokens();
  const { locale, t } = useI18n();
  const recent = useRecentPhotos(active);
  if (!active || recent.mode === "hidden") return null;

  if (recent.mode === "prompt") {
    return (
      <View
        testID="recent-photos-prompt"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          marginTop: 8,
          paddingStart: 12,
          paddingEnd: 6,
          paddingVertical: 6,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: tokens.border,
          backgroundColor: tokens.card,
        }}
      >
        <NativeSymbol
          ios="photo.on.rectangle"
          android="images-outline"
          size={18}
          color={tokens.mutedForeground}
        />
        <Text style={{ flex: 1, color: tokens.foreground, fontSize: 13 }}>
          {t("See your latest photos and screenshots here and attach one with a tap.")}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={recent.dismissPrompt}
          style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}
        >
          <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>{t("Not now")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => void recent.allow()}
          style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}
        >
          <Text style={{ color: tokens.primary, fontSize: 13, fontWeight: "600" }}>
            {t("Allow")}
          </Text>
        </Pressable>
      </View>
    );
  }

  const takenAt = (photo: RecentPhoto) =>
    photo.creationTime > 0
      ? t("Recent photo, taken {time}", {
          time: new Date(photo.creationTime).toLocaleString(dateLocaleForUi(locale), {
            dateStyle: "medium",
            timeStyle: "short",
          }),
        })
      : t("Recent photo");

  return (
    <ScrollView
      testID="recent-photos"
      horizontal
      accessibilityLabel={t("Recent photos")}
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, marginTop: 8 }}
      contentContainerStyle={{ gap: 8 }}
    >
      {recent.photos.map((photo) => {
        const selected = selectedIds.has(photo.id);
        return (
          <Pressable
            key={photo.id}
            accessibilityRole="button"
            accessibilityLabel={takenAt(photo)}
            accessibilityState={{ selected }}
            onPress={() => onToggle(photo)}
            style={{
              width: TILE,
              height: TILE,
              borderRadius: 12,
              overflow: "hidden",
              borderWidth: 2,
              borderColor: selected ? tokens.primary : "transparent",
              backgroundColor: tokens.muted,
            }}
          >
            {/* Decoded at tile size: no full-resolution load until the photo is attached. */}
            <Image
              source={{ uri: photo.uri, width: TILE * 3, height: TILE * 3 }}
              resizeMode="cover"
              resizeMethod="resize"
              style={{ width: "100%", height: "100%" }}
            />
            {selected ? (
              <View
                style={{
                  position: "absolute",
                  top: 3,
                  end: 3,
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: tokens.primary,
                }}
              >
                <NativeSymbol
                  ios="checkmark"
                  android="checkmark"
                  size={11}
                  color={tokens.primaryForeground}
                />
              </View>
            ) : null}
          </Pressable>
        );
      })}
      {recent.access === "limited" ? (
        <StripAction
          label={t("Manage access")}
          ios="plus.circle"
          android="add-circle-outline"
          onPress={() => void recent.manageAccess()}
        />
      ) : null}
      <StripAction
        label={t("All photos")}
        ios="photo.on.rectangle"
        android="images-outline"
        onPress={onOpenLibrary}
      />
    </ScrollView>
  );
}

function StripAction({
  label,
  ios,
  android,
  onPress,
}: {
  label: string;
  ios: string;
  android: ComponentProps<typeof NativeSymbol>["android"];
  onPress: () => void;
}) {
  const tokens = useMobileTokens();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minWidth: TILE,
        height: TILE,
        borderRadius: 12,
        paddingHorizontal: 8,
        alignItems: "center",
        justifyContent: "center",
        gap: 2,
        borderWidth: 1,
        borderColor: tokens.border,
        backgroundColor: tokens.card,
      }}
    >
      <NativeSymbol ios={ios} android={android} size={18} color={tokens.mutedForeground} />
      <Text numberOfLines={1} style={{ color: tokens.mutedForeground, fontSize: 11 }}>
        {label}
      </Text>
    </Pressable>
  );
}
