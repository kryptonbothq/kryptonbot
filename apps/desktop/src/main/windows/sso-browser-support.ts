// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { app } from "electron";
import { DEEP_LINK_SCHEME } from "./deep-link.js";

/** The preload offers `sso` only to app windows started with this argument. */
export const SSO_BROWSER_ARGUMENT = "--krypton-sso-browser";

/** The browser sign-in returns through a `krypton://` link, so the OS must hand those to this app. */
export function ssoBrowserSupported() {
  return app.isDefaultProtocolClient(DEEP_LINK_SCHEME);
}
