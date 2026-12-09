// Krypton fork, October 2026: boot splash hand-off and the full-page loading state.
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageLoading } from "../components/PageLoading";
import { BOOT_SPLASH_ID, resetBootSplashForTests, settleBootSplash } from "./boot-splash";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const html = readFileSync(path.join(import.meta.dirname, "../../index.html"), "utf8");
let root: Root;
let container: HTMLDivElement;
const splash = () => document.getElementById(BOOT_SPLASH_ID);

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetBootSplashForTests();
  document.body.innerHTML = `<div id="${BOOT_SPLASH_ID}" aria-busy="true"></div><div id="root"></div>`;
  container = document.getElementById("root") as HTMLDivElement;
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  delete window.kryptonDesktop;
  vi.useRealTimers();
});

describe("index.html boot splash", () => {
  it("paints the centered animated mark with no script and no network request", () => {
    expect(html).toContain(
      `<div id="${BOOT_SPLASH_ID}" role="status" aria-busy="true" aria-label="Loading Krypton">`,
    );
    expect(html).toContain("prefers-reduced-motion");
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    expect(css.length).toBeLessThan(3_000);
    const markup = html.slice(
      html.indexOf(`<div id="${BOOT_SPLASH_ID}"`),
      html.indexOf("<script", html.indexOf(`<div id="${BOOT_SPLASH_ID}"`)),
    );
    expect(markup).toContain("<svg");
    expect(markup).not.toMatch(/src=|href=/);
  });
});

describe("boot splash hand-off", () => {
  it("stays up while a full-page loading state is mounted, then fades out and signals the desktop", async () => {
    const ready = vi.fn();
    window.kryptonDesktop = { app: { ready } } as unknown as typeof window.kryptonDesktop;
    act(() => root.render(<PageLoading />));
    settleBootSplash();
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(splash()).not.toBeNull();
    expect(ready).not.toHaveBeenCalled();

    act(() => root.render(<main>Sign in</main>));
    await act(() => vi.advanceTimersByTimeAsync(150));
    expect(splash()?.hasAttribute("data-out")).toBe(true);
    expect(ready).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(splash()).toBeNull();
  });

  it("waits out a redirect that briefly renders nothing", async () => {
    act(() => root.render(<PageLoading />));
    act(() => root.render(null));
    await act(() => vi.advanceTimersByTimeAsync(50));
    act(() => root.render(<PageLoading />));
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(splash()?.hasAttribute("data-out")).toBe(false);
  });

  it("reveals straight away when the first screen is already real", async () => {
    act(() => root.render(<main>Shell</main>));
    settleBootSplash();
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(splash()).toBeNull();
  });
});

describe("PageLoading", () => {
  it("shows the animated mark as an accessible busy status", () => {
    act(() => root.render(<PageLoading />));
    const status = container.querySelector('[role="status"]');
    expect(status?.getAttribute("aria-busy")).toBe("true");
    expect(status?.getAttribute("aria-label")).toBe("Loading…");
    expect(status?.querySelector("svg.krypton-mark.krypton-animated.size-12")).not.toBeNull();
  });
});
