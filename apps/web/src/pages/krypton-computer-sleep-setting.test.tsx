// Krypton fork, October 2026: Settings, Computer, "Sleep when idle": states and switching.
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
import { KryptonComputerSleepSetting } from "./krypton-computer-sleep-setting";

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

function reply(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

async function render(sandboxProvider = "docker") {
  await act(async () => {
    root.render(<KryptonComputerSleepSetting sandboxProvider={sandboxProvider} />);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const toggle = () =>
  container.querySelector<HTMLButtonElement>('[data-testid="krypton-computer-sleep-toggle"]');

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

it("shows the switch on with the minutes and switches it off", async () => {
  fetchMock.mockImplementationOnce(() =>
    reply({ enabled: true, idleMinutes: 15, locked: null, canManage: true }),
  );
  await render();
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  expect(container.textContent).toContain("Sleeps after 15 minutes without use");
  fetchMock.mockImplementationOnce(() =>
    reply({ enabled: false, idleMinutes: 15, locked: null, canManage: true }),
  );
  await act(async () => toggle()?.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
  expect(init.method).toBe("PUT");
  expect(init.body).toBe(JSON.stringify({ enabled: false }));
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  expect(container.textContent).toContain("Always awake");
});

it("shows Free locked with the plans that include it", async () => {
  fetchMock.mockImplementationOnce(() =>
    reply({ enabled: false, idleMinutes: 0, locked: "plan", canManage: false }),
  );
  await render();
  expect(toggle()?.disabled).toBe(true);
  expect(container.textContent).toContain("Included in Pro and Max");
});

it("names an administrator's setting and a member who is not the owner", async () => {
  fetchMock.mockImplementationOnce(() =>
    reply({ enabled: true, idleMinutes: 60, locked: "admin", canManage: false }),
  );
  await render();
  expect(toggle()?.disabled).toBe(true);
  expect(container.textContent).toContain("Set by an administrator");
});

it("puts the switch back when saving fails", async () => {
  fetchMock.mockImplementationOnce(() =>
    reply({ enabled: true, idleMinutes: 15, locked: null, canManage: true }),
  );
  await render();
  fetchMock.mockImplementationOnce(() => reply({ error: "x" }, 503));
  await act(async () => toggle()?.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  expect(container.textContent).toContain("Could not save. Try again.");
});

it("shows nothing for an older server or without server computers", async () => {
  fetchMock.mockImplementationOnce(() => reply({ error: "Not found" }, 404));
  await render();
  expect(container.textContent).toBe("");
  await render("none");
  expect(container.textContent).toBe("");
  await render("desktop");
  expect(container.textContent).toBe("");
});
