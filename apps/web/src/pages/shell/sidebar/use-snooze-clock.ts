// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { useChatWakeTimer } from "@krypton/chat-ui/hooks";
import { useEventListener } from "../../../lib/use-event-listener";

export function useSnoozeClock(chats: Iterable<{ snoozedUntil?: string | null }>) {
  const { now, tick } = useChatWakeTimer(chats);
  useEventListener(window, "focus", tick);
  return now;
}
