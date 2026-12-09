// Krypton fork, October 2026 (store review, App Store 1.2 / Google Play AI-generated content):
// "Report" on a bot reply opens this sheet. Pick a reason, add an optional note, Send. Only the
// message id, reason and note go to the server (threads/report); the reply's text never does.
import type { KryptonMessageReportReason } from "@krypton/contracts";
import { KRYPTON_MESSAGE_REPORT_NOTE_MAX } from "@krypton/contracts";
import { typeScale } from "@krypton/ui-tokens";
import { useState } from "react";
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { rpc } from "../../lib/api/api";
import { useI18n } from "../../lib/i18n/i18n";
import { useMobileTokens } from "../../lib/native/native";
import { errorText } from "../../lib/api/user-error";
import { NativeActionButton } from "../native/native-action-button";

export type ReportMessageTarget = { messageId: string; botId?: string; groupId?: string };

export function ReportMessageSheet({
  target,
  onClose,
}: {
  target: ReportMessageTarget;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const insets = useSafeAreaInsets();
  const [reason, setReason] = useState<KryptonMessageReportReason | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasons: { id: KryptonMessageReportReason; label: string }[] = [
    { id: "harmful", label: t("Harmful or offensive") },
    { id: "inaccurate", label: t("Inaccurate") },
    { id: "other", label: t("Other") },
  ];

  async function send() {
    if (!reason || sending) return;
    setSending(true);
    setError(null);
    try {
      await rpc("threads/report", {
        ...(target.groupId ? { groupId: target.groupId } : { botId: target.botId! }),
        messageId: target.messageId,
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      onClose();
      Alert.alert(t("Thanks for reporting"), t("We'll review this reply."));
    } catch (err) {
      setError(errorText(err, t("Could not send your report. Try again.")));
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View
        accessibilityViewIsModal
        style={[
          styles.sheet,
          { backgroundColor: tokens.background },
          {
            paddingTop: Platform.OS === "ios" ? 12 : insets.top + 12,
            paddingBottom: insets.bottom,
          },
        ]}
      >
        <View style={styles.header}>
          <NativeActionButton
            fill={false}
            label={t("Cancel")}
            onPress={onClose}
            prominence="secondary"
          />
          <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
            {t("Report reply")}
          </Text>
          <NativeActionButton
            fill={false}
            label={t("Send")}
            onPress={() => void send()}
            disabled={!reason}
            busy={sending}
            prominence="primary"
          />
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={[styles.label, { color: tokens.mutedForeground }]}>
            {t("What's wrong with this reply?")}
          </Text>
          <View
            accessibilityRole="radiogroup"
            style={[styles.group, { backgroundColor: tokens.card, borderColor: tokens.border }]}
          >
            {reasons.map((item, index) => {
              const selected = reason === item.id;
              return (
                <Pressable
                  key={item.id}
                  testID={`report-reason-${item.id}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => setReason(item.id)}
                  style={({ pressed }) => [
                    styles.row,
                    index > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderColor: tokens.border,
                    },
                    pressed && { opacity: 0.6 },
                  ]}
                >
                  <Text style={[styles.rowText, { color: tokens.foreground }]}>{item.label}</Text>
                  <Text style={[styles.check, { color: tokens.primary }]}>
                    {selected ? "✓" : ""}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={[styles.label, { color: tokens.mutedForeground }]}>
            {t("Add a note (optional)")}
          </Text>
          <TextInput
            testID="report-note"
            value={note}
            onChangeText={setNote}
            maxLength={KRYPTON_MESSAGE_REPORT_NOTE_MAX}
            multiline
            accessibilityLabel={t("Add a note (optional)")}
            placeholder={t("Tell us more")}
            placeholderTextColor={tokens.mutedForeground}
            style={[
              styles.note,
              {
                color: tokens.foreground,
                backgroundColor: tokens.card,
                borderColor: tokens.border,
              },
            ]}
          />
          <Text style={[styles.footer, { color: tokens.mutedForeground }]}>
            {t("Reports help us improve the bots. The reply's text is not sent with your report.")}
          </Text>
          {error ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.footer, { color: tokens.destructive }]}
            >
              {error}
            </Text>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 12,
  },
  title: { ...typeScale.cardTitle, flexShrink: 1, textAlign: "center" },
  content: { paddingHorizontal: 20, paddingBottom: 40, gap: 8 },
  label: { ...typeScale.caption, marginTop: 16 },
  group: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  row: {
    minHeight: 48,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  rowText: typeScale.body,
  check: { ...typeScale.body, fontWeight: "600" },
  note: {
    ...typeScale.body,
    minHeight: 96,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    textAlignVertical: "top",
  },
  footer: { ...typeScale.footnote, marginTop: 8 },
});
