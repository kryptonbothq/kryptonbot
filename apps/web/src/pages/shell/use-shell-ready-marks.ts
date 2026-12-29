import { useLayoutEffect } from "react";
import { markAfterPaint, markOnce } from "../../lib/platform/performance";
import { markShellReady } from "./space-switch";

/** Marks the shell's first bots, thread and ready paint, and ends a space switch once it is ready. */
export function useShellReadyMarks({
  botsLoaded,
  active,
  snapshotBotId,
  ready,
}: {
  botsLoaded: boolean;
  active: { id: string } | undefined;
  /** The bot whose thread was read last. */
  snapshotBotId: string | undefined;
  ready: boolean;
}) {
  const threadReady = Boolean(active && snapshotBotId === active.id);
  useLayoutEffect(() => {
    if (!botsLoaded) return;
    markOnce("krypton:renderer:bots-committed");
    return markAfterPaint("krypton:renderer:bots-painted");
  }, [botsLoaded]);
  useLayoutEffect(() => {
    if (!threadReady) return;
    markOnce("krypton:renderer:thread-committed");
    return markAfterPaint("krypton:renderer:thread-painted");
  }, [threadReady]);
  useLayoutEffect(() => {
    if (!ready) return;
    markShellReady();
    markOnce("krypton:renderer:shell-ready");
    return markAfterPaint("krypton:renderer:shell-painted");
  }, [ready]);
}
