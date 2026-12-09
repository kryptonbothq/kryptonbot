// @vitest-environment jsdom
import type { TouchEvent as ReactTouchEvent } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: String.raw }) }));

import { LONG_PRESS_MS, useRosterTouchDrag } from "./use-roster-touch-drag";

const calls = {
  onStart: vi.fn(),
  onOver: vi.fn(),
  onDrop: vi.fn(),
  onCancel: vi.fn(),
};
let start: (event: ReactTouchEvent<HTMLElement>, botId: string) => void;
function Probe() {
  start = useRosterTouchDrag(calls);
  return null;
}

let row: HTMLElement;
let target: HTMLElement;
const touchAt = (x: number, y: number) => ({ clientX: x, clientY: y });
function press(x: number, y: number) {
  start(
    { touches: [touchAt(x, y)], currentTarget: row } as unknown as ReactTouchEvent<HTMLElement>,
    "bot-1",
  );
}
function moveTo(x: number, y: number) {
  const event = new Event("touchmove", { cancelable: true });
  Object.assign(event, { touches: [touchAt(x, y)] });
  window.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("innerHeight", 1000);
  row = document.createElement("button");
  target = document.createElement("div");
  target.dataset.rosterDropKey = "row:bot:bot-2";
  document.body.append(row, target);
  // jsdom has no layout: whatever lies under the finger is the drop target.
  document.elementFromPoint = () => target;
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  for (const call of Object.values(calls)) call.mockReset();
});
afterEach(() => {
  row.remove();
  target.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useRosterTouchDrag", () => {
  it("picks a bot up after a held press and drops it where the finger lifts", () => {
    press(10, 10);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(calls.onStart).toHaveBeenCalledWith("bot-1");
    const moved = moveTo(10, 80);
    // Picked up: the page does not scroll under the finger.
    expect(moved.defaultPrevented).toBe(true);
    expect(calls.onOver).toHaveBeenCalledWith("row:bot:bot-2");
    // The row rides 12px above the finger (jsdom rows sit at 0), so the target stays in view.
    expect(row.style.transform).toContain("translate3d(0, 68px, 0)");
    window.dispatchEvent(new Event("touchend"));
    expect(calls.onDrop).toHaveBeenCalledWith("row:bot:bot-2");
    expect(row.style.transform).toBe("");
  });

  it("lets a quick swipe scroll and never picks the bot up", () => {
    press(10, 10);
    const moved = moveTo(10, 60);
    expect(moved.defaultPrevented).toBe(false);
    vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    expect(calls.onStart).not.toHaveBeenCalled();
  });

  it("gives way to the row menu when the finger holds still", () => {
    press(10, 10);
    vi.advanceTimersByTime(600);
    expect(calls.onStart).toHaveBeenCalled();
    expect(calls.onCancel).toHaveBeenCalled();
    moveTo(10, 80);
    window.dispatchEvent(new Event("touchend"));
    expect(calls.onDrop).not.toHaveBeenCalled();
  });

  it("starts no drag on a small diagonal move the row menu would still open after", () => {
    press(10, 10);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    // 8px each way: under the menu's 10px per-axis cancel, so not a drag either.
    moveTo(18, 18);
    vi.advanceTimersByTime(600);
    expect(calls.onCancel).toHaveBeenCalled();
    window.dispatchEvent(new Event("touchend"));
    expect(calls.onDrop).not.toHaveBeenCalled();
  });

  it("swallows the drop's click but not a new tap's", () => {
    press(10, 10);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    moveTo(10, 80);
    window.dispatchEvent(new Event("touchend"));
    expect(calls.onDrop).toHaveBeenCalled();
    window.dispatchEvent(new Event("touchstart"));
    const tap = new MouseEvent("click", { cancelable: true });
    window.dispatchEvent(tap);
    expect(tap.defaultPrevented).toBe(false);
  });
});
