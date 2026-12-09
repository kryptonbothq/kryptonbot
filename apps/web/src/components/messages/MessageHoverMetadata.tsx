// Modified for the Krypton fork, November 2026: message actions under the bubble on its edge.
import type { ReactNode } from "react";

export function MessageHoverMetadata({
  side,
  pinned = false,
  children,
}: {
  side: "start" | "end";
  pinned?: boolean;
  children: ReactNode;
}) {
  // Hover-capable pointers reveal the row on demand; touch always shows it.
  const reveal = pinned
    ? "pointer-events-auto opacity-100"
    : "pointer-events-auto opacity-100 [@media(hover:hover)_and_(pointer:fine)]:pointer-events-none [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:focus-within:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:focus-within:opacity-100";

  return (
    <div
      data-testid="message-hover-rail"
      // Krypton fork (owner 2026-11-01, 2026-11-05): under the bubble in its own row so the gap
      // between messages holds it, on the far edge of the chat: bot replies on the end side, your
      // own messages on the start side.
      className={`mt-1 flex min-h-8 w-full items-center transition-opacity ${reveal} ${
        side === "end" ? "justify-end" : "justify-start"
      }`}
    >
      {children}
    </div>
  );
}
