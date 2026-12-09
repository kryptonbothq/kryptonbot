// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

import { moveItem, SortHandle, useSortableList } from "./sortable-list";

const ROW_HEIGHT = 50;

function List({ ids, onMove }: { ids: string[]; onMove: (from: number, to: number) => void }) {
  const sortable = useSortableList({ ids, onMove, label: (id) => id.toUpperCase() });
  return (
    <>
      {sortable.liveRegion}
      <ul
        ref={(element) => {
          sortable.listRef.current = element;
        }}
      >
        {ids.map((id) => (
          <li key={id} {...sortable.itemProps(id)} data-testid={id}>
            <SortHandle {...sortable.handleProps(id)} />
            <span data-testid="number">{sortable.previewOrder.indexOf(id) + 1}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let onMove: ReturnType<typeof vi.fn<(from: number, to: number) => void>>;

async function render(ids: string[]) {
  await act(async () => root.render(<List ids={ids} onMove={onMove} />));
  // jsdom has no layout: each row stands ROW_HEIGHT tall, one under the other.
  for (const [index, id] of ids.entries()) {
    const row = container.querySelector(`[data-testid="${id}"]`) as HTMLElement;
    row.getBoundingClientRect = () =>
      ({
        top: index * ROW_HEIGHT,
        bottom: (index + 1) * ROW_HEIGHT,
        height: ROW_HEIGHT,
      }) as DOMRect;
  }
}
const handle = (id: string) =>
  container.querySelector(`[data-testid="${id}"] [data-sort-handle]`) as HTMLButtonElement;
const numbers = () =>
  [...container.querySelectorAll('[data-testid="number"]')].map((node) => node.textContent);
const announced = () =>
  container.querySelector('[data-testid="sortable-announcement"]')?.textContent;

function pointer(type: string, target: EventTarget, y: number, pointerType = "touch") {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: y, button: 0 });
  Object.assign(event, { pointerId: 1, pointerType });
  return act(async () => {
    target.dispatchEvent(event);
  });
}
const key = (target: HTMLElement, value: string) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // A tall viewport keeps the rows away from the edges that scroll the page.
  vi.stubGlobal("innerHeight", 1000);
  document.documentElement.scrollTop = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  onMove = vi.fn<(from: number, to: number) => void>();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("useSortableList", () => {
  it("moves items", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
  });

  it("drags a row by its handle with a finger and saves the drop", async () => {
    await render(["a", "b", "c"]);
    expect(handle("a").getAttribute("aria-label")).toBe("Drag to reorder A");
    await pointer("pointerdown", handle("a"), 25);
    await pointer("pointermove", window, 60);
    await pointer("pointermove", window, 130);
    // The numbers follow the drag; the lifted row follows the finger.
    expect(numbers()).toEqual(["3", "1", "2"]);
    const lifted = container.querySelector('[data-testid="a"]') as HTMLElement;
    expect(lifted.style.transform).toContain("translate3d(0, 105px, 0)");
    expect(lifted.dataset.sorting).toBe("true");
    // The rows it passed slide up by one row height.
    expect((container.querySelector('[data-testid="b"]') as HTMLElement).style.transform).toBe(
      `translate3d(0, -${ROW_HEIGHT}px, 0)`,
    );
    expect(onMove).not.toHaveBeenCalled();
    await pointer("pointerup", window, 130);
    expect(onMove).toHaveBeenCalledWith(0, 2, "a");
    expect(announced()).toBe("Moved to position 3 of 3");
  });

  it("cancels a drag when the list changes under it", async () => {
    await render(["a", "b", "c"]);
    await pointer("pointerdown", handle("a"), 25);
    await pointer("pointermove", window, 130);
    await render(["c", "a", "b"]);
    expect(announced()).toBe("Reorder cancelled");
    await pointer("pointerup", window, 130);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("lifts the dragged row above every other row's handle", async () => {
    await render(["a", "b"]);
    await pointer("pointerdown", handle("a"), 25);
    await pointer("pointermove", window, 60);
    const lifted = container.querySelector('[data-testid="a"]') as HTMLElement;
    expect(Number(lifted.style.zIndex)).toBeGreaterThan(10);
    expect(handle("b").className.split(" ")).toContain("z-10");
    await pointer("pointerup", window, 60);
  });

  it("leaves a finger on the row itself to scroll and tap, not drag", async () => {
    await render(["a", "b"]);
    const row = container.querySelector('[data-testid="a"]') as HTMLElement;
    await pointer("pointerdown", row, 25);
    await pointer("pointermove", window, 100);
    await pointer("pointerup", window, 100);
    expect(numbers()).toEqual(["1", "2"]);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("drags with a mouse from anywhere on the row", async () => {
    await render(["a", "b"]);
    const row = container.querySelector('[data-testid="b"]') as HTMLElement;
    await pointer("pointerdown", row, 75, "mouse");
    await pointer("pointermove", window, 10, "mouse");
    await pointer("pointerup", window, 10, "mouse");
    expect(onMove).toHaveBeenCalledWith(1, 0, "b");
  });

  it("cancels a drag with Escape", async () => {
    await render(["a", "b", "c"]);
    await pointer("pointerdown", handle("a"), 25);
    await pointer("pointermove", window, 130);
    expect(numbers()).toEqual(["3", "1", "2"]);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(numbers()).toEqual(["1", "2", "3"]);
    await pointer("pointerup", window, 130);
    expect(onMove).not.toHaveBeenCalled();
    expect(announced()).toBe("Reorder cancelled");
  });

  it("sorts from the keyboard and announces each move", async () => {
    await render(["a", "b", "c"]);
    await key(handle("c"), "Enter");
    expect(handle("c").getAttribute("aria-pressed")).toBe("true");
    expect(announced()).toMatch(/^Picked up C, position 3 of 3\./);
    await key(handle("c"), "ArrowUp");
    expect(announced()).toBe("Moved to position 2 of 3");
    await key(handle("c"), "ArrowUp");
    await key(handle("c"), "ArrowUp");
    expect(numbers()).toEqual(["2", "3", "1"]);
    await key(handle("c"), " ");
    expect(onMove).toHaveBeenCalledWith(2, 0, "c");
    expect(announced()).toBe("Moved to position 1 of 3");
  });

  it("cancels a keyboard move with Escape", async () => {
    await render(["a", "b"]);
    await key(handle("a"), " ");
    await key(handle("a"), "ArrowDown");
    await key(handle("a"), "Escape");
    expect(numbers()).toEqual(["1", "2"]);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("has no usable handle for a single row", async () => {
    await render(["a"]);
    expect(handle("a").disabled).toBe(true);
    // Invisible, not removed, so the row numbers keep their place.
    expect(handle("a").className).toMatch(/disabled:invisible/);
    await pointer("pointerdown", handle("a"), 25);
    await pointer("pointermove", window, 100);
    await key(handle("a"), "Enter");
    expect(handle("a").getAttribute("aria-pressed")).toBeNull();
  });
});
