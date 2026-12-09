// Krypton fork, October 2026: which sleep state the mobile computer preview shows, as on the web
// (apps/web/src/pages/shell/krypton-computer-sleep.tsx). An idle computer is suspended by idle
// sleep; opening it boots it again. A wake that finishes within KRYPTON_WAKE_FLASH_MS never shows
// "Waking up…", so a fast wake does not flash. A first boot keeps upstream's "Booting live desktop".

export const KRYPTON_WAKE_FLASH_MS = 300;

export type KryptonSleepView = "sleeping" | "waking" | null;

export function kryptonSleepView({
  state,
  booting,
  wasSuspended,
  slow,
}: {
  state: string | undefined;
  /** The app's own boot request is in flight. */
  booting: boolean;
  /** The last settled state of this computer was "suspended" (tells a wake from a first boot). */
  wasSuspended: boolean;
  /** The boot has taken longer than KRYPTON_WAKE_FLASH_MS. */
  slow: boolean;
}): KryptonSleepView {
  const starting = booting || state === "booting";
  if (starting && (state === "suspended" || wasSuspended)) return slow ? "waking" : "sleeping";
  if (!starting && state === "suspended") return "sleeping";
  return null;
}
