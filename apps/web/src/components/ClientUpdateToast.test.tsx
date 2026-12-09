// @vitest-environment jsdom
import { Toaster } from "@krypton/ui-web";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ClientUpdateToast } from "./ClientUpdateToast";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../lib/platform/client-update", () => ({ clientUpdates: () => ({}) }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

function fakeUpdates(loseWork = false) {
  let ready: string | null = null;
  const listeners = new Set<() => void>();
  return {
    ready: () => ready,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reloadNow: vi.fn(),
    reloadWouldLoseWork: vi.fn(() => loseWork),
    publish(build: string) {
      ready = build;
      for (const listener of listeners) listener();
    },
  };
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === name);

async function mount(updates: ReturnType<typeof fakeUpdates>) {
  await act(async () =>
    root.render(
      <>
        <ClientUpdateToast updates={updates} />
        <Toaster />
      </>,
    ),
  );
}

it("shows a non-blocking status toast with Reload once a newer build is ready", async () => {
  const updates = fakeUpdates();
  await mount(updates);
  expect(document.body.textContent).not.toContain("A new version of Krypton is ready");
  const focused = document.activeElement;
  await act(async () => updates.publish("20261028100000"));
  await settle();
  const status = document.querySelector('[role="status"][aria-label="App update"]');
  expect(status?.textContent).toContain("A new version of Krypton is ready");
  expect(document.activeElement).toBe(focused);
  await act(async () => button("Reload")?.click());
  expect(updates.reloadNow).toHaveBeenCalledOnce();
});

it("asks again before a reload that would lose attachments or a send", async () => {
  const updates = fakeUpdates(true);
  await mount(updates);
  await act(async () => updates.publish("20261028100000"));
  await settle();
  await act(async () => button("Reload")?.click());
  expect(updates.reloadNow).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("still sending");
  await act(async () => button("Reload anyway")?.click());
  expect(updates.reloadNow).toHaveBeenCalledOnce();
});

it("hides the toast on Later until a newer build arrives", async () => {
  const updates = fakeUpdates();
  await mount(updates);
  await act(async () => updates.publish("20261028100000"));
  await settle();
  await act(async () => button("Later")?.click());
  // The toast leaves on the toaster's own timers.
  await vi.waitFor(() => expect(button("Reload")).toBeUndefined());
  await act(async () => updates.publish("20261028110000"));
  await vi.waitFor(() => expect(button("Reload")).toBeDefined());
});
