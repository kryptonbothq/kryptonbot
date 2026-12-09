// @vitest-environment jsdom
import type { Bot } from "@krypton/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotMultiSelect } from "./BotMultiSelect";

vi.mock("@lingui/react/macro", () => ({
  Plural: ({ value }: { value: number }) => `${value} agents`,
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce((text, part, i) => text + (i ? String(values[i - 1]) : "") + part, ""),
  }),
}));

const bots = [
  { id: "b1", name: "Ada", title: "Research", color: "#f00" },
  { id: "b2", name: "Bo", title: "Writer", color: "#0f0" },
  { id: "b3", name: "Cy", title: "", color: "#00f" },
] as unknown as Bot[];

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  // cmdk scrolls the active row into view; jsdom has no layout.
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function render(value: string[], onChange = vi.fn()) {
  await act(async () =>
    root.render(<BotMultiSelect bots={bots} value={value} onChange={onChange} label="Agents" />),
  );
  return onChange;
}

const trigger = () => host.querySelector<HTMLButtonElement>('[data-testid="bot-multi-select"]')!;
const option = (id: string) =>
  document.querySelector<HTMLElement>(`[data-testid="bot-option-${id}"]`);
const byText = (label: string) =>
  [...document.querySelectorAll("button")].find((node) => node.textContent === label);

it("summarises the selection on the button", async () => {
  await render([]);
  expect(trigger().textContent).toContain("No agents");
  await render(["b1", "b2"]);
  expect(trigger().textContent).toContain("2 agents");
  await render(["b1", "b2", "b3"]);
  expect(trigger().textContent).toContain("All agents");
});

it("toggles bots, filters by name or title, and selects all or none", async () => {
  const onChange = await render(["b1"]);
  await act(async () => trigger().click());
  await vi.waitFor(() => expect(option("b2")).not.toBeNull());
  expect(option("b1")?.getAttribute("aria-checked")).toBe("true");
  expect(option("b2")?.getAttribute("aria-checked")).toBe("false");

  await act(async () => option("b2")!.click());
  expect(onChange).toHaveBeenLastCalledWith(["b1", "b2"]);
  await act(async () => option("b1")!.click());
  expect(onChange).toHaveBeenLastCalledWith([]);

  await act(async () => byText("Select all")!.click());
  expect(onChange).toHaveBeenLastCalledWith(["b1", "b2", "b3"]);
  await act(async () => byText("Clear")!.click());
  expect(onChange).toHaveBeenLastCalledWith([]);

  const search = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setValue.call(search, "writ");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(option("b2")).not.toBeNull();
  expect(option("b1")).toBeNull();
});
