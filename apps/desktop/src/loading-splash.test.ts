// Krypton fork, October 2026: loading overlay over the app window.
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BrowserWindow, WebContents, WebContentsView } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachLoadingSplash, SPLASH_TIMEOUT_MS, splashUrl } from "./loading-splash.js";

function decode(url: string) {
  return decodeURIComponent(url.slice(url.indexOf(",") + 1));
}

function setup(isReady = vi.fn(async () => false), themeFile?: string) {
  const viewContents = Object.assign(new EventEmitter(), {
    loadURL: vi.fn(async () => undefined),
    executeJavaScript: vi.fn(async () => undefined),
    isDestroyed: () => false,
    close: vi.fn(),
    focus: vi.fn(),
  });
  const view = {
    webContents: viewContents,
    setBounds: vi.fn(),
    setBackgroundColor: vi.fn(),
  };
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    loadURL: vi.fn(async () => undefined),
    reload: vi.fn(),
    executeJavaScript: vi.fn(async () => "light"),
  });
  const children = new Set<unknown>();
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => false,
    setBackgroundColor: vi.fn(),
    getContentBounds: () => ({ x: 40, y: 60, width: 1200, height: 800 }),
    contentView: {
      addChildView: vi.fn((child: unknown) => children.add(child)),
      removeChildView: vi.fn((child: unknown) => children.delete(child)),
    },
  });
  const splash = attachLoadingSplash(win as unknown as BrowserWindow, {
    createView: () => view as unknown as WebContentsView,
    isReady: isReady as unknown as (contents: WebContents) => Promise<boolean>,
    themeFile,
  });
  const lastSplash = () =>
    decode((viewContents.loadURL.mock.calls.at(-1) as unknown[] | undefined)?.[0] as string);
  const navigate = (url = "https://krypton.bot/app") =>
    contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url });
  return { splash, win, view, viewContents, contents, children, lastSplash, navigate, isReady };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("desktop loading splash", () => {
  it("covers the whole window with the animated mark as soon as the window exists", () => {
    const { splash, view, children, lastSplash } = setup();
    expect(splash.state()).toBe("loading");
    expect(children.has(view)).toBe(true);
    expect(view.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1200, height: 800 });
    expect(view.setBackgroundColor).toHaveBeenCalledWith("#00000000");
    expect(lastSplash()).toContain('role="status"');
    expect(lastSplash()).toContain('aria-label="Loading Krypton"');
    expect(lastSplash()).toContain("prefers-reduced-motion");
  });

  it("keeps the running animation for the first navigation and redirects", () => {
    const { viewContents, navigate } = setup();
    navigate();
    navigate("https://krypton.bot/sign-in");
    expect(viewContents.loadURL).toHaveBeenCalledTimes(1);
  });

  it("fades out on the page's ready signal and remembers its theme", async () => {
    const { splash, view, children, viewContents, contents, navigate, lastSplash } = setup();
    splash.ready();
    expect(splash.state()).toBe("hidden");
    expect(viewContents.executeJavaScript).toHaveBeenCalledWith(
      "document.body.classList.add('out')",
    );
    expect(children.has(view)).toBe(true);
    await vi.advanceTimersByTimeAsync(250);
    expect(children.has(view)).toBe(false);
    expect(contents.executeJavaScript).toHaveBeenCalledWith(
      "document.documentElement.dataset.theme",
    );

    // Reload (sign-out, update): the overlay comes back in the page's theme.
    navigate();
    expect(splash.state()).toBe("loading");
    expect(children.has(view)).toBe(true);
    expect(lastSplash()).toContain('data-theme="light"');
  });

  it("ignores in-page and subframe navigations", async () => {
    const { splash, contents } = setup();
    splash.ready();
    await vi.advanceTimersByTimeAsync(250);
    contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true, url: "x" });
    contents.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false, url: "x" });
    expect(splash.state()).toBe("hidden");
  });

  it("falls back to polling the document when the page sends no signal", async () => {
    const isReady = vi.fn(async () => false);
    const { splash, contents } = setup(isReady);
    await vi.advanceTimersByTimeAsync(500);
    expect(isReady).not.toHaveBeenCalled(); // nothing committed yet
    contents.emit("dom-ready");
    await vi.advanceTimersByTimeAsync(0);
    expect(isReady).toHaveBeenCalledTimes(1);
    isReady.mockResolvedValue(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(splash.state()).toBe("hidden");
  });

  it("shows Can't reach Krypton with Retry when the load fails, and retry reloads", async () => {
    const { splash, contents, viewContents, lastSplash, navigate } = setup();
    navigate("https://krypton.bot/app");
    contents.emit("did-fail-load", {}, -106, "ERR_INTERNET_DISCONNECTED", "u", true);
    expect(splash.state()).toBe("error");
    expect(lastSplash()).toContain("Can’t reach Krypton");
    expect(lastSplash()).toContain('role="alert"');
    expect(lastSplash()).toContain("Retry");

    viewContents.emit("did-navigate-in-page", {}, "data:text/html,...#retry");
    expect(splash.state()).toBe("loading");
    expect(contents.loadURL).toHaveBeenCalledWith("https://krypton.bot/app");
  });

  it("ignores aborted and subframe failures", () => {
    const { splash, contents } = setup();
    contents.emit("did-fail-load", {}, -3, "ERR_ABORTED", "u", true);
    contents.emit("did-fail-load", {}, -106, "x", "u", false);
    expect(splash.state()).toBe("loading");
  });

  it("turns a stalled load into the error state after the timeout", async () => {
    const { splash } = setup();
    await vi.advanceTimersByTimeAsync(SPLASH_TIMEOUT_MS);
    expect(splash.state()).toBe("error");
  });

  it("lets a slow load that timed out still reveal itself when the page becomes ready", async () => {
    const isReady = vi.fn(async () => false);
    const { splash, contents, viewContents } = setup(isReady);
    await vi.advanceTimersByTimeAsync(SPLASH_TIMEOUT_MS);
    expect(splash.state()).toBe("error");
    expect(viewContents.focus).toHaveBeenCalled();
    contents.emit("dom-ready");
    isReady.mockResolvedValue(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(splash.state()).toBe("hidden");
  });

  it("keeps the error after a failed load even if a ready signal arrives", () => {
    const { splash, contents } = setup();
    contents.emit("did-fail-load", {}, -106, "ERR_INTERNET_DISCONNECTED", "u", true);
    splash.ready();
    expect(splash.state()).toBe("error");
  });

  it("remembers the page theme for the next cold start", async () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "splash-")), "loading-theme");
    writeFileSync(file, "dark");
    const first = setup(undefined, file);
    expect(first.win.setBackgroundColor).toHaveBeenCalledWith("#161616");
    first.splash.ready(); // page reports light
    await vi.advanceTimersByTimeAsync(0);
    expect(readFileSync(file, "utf8")).toBe("light");
    expect(first.win.setBackgroundColor).toHaveBeenLastCalledWith("#ffffff");
    const next = setup(undefined, file);
    expect(next.lastSplash()).toContain('data-theme="light"');
  });

  it("reveals a finished document after the timeout so its own screens show", async () => {
    const { splash, contents } = setup();
    contents.emit("did-navigate");
    contents.emit("did-finish-load");
    await vi.advanceTimersByTimeAsync(SPLASH_TIMEOUT_MS);
    expect(splash.state()).toBe("hidden");
  });

  it("drops the overlay when a navigation ends without a new document (download)", () => {
    const { splash, contents } = setup();
    contents.emit("did-stop-loading");
    expect(splash.state()).toBe("hidden");
  });

  it("follows window resizes and closes its view with the window", () => {
    const { win, view, viewContents } = setup();
    win.emit("resize");
    expect(view.setBounds).toHaveBeenCalledTimes(2);
    win.emit("closed");
    expect(viewContents.close).toHaveBeenCalled();
  });

  it("builds an offline page with no external requests", () => {
    for (const state of ["loading", "error"] as const) {
      const html = decode(splashUrl(state));
      expect(html).not.toMatch(/https?:\/\//);
      expect(html).toContain("<svg");
    }
  });
});
