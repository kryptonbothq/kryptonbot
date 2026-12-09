// Krypton fork, October 2026: hand-off from the inline boot splash (index.html) to the first real screen.
import { useLayoutEffect } from "react";
import { desktopBridge } from "./platform/desktop";

export const BOOT_SPLASH_ID = "krypton-boot";
/** Redirects (<Navigate>) render nothing for a moment; wait that out before revealing. */
const SETTLE_MS = 120;
const FADE_MS = 200;

let holds = 0;
let settled = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function reveal() {
  if (holds > 0 || settled) return;
  settled = true;
  const splash = typeof document === "undefined" ? null : document.getElementById(BOOT_SPLASH_ID);
  if (splash) {
    splash.setAttribute("data-out", "");
    splash.setAttribute("aria-busy", "false");
    setTimeout(() => splash.remove(), FADE_MS);
  }
  try {
    desktopBridge()?.app?.ready();
  } catch {
    // An older desktop without the bridge falls back to its own document check.
  }
}

/** Reveal the app once no full-page loading state is mounted. Safe to call repeatedly. */
export function settleBootSplash() {
  if (settled) return;
  clearTimeout(timer);
  timer = setTimeout(reveal, SETTLE_MS);
}

/** Full-page loading states keep the boot splash up while they are mounted. */
export function useBootSplashHold() {
  useLayoutEffect(() => {
    holds++;
    return () => {
      holds--;
      settleBootSplash();
    };
  }, []);
}

/** Test seam. */
export function resetBootSplashForTests() {
  holds = 0;
  settled = false;
  clearTimeout(timer);
}
