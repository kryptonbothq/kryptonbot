// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
const { contextBridge, ipcRenderer } = require("electron");

// A sandboxed preload can only require electron, so channels are named here as literals.
// ipc-channels.ts lists who may call each one; ipc-channels.test.ts fails when the two disagree.

/** Listen for a main-process signal without handing the IPC event to the renderer. */
function subscribe(channel) {
  return (listener) => {
    const handler = () => listener();
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  };
}

/** Forward only the first payload, never the IPC event or extra arguments. */
function subscribePayload(channel) {
  return (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  };
}

// A tray click can reach the preload before the Shell mounts its Settings listener.
function queuedSignal(channel) {
  const listeners = new Set();
  let pending = false;
  ipcRenderer.on(channel, () => {
    pending = listeners.size === 0;
    for (const listener of listeners) listener();
  });
  return (listener) => {
    listeners.add(listener);
    if (pending) {
      pending = false;
      listener();
    }
    return () => listeners.delete(listener);
  };
}
const onSetup = queuedSignal("desktop.pointAskSettings.open");

const miniChat =
  process.platform === "darwin" &&
  process.argv.includes("--krypton-mini-chat") &&
  ["https:", "http:"].includes(window.location?.protocol);
if (miniChat) {
  const spaceKey = "krypton:space-id";
  const reportSpace = () => {
    let spaceId = null;
    try {
      spaceId = window.localStorage.getItem(spaceKey);
    } catch {
      // Storage may be disabled, just as in the web app's selectedSpaceId().
    }
    void ipcRenderer.invoke("desktop.miniChat.space", spaceId).catch(() => {
      // If the new Space could not be bound, keep its notifications in the page.
    });
  };
  window.addEventListener("DOMContentLoaded", reportSpace, { once: true });
  window.addEventListener("krypton:space-selected", reportSpace);
  window.addEventListener("storage", (event) => {
    if (event.key === spaceKey || event.key === null) reportSpace();
  });
}

contextBridge.exposeInMainWorld("kryptonDesktop", {
  ...(miniChat && {
    previewReply: (threadId, body, kind, sound) =>
      ipcRenderer.invoke("desktop.miniChat.alert", threadId, body, kind, sound),
  }),
  platform: process.platform,
  app: {
    // The first real screen is painted: main drops the loading overlay.
    ready: () => ipcRenderer.send("desktop.app.ready"),
  },
  openCheckout: (url) => ipcRenderer.invoke("desktop.checkout.open", url),
  clipboard: {
    writeText: (text) => ipcRenderer.invoke("desktop.clipboard.write", text),
  },
  appIcon: {
    get: () => ipcRenderer.invoke("desktop.appIcon.get"),
    set: (icon) => ipcRenderer.invoke("desktop.appIcon.set", icon),
  },
  pointAskSettings: {
    onSetup,
    setup: (action, accelerator) =>
      ipcRenderer.invoke("desktop.pointAskSettings.setup", action, accelerator),
    get: () => ipcRenderer.invoke("desktop.pointAskSettings.get"),
    set: (prefs) => ipcRenderer.invoke("desktop.pointAskSettings.set", prefs),
  },
  appearance: {
    set: (preference) => ipcRenderer.invoke("desktop.appearance.set", preference),
  },
  badge: {
    set: (count) => ipcRenderer.invoke("desktop.badge.set", count),
  },
  ...(process.platform === "darwin" && {
    tray: {
      setRecentBots: (bots) => ipcRenderer.invoke("desktop.tray.setRecentBots", bots),
      onOpenBot: subscribePayload("desktop.tray.openBot"),
    },
  }),
  bots: {
    quitAndStopAvailable: () => ipcRenderer.invoke("desktop.bots.quitAndStopAvailable"),
    quitAndStop: () => ipcRenderer.invoke("desktop.bots.quitAndStop"),
  },
  computer: {
    managesHostChoice: true,
    requestAccess: () => ipcRenderer.invoke("desktop.computer.requestAccess"),
    revokeAccess: () => ipcRenderer.invoke("desktop.computer.revokeAccess"),
    onConfigure: subscribe("desktop.computer.configure"),
  },
  server: {
    change: () => ipcRenderer.invoke("desktop.server.change"),
    saved: () => ipcRenderer.invoke("desktop.server.saved"),
    openWindow: (serverUrl) => ipcRenderer.invoke("desktop.server.openWindow", serverUrl),
    switch: (serverUrl) => ipcRenderer.invoke("desktop.server.switch", serverUrl),
  },
  settings: {
    onOpen: queuedSignal("desktop.settings.open"),
    onComputer: queuedSignal("desktop.settings.computer"),
  },
  device: {
    state: () => ipcRenderer.invoke("desktop.device.state"),
    setAllowed: (allowed) => ipcRenderer.invoke("desktop.device.setAllowed", allowed),
    setBrowserEgress: (botId, hosts) =>
      ipcRenderer.invoke("desktop.device.setBrowserEgress", botId, hosts),
  },
  locale: {
    set: (locale) => ipcRenderer.invoke("desktop.locale.set", locale),
  },
  menu: {
    onCommand: subscribePayload("desktop.menu.command"),
  },
  monitoring: {
    enabled: () => ipcRenderer.invoke("desktop.monitoring.enabled"),
  },
  passkeys: {
    rpIds: () => ipcRenderer.invoke("desktop.passkeys.rpIds"),
  },
  phoneAccess: {
    state: () => ipcRenderer.invoke("desktop.phoneAccess.state"),
    update: (config) => ipcRenderer.invoke("desktop.phoneAccess.update", config),
  },
  // Only builds signed for push should advertise it to the server.
  ...(process.platform === "darwin" && process.argv.includes("--krypton-desktop-push")
    ? {
        push: {
          token: () => ipcRenderer.invoke("desktop.push.token"),
          takeOpened: () => ipcRenderer.invoke("desktop.push.takeOpened"),
        },
      }
    : {}),
  // Only macOS ships a system recognizer helper; elsewhere dictation keeps its provider path.
  ...(process.platform === "darwin"
    ? {
        speech: {
          start: (language, session) =>
            ipcRenderer.invoke("desktop.speech.start", language, session),
          stop: (session) => ipcRenderer.invoke("desktop.speech.stop", session),
          abort: (session) => ipcRenderer.invoke("desktop.speech.abort", session),
          onEvent: subscribePayload("desktop.speech.event"),
        },
      }
    : {}),
  // The Mac's own apps answer through a macOS helper.
  ...(process.platform === "darwin" && process.argv.includes("--krypton-mac-apps")
    ? {
        macApps: {
          cancel: (id) => ipcRenderer.invoke("desktop.macApps.cancel", id),
          prepare: (request) => ipcRenderer.invoke("desktop.macApps.prepare", request),
          perform: (ticket) => ipcRenderer.invoke("desktop.macApps.perform", ticket),
        },
      }
    : {}),
  // Main starts the window with this argument where it can install pages as apps.
  ...(process.argv.includes("--krypton-page-apps")
    ? {
        pageApps: {
          install: (input) => ipcRenderer.invoke("desktop.pageApps.install", input),
          installed: () => ipcRenderer.invoke("desktop.pageApps.installed"),
          open: (appId) => ipcRenderer.invoke("desktop.pageApps.open", appId),
          uninstall: (appId) => ipcRenderer.invoke("desktop.pageApps.uninstall", appId),
        },
      }
    : {}),
  ...(process.argv.includes("--krypton-point-ask")
    ? {
        pointAsk: {
          state: () => ipcRenderer.invoke("desktop.pointAsk.state"),
          onState: subscribePayload("desktop.pointAsk.state"),
          setBots: (bots, current, owner) =>
            ipcRenderer.invoke("desktop.pointAsk.setBots", bots, current, owner),
          transcribe: (language, pcm) =>
            ipcRenderer.invoke("desktop.pointAsk.transcribe", language, pcm),
          shareWindow: (id, enabled, consent) =>
            ipcRenderer.invoke("desktop.pointAsk.shareWindow", id, enabled, consent),
          highlight: (id, label, window) =>
            ipcRenderer.invoke("desktop.pointAsk.highlight", id, label, window),
          layout: (height) => ipcRenderer.invoke("desktop.pointAsk.layout", height),
          sent: (session) => ipcRenderer.invoke("desktop.pointAsk.sent", session),
          close: () => ipcRenderer.invoke("desktop.pointAsk.close"),
          openInApp: (botId) => ipcRenderer.invoke("desktop.pointAsk.openInApp", botId),
        },
      }
    : {}),
  window: {
    close: () => ipcRenderer.invoke("desktop.window.close"),
    minimize: () => ipcRenderer.invoke("desktop.window.minimize"),
    toggleMaximize: () => ipcRenderer.invoke("desktop.window.toggleMaximize"),
    state: () => ipcRenderer.invoke("desktop.window.state"),
    focus: () => ipcRenderer.invoke("desktop.window.focus"),
  },
  notifications: {
    show: (notification) => ipcRenderer.invoke("desktop.notifications.show", notification),
    // Clicked notifications' chat paths, starting with one that launched or reloaded the app.
    onOpen: (listener) => {
      const handler = (_event, path) => listener(path);
      ipcRenderer.on("desktop.notifications.open", handler);
      void ipcRenderer.invoke("desktop.notifications.takePending").then(
        (path) => {
          if (typeof path === "string") listener(path);
        },
        () => undefined,
      );
      return () => ipcRenderer.off("desktop.notifications.open", handler);
    },
  },
  update: {
    state: () => ipcRenderer.invoke("desktop.update.state"),
    check: () => ipcRenderer.invoke("desktop.update.check"),
    download: () => ipcRenderer.invoke("desktop.update.download"),
    install: () => ipcRenderer.invoke("desktop.update.install"),
    onChange: subscribe("desktop.update.changed"),
  },
  oauth: {
    open: (url) => ipcRenderer.invoke("desktop.oauth.open", url),
    cancel: (url) => ipcRenderer.invoke("desktop.oauth.cancel", url),
    onCallback: subscribePayload("desktop.oauth.callback"),
  },
  // Main starts the window with this argument where the OS hands krypton:// links back to this app.
  ...(process.argv.includes("--krypton-sso-browser")
    ? {
        sso: {
          prepare: () => ipcRenderer.invoke("desktop.sso.prepare"),
          open: (authorizationUrl, nonce) =>
            ipcRenderer.invoke("desktop.sso.open", authorizationUrl, nonce),
          cancel: (nonce) => ipcRenderer.invoke("desktop.sso.cancel", nonce),
          onCallback: subscribePayload("desktop.sso.callback"),
          onComplete: subscribePayload("desktop.sso.complete"),
        },
      }
    : {}),
  mcpBrowser: {
    clear: (serverId) => ipcRenderer.invoke("desktop.mcpBrowser.clear", serverId),
    ...(process.argv.includes("--krypton-sso-browser")
      ? {
          open: (serverId, authorizationUrl, sessionId) =>
            ipcRenderer.invoke("desktop.mcpBrowser.open", serverId, authorizationUrl, sessionId),
          cancel: (sessionId) => ipcRenderer.invoke("desktop.mcpBrowser.cancel", sessionId),
        }
      : {}),
    onOAuthCallback: subscribePayload("desktop.mcpBrowser.callback"),
  },
});

// Windows/Linux draw native caption buttons over the page (titleBarOverlay); keep their colors on
// the page theme, which theme.js and the appearance setting write to <html data-theme>.
if (process.platform !== "darwin" && typeof window !== "undefined") {
  window.addEventListener("DOMContentLoaded", () => {
    const root = document.documentElement;
    let sent;
    const sync = () => {
      const theme = root.dataset.theme === "light" ? "light" : "dark";
      if (theme === sent) return;
      sent = theme;
      ipcRenderer.send("desktop.window.theme", theme);
    };
    sync();
    new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  });
}

// The bundled offline recovery page loads in the app window over file://; remote pages never see this bridge.
if (typeof window !== "undefined" && window.location?.protocol === "file:") {
  contextBridge.exposeInMainWorld("kryptonOffline", {
    platform: process.platform,
    state: () => ipcRenderer.invoke("desktop.offline.state"),
    retry: () => ipcRenderer.invoke("desktop.offline.retry"),
    changeServer: () => ipcRenderer.invoke("desktop.offline.changeServer"),
    onState: subscribePayload("desktop.offline.stateChanged"),
  });
}

// A mouse's side buttons step through history, as in a browser. Windows and Linux report them to
// the main process as app commands; macOS only hands them to the page.
if (process.platform === "darwin") {
  window.addEventListener("mouseup", (event) => {
    if (event.button === 3) history.back();
    if (event.button === 4) history.forward();
  });
}
