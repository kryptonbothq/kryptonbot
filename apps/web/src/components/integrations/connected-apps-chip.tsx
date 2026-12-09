// Krypton fork, November 2026: the Integrations header's "N connected" chip. Real app icons
// overlap with a ring; an app without artwork shows a neutral plug, never a stray letter.
import { Button } from "@krypton/ui-web";
import { Plural, useLingui } from "@lingui/react/macro";
import { ChevronRight, Plug } from "lucide-react";
import { useState } from "react";
import type { ConnectedAppMark } from "../../lib/connected-app-summary";

function ChipMark({ mark, index }: { mark: ConnectedAppMark; index: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  const logo = mark.logo && failed !== mark.logo ? mark.logo : null;
  return (
    <span
      data-testid="connected-chip-mark"
      className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-full bg-favicon-plate ring-2 ring-card outline-1 -outline-offset-1 outline-border transition-[box-shadow] group-hover/chip:ring-accent"
      style={{ zIndex: index }}
    >
      {logo ? (
        <img
          src={logo}
          alt=""
          className="size-full object-contain p-1"
          onError={() => setFailed(logo)}
        />
      ) : (
        <Plug className="size-3.5 text-neutral-600" strokeWidth={2} />
      )}
    </span>
  );
}

export function ConnectedAppsChip({
  count,
  marks,
  onClick,
}: {
  count: number;
  marks: readonly ConnectedAppMark[];
  onClick: () => void;
}) {
  const { t } = useLingui();
  // The name keeps the overlay's existing "# connected" message id.
  const connectedCount = count;
  if (connectedCount <= 0) return null;
  return (
    <Button
      variant="ghost"
      data-testid="connected-apps-chip"
      aria-label={t`${connectedCount} connected apps, manage`}
      className="group/chip -my-1 h-9 gap-2 rounded-full border border-border/70 px-2 text-body-sm font-medium text-foreground hover:border-foreground/25 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:px-2.5"
      onClick={onClick}
    >
      <span aria-hidden className="flex -space-x-1.5">
        {marks.map((mark, index) => (
          <ChipMark key={mark.key} mark={mark} index={index} />
        ))}
      </span>
      <span aria-hidden className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-success shadow-[0_0_0_3px] shadow-success/20" />
        <span className="tabular-nums">
          <Plural value={connectedCount} one="# connected" other="# connected" />
        </span>
      </span>
      <ChevronRight aria-hidden className="text-muted-foreground rtl:rotate-180" />
    </Button>
  );
}
