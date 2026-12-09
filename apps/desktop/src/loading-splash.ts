// Krypton fork, October 2026: centered animated Krypton mark over the app window while a document loads.
import { readFileSync, writeFileSync } from "node:fs";
import type { BrowserWindow, WebContents, WebContentsView } from "electron";

/** After this long a load that never finished shows the error state; a finished one is revealed. */
export const SPLASH_TIMEOUT_MS = 20_000;
const READY_POLL_MS = 150;
const FADE_MS = 200;
const ERR_ABORTED = -3;

export type SplashTheme = "light" | "dark";
export type SplashState = "hidden" | "loading" | "error";

// Same mark, size and colours as the web boot splash (apps/web/index.html) so the hand-off is invisible.
const MARK = `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 1 39 20 20 39 1 20Z" fill="#c6f432"/><path d="M20 1 39 20H1Z" fill="#fff" opacity=".28"/><path d="M20 20h19L20 39Z" fill="#000" opacity=".18"/><g class="e"><rect x="12.5" y="17" width="4" height="6" rx="1" fill="#0a0c08"/><rect x="23.5" y="17" width="4" height="6" rx="1" fill="#0a0c08"/></g></svg>`;

const STYLE = `:root{color-scheme:dark;--bg:#161616;--fg:#ededed;--mu:#a1a1a1}
@media (prefers-color-scheme:light){:root{color-scheme:light;--bg:#fff;--fg:#171717;--mu:#6b6b6b}}
:root[data-theme=dark]{color-scheme:dark;--bg:#161616;--fg:#ededed;--mu:#a1a1a1}
:root[data-theme=light]{color-scheme:light;--bg:#fff;--fg:#171717;--mu:#6b6b6b}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
body{display:grid;place-items:center;-webkit-app-region:drag;user-select:none;transition:opacity .2s ease}
body.out{opacity:0}
main{display:grid;justify-items:center;gap:12px;text-align:center;padding:24px}
svg{width:48px;height:48px;display:block}
.e rect{transform-box:fill-box;transform-origin:center;animation:b 3.4s ease-in-out infinite}
.e{animation:l 5s ease-in-out infinite}
@keyframes l{0%,18%,72%,100%{transform:translateX(0)}24%,42%{transform:translateX(-2.2px)}48%,66%{transform:translateX(2.2px)}}
@keyframes b{0%,84%,90%,94%,100%{transform:scaleY(1)}87%,97%{transform:scaleY(.08)}}
h1{font-size:15px;font-weight:600;margin:8px 0 0}
p{margin:0;color:var(--mu)}
button{-webkit-app-region:no-drag;margin-top:8px;font:inherit;font-weight:500;color:#0a0c08;background:#c6f432;border:0;border-radius:8px;padding:8px 18px;cursor:pointer}
button:hover{filter:brightness(1.06)}
button:focus-visible{outline:2px solid var(--fg);outline-offset:2px}
@media (prefers-reduced-motion:reduce){.e,.e rect{animation:none}body{transition:none}}`;

/** The overlay page. Retry sets the hash, which main sees as an in-page navigation. */
export function splashUrl(state: Exclude<SplashState, "hidden">, theme?: SplashTheme): string {
  const body =
    state === "error"
      ? `<main role="alert">${MARK}<h1>Can’t reach Krypton</h1><p>Check your connection and try again.</p><button autofocus onclick="location.hash='retry'">Retry</button></main>`
      : `<main role="status" aria-busy="true" aria-label="Loading Krypton">${MARK}</main>`;
  const html = `<!doctype html><html lang="en"${theme ? ` data-theme="${theme}"` : ""}><head><meta charset="utf-8"><title>Krypton</title><style>${STYLE}</style></head><body>${body}</body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

type NavigationDetails = { isMainFrame: boolean; isSameDocument: boolean; url: string };

export interface LoadingSplashOptions {
  createView: () => WebContentsView;
  /** True once the page shows a real screen (or its own error screen). */
  isReady: (contents: WebContents) => Promise<boolean>;
  timeoutMs?: number;
  /** Remembers the page theme across launches so a cold start matches the web boot splash. */
  themeFile?: string;
}

const BACKGROUND: Record<SplashTheme, string> = { dark: "#161616", light: "#ffffff" };

function readTheme(file: string | undefined): SplashTheme | undefined {
  if (file === undefined) return undefined;
  try {
    const value = readFileSync(file, "utf8").trim();
    return value === "light" || value === "dark" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Covers `win` with the animated mark from creation and on every document load
 * (reload, sign-out, update), until the page reports ready. Never an endless
 * spinner: a failed or stalled load turns into "Can't reach Krypton — Retry".
 */
export function attachLoadingSplash(win: BrowserWindow, options: LoadingSplashOptions) {
  const contents = win.webContents;
  const timeoutMs = options.timeoutMs ?? SPLASH_TIMEOUT_MS;
  let view: WebContentsView | null = null;
  let state: SplashState = "hidden";
  let theme = readTheme(options.themeFile);
  if (theme !== undefined) win.setBackgroundColor(BACKGROUND[theme]);
  // A failed navigation never becomes ready; a slow one (timeout) still may, and then reveals itself.
  let hardFailed = false;
  let committed = false;
  let finished = false;
  let lastUrl: string | null = null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let fade: ReturnType<typeof setTimeout> | undefined;

  const alive = () => !win.isDestroyed() && !contents.isDestroyed();
  const fitBounds = () => {
    if (view === null || win.isDestroyed()) return;
    const { width, height } = win.getContentBounds();
    view.setBounds({ x: 0, y: 0, width, height });
  };
  const clearTimers = () => {
    clearTimeout(timeout);
    clearTimeout(poll);
    clearTimeout(fade);
  };
  const ensureView = () => {
    if (view === null) {
      view = options.createView();
      // Transparent so the page's own fade can reveal the app underneath.
      view.setBackgroundColor("#00000000");
      view.webContents.on("did-navigate-in-page", (_event, url) => {
        if (url.endsWith("#retry")) retry();
      });
    }
    clearTimeout(fade);
    win.contentView.addChildView(view);
    fitBounds();
    return view;
  };
  const render = (next: Exclude<SplashState, "hidden">) => {
    // A redirect or the first navigation while already loading keeps the running animation.
    if (state === next && view !== null) return;
    state = next;
    const target = ensureView().webContents;
    void target.loadURL(splashUrl(next, theme)).catch(() => undefined);
    // Keyboard reaches Retry without a click.
    if (next === "error") target.focus();
  };

  const checkReady = async () => {
    if (state === "hidden" || hardFailed || !committed || !alive()) return;
    let ready = false;
    try {
      ready = await options.isReady(contents);
    } catch {
      // The document can be mid-navigation; ask again.
    }
    // Re-read: the await above may have hidden it or failed the load.
    if ((state as SplashState) === "hidden" || hardFailed) return;
    if (ready) hide();
    else poll = setTimeout(() => void checkReady(), READY_POLL_MS);
  };

  function show() {
    clearTimers();
    committed = false;
    finished = false;
    hardFailed = false;
    render("loading");
    timeout = setTimeout(() => {
      if (state !== "loading") return;
      // A document that finished loading shows its own screens; a stalled one gets Retry,
      // but keeps loading underneath (slow network) and still reveals itself when ready.
      if (finished) hide();
      else render("error");
    }, timeoutMs);
  }

  function hide() {
    if (state === "hidden") return;
    clearTimers();
    state = "hidden";
    const current = view;
    if (current === null) return;
    const remove = () => {
      if (!win.isDestroyed() && state === "hidden") win.contentView.removeChildView(current);
    };
    void current.webContents
      .executeJavaScript("document.body.classList.add('out')")
      .catch(() => undefined);
    fade = setTimeout(remove, FADE_MS);
  }

  function fail() {
    clearTimers();
    hardFailed = true;
    render("error");
  }

  function retry() {
    if (!alive()) return;
    show();
    if (lastUrl !== null) void contents.loadURL(lastUrl).catch(() => undefined);
    else contents.reload();
  }

  /** The page's own signal (preload `app.ready`): its first real screen is on screen. */
  function ready() {
    if (state === "hidden" || hardFailed) return;
    void contents
      .executeJavaScript("document.documentElement.dataset.theme")
      .then((value: unknown) => {
        if ((value !== "light" && value !== "dark") || value === theme) return;
        theme = value;
        if (!win.isDestroyed()) win.setBackgroundColor(BACKGROUND[value]);
        if (options.themeFile === undefined) return;
        try {
          writeFileSync(options.themeFile, value);
        } catch {
          // Cosmetic only: the next cold start follows the system theme.
        }
      })
      .catch(() => undefined);
    hide();
  }

  contents.on("did-start-navigation", (details: NavigationDetails) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    lastUrl = details.url;
    show();
  });
  contents.on("did-navigate", () => {
    committed = true;
  });
  contents.on("dom-ready", () => {
    committed = true;
    void checkReady();
  });
  contents.on("did-finish-load", () => {
    finished = true;
  });
  contents.on("did-stop-loading", () => {
    // Nothing committed and nothing failed: a download or a cancelled navigation left the old page.
    if (state === "loading" && !committed) hide();
  });
  contents.on("did-fail-load", (_event, code, _description, _url, isMainFrame) => {
    if (!isMainFrame || code === ERR_ABORTED) return;
    fail();
  });
  contents.on("render-process-gone", () => {
    if (alive()) fail();
  });
  for (const event of [
    "resize",
    "maximize",
    "unmaximize",
    "enter-full-screen",
    "leave-full-screen",
  ]) {
    win.on(event as "resize", fitBounds);
  }
  win.once("closed", () => {
    clearTimers();
    if (view !== null && !view.webContents.isDestroyed()) view.webContents.close();
  });

  show();
  return { show, hide, ready, fail, retry, state: () => state };
}

export type LoadingSplash = ReturnType<typeof attachLoadingSplash>;
