// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { BotAvatarSet } from "@krypton/contracts";
import { splitPeerLabel } from "@krypton/core";
import type { GroupAvatarMember } from "@krypton/ui-web";
import { BotAvatar, GroupAvatar, Popover, PopoverContent, PopoverTrigger } from "@krypton/ui-web";
import type { ReactNode } from "react";
import { useState } from "react";

export function CollaborationMarker({
  color,
  avatarSet,
  identity,
  label,
  peerName,
  onClick,
}: {
  color: string;
  avatarSet?: BotAvatarSet;
  identity: string;
  label: string;
  peerName: string;
  onClick: () => void;
}) {
  const parts = splitPeerLabel(label, peerName);
  return (
    <div className="flex min-w-0 max-w-full justify-center">
      <button
        type="button"
        data-testid="peer-receipt-chip"
        aria-label={label}
        onClick={onClick}
        className="inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-body-sm text-muted-foreground transition-colors hover:text-foreground/75 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
      >
        {parts.before ? <span className="whitespace-pre-wrap">{parts.before}</span> : null}
        <BotAvatar avatarSet={avatarSet} color={color} identity={identity} size={16} />
        {parts.name ? (
          <span dir="auto" className="truncate font-medium">
            {parts.name}
          </span>
        ) : null}
        {parts.after ? <span className="whitespace-pre-wrap">{parts.after}</span> : null}
      </button>
    </div>
  );
}

/**
 * The working bot with what it is doing right now, such as its current tool call.
 * With `tasks`, the whole indicator is a button that opens the running tasks.
 */
export function ActiveBotGlyph({
  bots,
  label,
  tasks,
}: {
  bots: GroupAvatarMember[];
  label: string;
  tasks?: { content: ReactNode; ariaLabel: string };
}) {
  const [open, setOpen] = useState(false);
  const inner = (
    <>
      {/* Krypton fork: one face per bot; its queued messages are listed in the tasks popover. */}
      <GroupAvatar members={[...new Map(bots.map((bot) => [bot.botId, bot])).values()]} size={28} />
      <span
        key={label}
        dir="auto"
        role={tasks ? "status" : undefined}
        className="block min-w-0 truncate text-body-lg text-muted-foreground animate-in fade-in-0 slide-in-from-bottom-1 duration-150 motion-reduce:animate-none"
      >
        <span className="text-shimmer">{label}</span>
      </span>
    </>
  );
  if (!tasks)
    return (
      <div role="status" className="flex min-h-10 min-w-0 items-center gap-2.5 px-1">
        {inner}
      </div>
    );
  return (
    <div className="flex min-w-0">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          data-testid="working-tasks-trigger"
          aria-label={`${tasks.ariaLabel}. ${label}`}
          className="flex min-h-10 min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-1 text-start outline-none hover:ring-1 hover:ring-border focus-visible:ring-2 focus-visible:ring-ring"
        >
          {inner}
        </PopoverTrigger>
        <PopoverContent
          align="start"
          side="top"
          className="w-80 max-w-[calc(100vw-2rem)] gap-0"
          onClick={() => setOpen(false)}
        >
          {tasks.content}
        </PopoverContent>
      </Popover>
    </div>
  );
}
