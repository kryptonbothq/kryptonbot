// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { KryptonDesktop, KryptonDesktopOAuthCallback } from "@krypton/contracts";

export type { KryptonDesktop, KryptonDesktopOAuthCallback } from "@krypton/contracts";

declare global {
  interface Window {
    kryptonDesktop?: KryptonDesktop;
  }
}

export function desktopBridge(): KryptonDesktop | undefined {
  return typeof window === "undefined" ? undefined : window.kryptonDesktop;
}

/** Which app this is, as measurement names it. */
export function analyticsSurface(): "desktop" | "web" {
  return desktopBridge() ? "desktop" : "web";
}

/** The compact `code#state` form the manual paste flow already accepts. */
export function desktopOAuthCode(callback: KryptonDesktopOAuthCallback) {
  return callback.state === undefined ? callback.code : `${callback.code}#${callback.state}`;
}

/**
 * The authorize URL carries the attempt's PKCE state, so a captured code whose
 * state differs belongs to a different attempt — a popup left open by a
 * cancelled sign-in, say — and must not be spent on the current one.
 */
export function oauthStateOf(verificationUri: string): string | undefined {
  try {
    return new URL(verificationUri).searchParams.get("state") ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Desktop sign-in redirects to a loopback URL the renderer never sees, so the main process
 * captures the code there and the copy-and-paste step can be skipped. No-ops in a browser.
 * Providers whose authorize URL carries no state cannot be correlated, so their codes are
 * always accepted.
 */
export function onDesktopOAuthCallback(
  listener: (code: string) => void,
  expectedState?: string,
  onError?: (error: string) => void,
): () => void {
  const oauth = desktopBridge()?.oauth;
  if (!oauth) return () => undefined;
  return oauth.onCallback((callback) => {
    if (expectedState !== undefined && callback.state !== expectedState) return;
    if (callback.error) return onError?.(callback.error);
    listener(desktopOAuthCode(callback));
  });
}

type CaptionOverlay = { visible: boolean } | undefined;

function captionOverlay(): CaptionOverlay {
  return typeof navigator === "undefined"
    ? undefined
    : (navigator as Navigator & { windowControlsOverlay?: CaptionOverlay }).windowControlsOverlay;
}

/**
 * "none": browser, or the desktop keeps the OS window frame. "native": the desktop draws
 * Windows/Linux caption buttons itself (titleBarOverlay, from desktop 0.3.6), so the page adds
 * none. Older frameless desktop builds still need the in-app buttons ("controls").
 */
export function windowChromeKind(
  desktop?: KryptonDesktop,
  overlay: CaptionOverlay = captionOverlay(),
): "none" | "darwin" | "native" | "controls" {
  if (!desktop || desktop.nativeWindowFrame) return "none";
  if (desktop.platform === "darwin") return "darwin";
  if (overlay?.visible) return "native";
  return "controls";
}

/**
 * Horizontal space Electron's native macOS traffic lights occupy from the window's leading edge.
 * Apply it with a style (`width` or `left`). Tailwind only emits a utility from a complete class
 * literal, so `w-[${DARWIN_WINDOW_CONTROLS_WIDTH_PX}px]` would not ship.
 */
export const DARWIN_WINDOW_CONTROLS_WIDTH_PX = 72;

/**
 * Extra width the macOS traffic lights extend past the narrow 52px app rail, leaving the adjacent
 * header's first control (after its own flex gap) clear of the green button.
 */
export const DARWIN_RAIL_OVERFLOW_PX = 12;
