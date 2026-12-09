// Krypton fork, October 2026: the sleeping and waking states of a workspace computer. An idle
// computer is suspended by upstream's idle sleep (state "suspended", after
// KRYPTON_COMPUTER_IDLE_MINUTES); opening it boots it again (state "booting", or the client's own
// boot request in flight). A wake that finishes within WAKE_FLASH_MS never shows "Waking up", so a
// fast wake does not flash. A first boot keeps upstream's "Booting live desktop".
import type { ComputerStatus } from "@krypton/contracts";
import { Button, Spinner } from "@krypton/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Moon } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

export const WAKE_FLASH_MS = 300;

function SleepIcon({ full }: { full: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`relative grid place-items-center rounded-full bg-muted text-muted-foreground ${full ? "size-16" : "size-10"}`}
    >
      <Moon size={full ? 26 : 18} strokeWidth={1.8} />
      <span className="krypton-zz absolute -end-1 -top-1 text-caption font-semibold">z</span>
      <span className="krypton-zz krypton-zz-late absolute -end-2.5 -top-3 text-caption font-semibold">
        z
      </span>
    </span>
  );
}

/** Asleep: the side panel shows the icon and "Sleeping"; the full window adds a Wake button. */
export function KryptonComputerSleeping({
  full = false,
  onWake,
}: {
  full?: boolean;
  onWake?: () => void;
}) {
  const { t } = useLingui();
  return (
    <div
      data-testid="krypton-computer-sleeping"
      className={`flex flex-col items-center text-center ${full ? "gap-3" : "gap-2"}`}
    >
      <SleepIcon full={full} />
      <p className={`font-medium text-foreground ${full ? "text-body-lg" : "text-body"}`}>
        {t`Sleeping`}
      </p>
      {full ? <p className="text-body text-muted-foreground">{t`Opens in a few seconds`}</p> : null}
      {full && onWake ? (
        <Button variant="outline" size="sm" onClick={onWake}>
          {t`Wake`}
        </Button>
      ) : null}
    </div>
  );
}

/** Waking: an indeterminate bar, since the server reports no progress beyond "booting". */
export function KryptonComputerWaking({ full = false }: { full?: boolean }) {
  const { t } = useLingui();
  const label = t`Waking up…`;
  return (
    <div
      role="status"
      data-testid="krypton-computer-waking"
      className={`flex flex-col items-center text-center ${full ? "gap-3" : "gap-2"}`}
    >
      <span
        aria-hidden="true"
        className={`grid place-items-center rounded-full bg-primary/10 text-primary ${full ? "size-16" : "size-10"}`}
      >
        <Moon
          size={full ? 26 : 18}
          strokeWidth={1.8}
          className="animate-pulse motion-reduce:animate-none"
        />
      </span>
      <p className={`font-medium text-foreground ${full ? "text-body-lg" : "text-body"}`}>
        {label}
      </p>
      <div
        role="progressbar"
        aria-label={label}
        className={`h-1 overflow-hidden rounded-full bg-muted ${full ? "w-40" : "w-24"}`}
      >
        <div className="krypton-wake-bar h-full w-1/3 rounded-full bg-primary" />
      </div>
    </div>
  );
}

/**
 * What the computer views show instead of the screen while it sleeps or starts; null otherwise.
 * `open` is the full window (larger, with Wake, which opens it the same way as upstream's Start);
 * the side panel's box is compact.
 */
export function useKryptonComputerBooting(
  computer: ComputerStatus | null,
  booting: boolean,
  open: boolean,
  openComputer: (botId?: string) => unknown,
): ReactNode {
  const onWake = () => void openComputer(computer?.botId);
  const { t } = useLingui();
  const starting = booting || computer?.state === "booting";
  // The last state seen while not starting tells a wake from a first boot.
  const settled = useRef<{ botId: string; state: ComputerStatus["state"] } | null>(null);
  if (computer && !starting) settled.current = { botId: computer.botId, state: computer.state };
  const waking =
    starting &&
    (computer?.state === "suspended" ||
      (settled.current?.state === "suspended" && settled.current.botId === computer?.botId));
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!starting) return;
    const timer = window.setTimeout(() => setSlow(true), WAKE_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [starting]);

  if (waking) {
    return slow ? <KryptonComputerWaking full={open} /> : <KryptonComputerSleeping full={open} />;
  }
  if (starting) {
    return (
      <span className="flex flex-col items-center gap-3">
        <Spinner aria-hidden className="size-5 motion-reduce:animate-none" />
        {t`Booting live desktop…`}
      </span>
    );
  }
  if (computer?.state === "suspended")
    return <KryptonComputerSleeping full={open} onWake={onWake} />;
  return null;
}
