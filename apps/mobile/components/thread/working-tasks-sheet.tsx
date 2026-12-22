// Added for the Krypton fork, October 2026: the list behind the Working indicator on mobile.
import type { RunActivityRow } from "@krypton/contracts";
import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { fetchSpaceActivity, threadWorkingRows } from "../../lib/inbox/activity";
import { useI18n } from "../../lib/i18n/i18n";
import type { MobileBot } from "../../lib/api/mobile-types";
import { native } from "../../lib/native/native";
import { ActivityRow } from "../inbox/inbox-activity";

/**
 * Running tasks of the open chat, following the live snapshot's run ids. Every row is a run of the
 * chat already open, so a row closes the sheet and jumps to the run's message when it has one.
 */
export function WorkingTasksSheet({
  visible,
  threadId,
  bots,
  liveRunIds,
  onJump,
  onClose,
}: {
  visible: boolean;
  threadId: string | undefined;
  bots: readonly MobileBot[];
  liveRunIds: readonly string[];
  onJump: (messageId: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [active, setActive] = useState<RunActivityRow[] | null>(null);
  const liveKey = liveRunIds.join(",");
  useEffect(() => {
    if (!visible) return;
    let live = true;
    fetchSpaceActivity().then(
      (next) => live && setActive(next.active),
      () => live && setActive([]),
    );
    return () => {
      live = false;
    };
  }, [visible, liveKey]);
  const rows = useMemo(
    () => threadWorkingRows(active ?? [], threadId).filter((run) => liveRunIds.includes(run.runId)),
    [active, threadId, liveRunIds],
  );
  const botsById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot])), [bots]);
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={{ flex: 1, backgroundColor: native.page }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            padding: 16,
          }}
        >
          <Text style={{ color: native.label, fontSize: 17, fontWeight: "600" }}>
            {t("Running tasks")}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t("Close")} onPress={onClose}>
            <Text style={{ color: native.label, fontSize: 17 }}>{t("Close")}</Text>
          </Pressable>
        </View>
        <ScrollView>
          {active !== null && rows.length === 0 ? (
            <Text style={{ color: native.secondaryLabel, padding: 16 }}>
              {t("No tasks running")}
            </Text>
          ) : null}
          {rows.map((run) => (
            <ActivityRow
              key={run.runId}
              run={run}
              unread={false}
              bot={botsById.get(run.botId)}
              detailed={false}
              onPress={() => {
                onClose();
                if (run.messageId) onJump(run.messageId);
              }}
            />
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}
