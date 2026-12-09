// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { app } from "electron";

/** The preload offers `pageApps` only to app windows started with this argument. */
export const PAGE_APPS_ARGUMENT = "--krypton-page-apps";

/** Installed page apps start from Krypton's own installed files, so only a packaged Krypton makes them. */
export function pageAppsSupported() {
  return app.isPackaged;
}
