// Krypton fork, October 2026: the Memories page counts, lists, searches, adds, edits and forgets.
// @vitest-environment jsdom

import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const browse = vi.hoisted(() => ({
  counts: vi.fn(),
  list: vi.fn(),
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("../lib/query/rpc", () => ({ rpc: { memory: { browse } } }));
vi.mock("../lib/locale/relative-time", () => ({ formatRelativeTime: () => "1h ago" }));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce(
      (text, part, index) => text + part + (index < values.length ? values[index] : ""),
      "",
    );
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("@krypton/ui-web", () => ({
  Button: (props: ComponentProps<"button">) => <button {...props} />,
  Input: (props: ComponentProps<"input">) => <input {...props} />,
  NativeSelect: (props: ComponentProps<"select">) => <select {...props} />,
  NativeSelectOption: (props: ComponentProps<"option">) => <option {...props} />,
  Skeleton: () => <div data-testid="skeleton" />,
  Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
}));

import { MemoryBrowser } from "./MemoryBrowser";

const COUNTS = {
  available: true,
  canOpenShared: true,
  shared: 7,
  bots: [
    { botId: "bot-a", name: "Chief", count: 3 },
    { botId: "bot-b", name: "Writer", count: null },
  ],
};
const PAGE = {
  entries: [{ id: "m-1", memory: "Deploys on Thursday.", updatedAt: "2026-10-06T00:00:00Z" }],
  page: 1,
  totalPages: 1,
  total: 3,
};
const BOT_A = { kind: "bot", botId: "bot-a" };

let container: HTMLDivElement;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<MemoryBrowser />));
  await flush();
  return root;
}

function button(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find(
    (element) => element.textContent === text,
  );
  if (!found) throw new Error(`No button ${text}`);
  return found;
}

async function click(element: HTMLElement) {
  await act(async () => element.click());
  await flush();
}

async function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = Object.getPrototypeOf(element);
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  for (const fn of Object.values(browse)) fn.mockReset();
  browse.counts.mockResolvedValue(COUNTS);
  browse.list.mockResolvedValue(PAGE);
  browse.add.mockResolvedValue({ ok: true });
  browse.update.mockResolvedValue({ ok: true });
  browse.remove.mockResolvedValue({ ok: true });
});

afterEach(() => {
  container.remove();
  vi.unstubAllGlobals();
});

it("shows counts per bot and opens the first bot's memories", async () => {
  await mount();

  const options = [...container.querySelectorAll("option")].map((option) => option.textContent);
  expect(options).toEqual(["Shared (7)", "Chief (3)", "Writer (—)"]);
  expect(container.querySelector("select")?.value).toBe("bot-a");
  expect(browse.list).toHaveBeenCalledWith({ target: BOT_A, page: 1 });
  expect(container.textContent).toContain("Deploys on Thursday.");
});

it("asks before forgetting, then forgets and refreshes the list and its count", async () => {
  await mount();
  browse.list.mockResolvedValue({ ...PAGE, entries: [], total: 2 });
  await click(button("Forget"));
  expect(container.textContent).toContain("Forget this memory? Bots stop recalling it.");
  expect(browse.remove).not.toHaveBeenCalled();

  await click(button("Forget"));

  expect(browse.remove).toHaveBeenCalledWith({ target: BOT_A, id: "m-1" });
  expect(browse.list).toHaveBeenCalledTimes(2);
  expect(browse.counts).toHaveBeenCalledTimes(1);
  expect(container.querySelector("option[value=bot-a]")?.textContent).toBe("Chief (2)");
  expect(container.textContent).toContain("Nothing remembered yet");
});

it("edits a memory in place", async () => {
  await mount();
  await click(button("Edit"));
  const editor = container.querySelector<HTMLTextAreaElement>("textarea[aria-label=Memory]");
  if (!editor) throw new Error("No editor");
  await type(editor, "Deploys on Monday.");
  await click(button("Save"));

  expect(browse.update).toHaveBeenCalledWith({
    target: BOT_A,
    id: "m-1",
    content: "Deploys on Monday.",
  });
});

it("searches the selected memory and clears the search", async () => {
  await mount();
  const search = container.querySelector<HTMLInputElement>("input[type=search]");
  if (!search) throw new Error("No search");
  await type(search, "deploys");
  await act(async () => search.form?.requestSubmit());
  await flush();

  expect(browse.list).toHaveBeenLastCalledWith({ target: BOT_A, page: 1, query: "deploys" });
  await click(button("Clear"));
  expect(browse.list).toHaveBeenLastCalledWith({ target: BOT_A, page: 1 });
});

it("adds a memory to the selected target and empties the box", async () => {
  await mount();
  const select = container.querySelector("select");
  if (!select) throw new Error("No select");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(
      select,
      "shared",
    );
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await flush();
  const box = container.querySelector<HTMLTextAreaElement>("textarea[aria-label='Add a memory']");
  if (!box) throw new Error("No add box");
  await type(box, "Office closes at 6.");
  await click(button("Add"));

  expect(browse.add).toHaveBeenCalledWith({
    target: { kind: "shared" },
    content: "Office closes at 6.",
  });
  expect(box.value).toBe("");
});

it("shows why a change failed", async () => {
  browse.remove.mockRejectedValue(new Error("Supermemory forget failed: 500"));
  await mount();
  await click(button("Forget"));
  await click(button("Forget"));

  expect(container.querySelector("[role=alert]")?.textContent).toBe(
    "Could not forget the memory: Supermemory forget failed: 500",
  );
});

it("renders nothing when the provider cannot list memories", async () => {
  browse.counts.mockResolvedValue({ ...COUNTS, available: false });
  await mount();

  expect(container.textContent).toBe("");
  expect(browse.list).not.toHaveBeenCalled();
});

it("shows the same memories as a graph and back to the list to edit", async () => {
  browse.list.mockResolvedValue({
    ...PAGE,
    entries: [
      { id: "m-1", memory: "Deploys on Thursday after review." },
      { id: "m-2", memory: "Review pull requests before deploys." },
    ],
  });
  await mount();

  await click(container.querySelector<HTMLButtonElement>('[data-testid="memory-view-graph"]')!);
  const graph = container.querySelector('[data-testid="memory-graph"]')!;
  expect(graph.querySelector("svg")?.getAttribute("aria-label")).toBe("Memory graph of Chief");
  const nodes = [...graph.querySelectorAll<SVGGElement>('g[role="button"]')];
  expect(nodes.map((node) => node.getAttribute("aria-label"))).toEqual([
    "Deploys on Thursday after review.",
    "Review pull requests before deploys.",
  ]);
  expect(container.querySelector("ul")).toBeNull();

  await act(async () => {
    nodes[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(container.querySelector('[data-testid="memory-graph-detail"]')?.textContent).toContain(
    "Review pull requests before deploys.",
  );

  await click(button("Edit in the list"));
  expect(container.querySelector('[data-testid="memory-graph"]')).toBeNull();
  expect(container.textContent).toContain("Review pull requests before deploys.");
});
