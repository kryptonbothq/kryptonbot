// Krypton, November 2026 (owner): on Windows and Linux the window's X hides the app to the
// tray instead of quitting; the tray icon opens it again and its menu has Check for updates and
// Quit. macOS keeps its own model (Dock icon, warm hidden window).

export type TrayActions = {
  open: () => void;
  checkForUpdates: () => void;
  quit: () => void;
};

/** True when closing the window should hide it to the tray instead of quitting. */
export function closesToTray(
  platform: NodeJS.Platform,
  hasTray: boolean,
  quitting: boolean,
): boolean {
  return platform !== "darwin" && hasTray && !quitting;
}

/** The tray menu, top to bottom. */
export function trayMenuTemplate(appName: string, actions: TrayActions) {
  return [
    { label: `Open ${appName}`, click: actions.open },
    { label: "Check for updates…", click: actions.checkForUpdates },
    { type: "separator" as const },
    { label: `Quit ${appName}`, click: actions.quit },
  ];
}

/** Tray image: shipped next to the app (extraResources) when packaged, from assets in development. */
export function trayIconPath(
  platform: NodeJS.Platform,
  packaged: boolean,
  resourcesPath: string,
  appPath: string,
  join: (...parts: string[]) => string,
): string {
  const file = platform === "win32" ? "tray.ico" : "tray.png";
  if (packaged) return join(resourcesPath, file);
  return join(appPath, "assets", platform === "win32" ? "icon.ico" : "icon.png");
}
