// Krypton fork, November 2026: the Integrations header's connected chip.
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectedAppsChip } from "./connected-apps-chip";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) =>
    (value === 1 ? one : other).replace("#", String(value)),
}));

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

const marks = [
  { key: "gmail", name: "Gmail", logo: "https://example.test/gmail.svg" },
  { key: "notion", name: "Notion", logo: "https://example.test/notion.svg" },
  { key: "srv", name: "Supermemory", logo: null },
];

it("shows real icons, the count and a manage label, with no letter fallback", async () => {
  const onClick = vi.fn();
  await act(async () =>
    root.render(<ConnectedAppsChip count={4} marks={marks} onClick={onClick} />),
  );
  const chip = host.querySelector<HTMLButtonElement>('[data-testid="connected-apps-chip"]')!;
  expect(chip.getAttribute("aria-label")).toBe("4 connected apps, manage");
  expect(chip.textContent).toBe("4 connected");
  const tiles = chip.querySelectorAll('[data-testid="connected-chip-mark"]');
  expect(tiles).toHaveLength(3);
  expect([...chip.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
    "https://example.test/gmail.svg",
    "https://example.test/notion.svg",
  ]);
  // The app without artwork gets the neutral plug glyph, not "S".
  expect(tiles[2]?.querySelector("svg")).not.toBeNull();
  expect(tiles[2]?.textContent).toBe("");
  await act(async () => chip.click());
  expect(onClick).toHaveBeenCalledOnce();
});

it("falls back to the plug glyph when artwork fails to load", async () => {
  await act(async () =>
    root.render(<ConnectedAppsChip count={1} marks={marks.slice(0, 1)} onClick={() => {}} />),
  );
  const tile = host.querySelector('[data-testid="connected-chip-mark"]')!;
  await act(async () => tile.querySelector("img")!.dispatchEvent(new Event("error")));
  expect(tile.querySelector("img")).toBeNull();
  expect(tile.querySelector("svg")).not.toBeNull();
  expect(tile.textContent).toBe("");
});

it("renders nothing with no connected apps", async () => {
  await act(async () => root.render(<ConnectedAppsChip count={0} marks={[]} onClick={() => {}} />));
  expect(host.querySelector('[data-testid="connected-apps-chip"]')).toBeNull();
});
