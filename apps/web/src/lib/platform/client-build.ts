// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { CLIENT_BUILD_HEADER, formatClientBuild, IPAD_HEADER } from "@krypton/contracts";

/** This bundle's build id (`YYYYMMDDHHMMSS`); empty on the dev server, which turns the handshake off. */
export const CLIENT_BUILD = import.meta.env.KRYPTON_BUILD ?? "";

export const CLIENT_BUILD_HEADERS: Record<string, string> = CLIENT_BUILD
  ? { [CLIENT_BUILD_HEADER]: formatClientBuild("web", CLIENT_BUILD) }
  : {};
// Desktop-mode iPad Safari can send exactly the same user agent as a Mac.
if (
  typeof navigator !== "undefined" &&
  navigator.platform === "MacIntel" &&
  navigator.maxTouchPoints > 1
)
  CLIENT_BUILD_HEADERS[IPAD_HEADER] = "1";
