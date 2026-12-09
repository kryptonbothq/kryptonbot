// Krypton, 2026-11-12: Settings, Computer, "Protect the computer's browser and screen".
// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@krypton/ui-web", () => ({
  Label: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Switch: ({
    checked,
    onCheckedChange,
    ...props
  }: Omit<ComponentProps<"button">, "onChange"> & {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
  }) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      {...props}
    />
  ),
}));

import { queryClient } from "../lib/query/query";
import { KryptonComputerProtectionSetting } from "./krypton-computer-protection-setting";

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

function reply(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

async function render(sandboxProvider = "docker") {
  await act(async () => {
    root.render(<KryptonComputerProtectionSetting sandboxProvider={sandboxProvider} />);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const toggle = () =>
  container.querySelector<HTMLButtonElement>('[data-testid="krypton-computer-protection-toggle"]');

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  queryClient.clear();
  vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

it("shows the switch off by default and turns it on", async () => {
  fetchMock
    .mockImplementationOnce(() => reply({ enabled: false, canManage: true }))
    .mockImplementationOnce(() => reply({ enabled: true, canManage: true }));
  await render();
  expect(container.textContent).toContain("Protect the computer's browser and screen");
  expect(container.textContent).toContain("Off lets bots clean up stuck programs themselves.");
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  expect(toggle()?.disabled).toBe(false);
  await act(async () => toggle()?.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
  expect(url).toBe("/api/v1/krypton/computer-protection");
  expect(init.method).toBe("PUT");
  expect(init.body).toBe(JSON.stringify({ enabled: true }));
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
});

it("is read-only for a member who cannot manage it", async () => {
  fetchMock.mockImplementationOnce(() => reply({ enabled: true, canManage: false }));
  await render();
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  expect(toggle()?.disabled).toBe(true);
  expect(container.textContent).toContain("Only the account owner or an admin can change this.");
});

it("rolls back and says so when saving fails", async () => {
  fetchMock
    .mockImplementationOnce(() => reply({ enabled: false, canManage: true }))
    .mockImplementationOnce(() => reply({ error: "no" }, 503));
  await render();
  await act(async () => toggle()?.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Could not save. Try again.");
});

it("says when the setting cannot load, and hides on an older server", async () => {
  fetchMock.mockImplementationOnce(() => reply({ error: "down" }, 503));
  await render();
  expect(container.textContent).toContain("Computer settings are unavailable right now.");
  act(() => root.unmount());
  queryClient.clear();
  root = createRoot(container);
  fetchMock.mockImplementationOnce(() => reply({ error: "Not found" }, 404));
  await render();
  expect(container.textContent).toBe("");
});

it("shows nothing without a server computer", async () => {
  await render("desktop");
  expect(container.textContent).toBe("");
  expect(fetchMock).not.toHaveBeenCalled();
});
