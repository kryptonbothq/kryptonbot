// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { MessagingInboundMessage } from "@krypton/adapter-kit";

export function prefersTeamChatSurface(
  event: Pick<MessagingInboundMessage, "provider" | "workspaceId" | "isDirect">,
  teamChatBotId: string | undefined | null,
): boolean {
  return (
    !event.isDirect &&
    Boolean(teamChatBotId) &&
    (event.provider === "slack" ||
      event.provider === "teamchat-emulator" ||
      Boolean(event.workspaceId))
  );
}
