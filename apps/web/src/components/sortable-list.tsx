/**
 * Krypton fork: reorderable lists that work with a mouse, a finger and the keyboard.
 *
 * Native HTML drag and drop never fires on touch screens, so lists sort with pointer events: a
 * finger drags from the row's handle only (the page still scrolls and rows still open on tap),
 * a mouse from anywhere on the row. The rows stay in place in the DOM while they move by
 * transform, so the list only re-renders once the drop is saved.
 */
import { useLingui } from "@lingui/react/macro";
import { GripVertical } from "lucide-react";
import type { CSSProperties, HTMLAttributes, KeyboardEvent, PointerEvent, ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** How far a pointer moves before a press becomes a drag, so clicks still click. */
const DRAG_THRESHOLD_PX = 4;
/** Within this distance of the scroll container's edge the list scrolls while dragging. */
const AUTO_SCROLL_EDGE_PX = 56;
const AUTO_SCROLL_MAX_STEP_PX = 14;
/** If the saved order never arrives, the rows settle back after this long. */
const SETTLE_TIMEOUT_MS = 800;
const NO_DRAG = "input, textarea, select, [contenteditable], [data-no-drag]";

type Drag = {
  id: string;
  from: number;
  to: number;
  /** "keyboard" drags move one row per arrow key and have no pointer offset. */
  mode: "pointer" | "keyboard";
  /** The dragged row's offset from its place, in px. */
  offset: number;
};

type Measure = { tops: number[]; heights: number[]; gap: number };

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

/** The nearest ancestor that scrolls vertically, or the page. */
export function scrollParent(element: HTMLElement | null): HTMLElement {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight)
      return node;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** The part of the screen a scroll container shows: the whole viewport for the page itself. */
export function scrollViewport(scroller: HTMLElement) {
  const page = scroller === document.scrollingElement || scroller === document.documentElement;
  return page ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
}

/** Each row's offset in the order a drop would make, from their measured places. */
function offsets(measure: Measure, from: number, to: number) {
  const { tops, heights, gap } = measure;
  const order = moveItem(
    heights.map((_, index) => index),
    from,
    to,
  );
  const result = new Array<number>(heights.length).fill(0);
  let top = tops[0] ?? 0;
  for (const index of order) {
    result[index] = top - (tops[index] ?? 0);
    top += (heights[index] ?? 0) + gap;
  }
  return result;
}

export function useSortableList({
  ids,
  onMove,
  label,
  disabled = false,
  clampTarget,
}: {
  /** The rows' ids in their saved order. */
  ids: readonly string[];
  /** Saves a drop: the row at `from` now goes to `to`. */
  onMove: (from: number, to: number, id: string) => void;
  /** A row's name for screen readers, such as "OpenAI". */
  label: (id: string) => string;
  disabled?: boolean;
  /** Limits where a row may go, such as never below a row that must stay last. */
  clampTarget?: (id: string, to: number) => number;
}) {
  const { t } = useLingui();
  const listRef = useRef<HTMLElement | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [settling, setSettling] = useState<Drag | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const measure = useRef<Measure | null>(null);
  const latest = useRef({ ids, onMove, clampTarget, drag });
  latest.current = { ids, onMove, clampTarget, drag };
  const enabled = ids.length > 1 && !disabled;
  const shown = drag ?? settling;

  const position = (index: number) => {
    const place = index + 1;
    const total = latest.current.ids.length;
    return t`Moved to position ${place} of ${total}`;
  };
  const clamp = (id: string, to: number) => {
    const { ids: current, clampTarget: limit } = latest.current;
    const bounded = Math.min(Math.max(to, 0), current.length - 1);
    return limit ? Math.min(Math.max(limit(id, bounded), 0), current.length - 1) : bounded;
  };

  const rowElement = (id: string) =>
    [...(listRef.current?.querySelectorAll<HTMLElement>("[data-sort-id]") ?? [])].find(
      (row) => row.dataset.sortId === id,
    );
  const measureRows = () => {
    const rows = latest.current.ids.map((id) => rowElement(id));
    const rects = rows.map((row) => row?.getBoundingClientRect());
    const tops = rects.map((rect) => rect?.top ?? 0);
    const heights = rects.map((rect) => rect?.height ?? 0);
    const gap =
      rects.length > 1 && rects[0] && rects[1] ? Math.max(0, rects[1].top - rects[0].bottom) : 0;
    measure.current = { tops, heights, gap };
  };

  // A saved drop re-renders the rows in their new order; drop the offsets in the same frame.
  const idsKey = ids.join("\u0000");
  // A row dropped from the keyboard keeps focus on its handle once the list re-renders.
  const refocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    // The list changed under a drag (such as a refetch): its indexes are stale, so cancel it.
    if (latest.current.drag) finish(false);
    setSettling(null);
    const id = refocus.current;
    refocus.current = null;
    if (id) rowElement(id)?.querySelector<HTMLElement>("[data-sort-handle]")?.focus();
  }, [idsKey]);
  useEffect(() => {
    if (!settling) return;
    const timer = window.setTimeout(() => setSettling(null), SETTLE_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [settling]);

  const finish = (commit: boolean) => {
    const current = latest.current.drag;
    latest.current.drag = null;
    setDrag(null);
    if (!current) return;
    if (!commit || current.from === current.to) {
      setAnnouncement(commit ? position(current.from) : t`Reorder cancelled`);
      return;
    }
    if (current.mode === "keyboard") refocus.current = current.id;
    setSettling(current);
    setAnnouncement(position(current.to));
    latest.current.onMove(current.from, current.to, current.id);
  };

  /** Starts watching a press; it becomes a drag once the pointer moves past the threshold. */
  const press = (event: PointerEvent<HTMLElement>, id: string) => {
    if (!enabled || event.button !== 0 || latest.current.drag) return;
    const from = latest.current.ids.indexOf(id);
    if (from < 0) return;
    const target = event.currentTarget;
    const pointerId = event.pointerId;
    const startY = event.clientY;
    const scroller = scrollParent(listRef.current);
    const startScroll = scroller.scrollTop;
    let lastY = startY;
    let started = false;
    let frame = 0;
    const root = document.documentElement;

    const update = () => {
      const rows = measure.current;
      if (!rows) return;
      const offset = lastY - startY + (scroller.scrollTop - startScroll);
      const center = (rows.tops[from] ?? 0) + (rows.heights[from] ?? 0) / 2 + offset;
      let to = 0;
      rows.tops.forEach((top, index) => {
        if (index !== from && top + (rows.heights[index] ?? 0) / 2 < center) to += 1;
      });
      to = clamp(id, to);
      const current = latest.current.drag;
      if (!current || (current.to === to && current.offset === offset)) return;
      const next = { ...current, to, offset };
      latest.current.drag = next;
      setDrag(next);
    };
    // Near the scroll container's edge the list scrolls, faster the closer the pointer is.
    const autoScroll = () => {
      const rect = scrollViewport(scroller);
      const above = rect.top + AUTO_SCROLL_EDGE_PX - lastY;
      const below = lastY - (rect.bottom - AUTO_SCROLL_EDGE_PX);
      const step =
        above > 0
          ? -Math.ceil((above / AUTO_SCROLL_EDGE_PX) * AUTO_SCROLL_MAX_STEP_PX)
          : below > 0
            ? Math.ceil((below / AUTO_SCROLL_EDGE_PX) * AUTO_SCROLL_MAX_STEP_PX)
            : 0;
      if (step) {
        scroller.scrollTop += step;
        update();
      }
      frame = requestAnimationFrame(autoScroll);
    };
    const begin = () => {
      started = true;
      measureRows();
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // The pointer may already be gone; the window listeners still end the drag.
      }
      // No text selection or I-beam while a row follows the pointer.
      root.style.userSelect = "none";
      root.style.cursor = "grabbing";
      const next: Drag = { id, from, to: from, mode: "pointer", offset: 0 };
      latest.current.drag = next;
      setDrag(next);
      setAnnouncement("");
      frame = requestAnimationFrame(autoScroll);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      root.style.userSelect = "";
      root.style.cursor = "";
    };
    const move = (moved: globalThis.PointerEvent) => {
      if (moved.pointerId !== pointerId) return;
      lastY = moved.clientY;
      if (!started) {
        if (Math.abs(lastY - startY) < DRAG_THRESHOLD_PX) return;
        begin();
      }
      moved.preventDefault();
      update();
    };
    const up = (released: globalThis.PointerEvent) => {
      if (released.pointerId !== pointerId) return;
      stop();
      if (!started) return;
      // The press that ended a drag is not also a click on the row's button.
      const swallow = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      finish(true);
    };
    const cancel = (cancelled: globalThis.PointerEvent) => {
      if (cancelled.pointerId !== pointerId) return;
      stop();
      if (started) finish(false);
    };
    const key = (pressed: globalThis.KeyboardEvent) => {
      if (pressed.key !== "Escape" || !started) return;
      pressed.preventDefault();
      pressed.stopPropagation();
      stop();
      finish(false);
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };

  const keyDown = (event: KeyboardEvent<HTMLElement>, id: string) => {
    if (!enabled) return;
    const current = latest.current.drag;
    const name = label(id);
    if (!current) {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      const from = ids.indexOf(id);
      const place = from + 1;
      const total = ids.length;
      measureRows();
      const next: Drag = { id, from, to: from, mode: "keyboard", offset: 0 };
      latest.current.drag = next;
      setDrag(next);
      setAnnouncement(
        t`Picked up ${name}, position ${place} of ${total}. Use the arrow keys to move, Space to drop, Escape to cancel.`,
      );
      return;
    }
    if (current.id !== id || current.mode !== "keyboard") return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const to = clamp(id, current.to + (event.key === "ArrowUp" ? -1 : 1));
      if (to === current.to) return;
      const next = { ...current, to };
      latest.current.drag = next;
      setDrag(next);
      setAnnouncement(position(to));
    } else if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  };

  const shift = shown && measure.current ? offsets(measure.current, shown.from, shown.to) : null;
  const animate = !prefersReducedMotion();
  /** The order a drop would make right now, so row numbers can follow the drag. */
  const previewOrder = shown ? moveItem(ids, shown.from, shown.to) : [...ids];

  /** Props for each row: its id for measuring, its offset, and mouse dragging from anywhere. */
  const itemProps = (id: string): HTMLAttributes<HTMLElement> & { "data-sort-id": string } => {
    const index = ids.indexOf(id);
    const lifted = drag?.id === id;
    const pointerLifted = lifted && drag?.mode === "pointer";
    const y = !shift ? 0 : pointerLifted ? drag.offset : (shift[index] ?? 0);
    const style: CSSProperties = shift
      ? {
          transform:
            y || lifted
              ? `translate3d(0, ${y}px, 0)${lifted && animate ? " scale(1.02)" : ""}`
              : undefined,
          transition: !animate || pointerLifted || !drag ? "none" : "transform 160ms ease",
          position: lifted ? "relative" : undefined,
          // Above every other row's handle (z-10), which would otherwise show through.
          zIndex: lifted ? 20 : undefined,
        }
      : {};
    return {
      "data-sort-id": id,
      ...(lifted ? { "data-sorting": "true" } : {}),
      style,
      // Links and images in the row would start the browser's own drag instead.
      onDragStart: (event) => event.preventDefault(),
      onPointerDown: (event) => {
        if (event.pointerType === "touch") return;
        if ((event.target as Element).closest(NO_DRAG)) return;
        press(event, id);
      },
    } as HTMLAttributes<HTMLElement> & { "data-sort-id": string };
  };

  /** Props for a row's handle: the only place a finger starts a drag; keyboard sorting too. */
  const handleProps = (id: string) => {
    const name = label(id);
    return {
      "aria-label": t`Drag to reorder ${name}`,
      "aria-pressed": drag?.id === id && drag.mode === "keyboard" ? true : undefined,
      disabled: !enabled,
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        // Mouse presses reach the row's own handler.
        if (event.pointerType !== "touch") return;
        event.stopPropagation();
        press(event, id);
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => keyDown(event, id),
      onBlur: () => {
        if (latest.current.drag?.mode === "keyboard") finish(false);
      },
    };
  };

  return {
    listRef,
    itemProps,
    handleProps,
    previewOrder,
    draggingId: drag?.id ?? null,
    enabled,
    /** A polite live region announcing moves; render it once near the list. */
    liveRegion: (
      <span className="sr-only" aria-live="polite" data-testid="sortable-announcement">
        {announcement}
      </span>
    ),
  };
}

/**
 * A row's drag handle: a small grip with a finger-sized hit area on touch screens. It sits on
 * the row's leading side (the right in Hebrew and Arabic) through the row's own flex order.
 */
export function SortHandle({
  hidden = false,
  className = "",
  ...props
}: ReturnType<ReturnType<typeof useSortableList>["handleProps"]> & {
  hidden?: boolean;
  className?: string;
}): ReactNode {
  if (hidden) return null;
  return (
    <button
      type="button"
      data-sort-handle
      {...props}
      className={`relative z-10 grid h-7 w-5 shrink-0 cursor-grab touch-none select-none place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing aria-pressed:bg-accent aria-pressed:text-foreground disabled:invisible pointer-coarse:-mx-2.5 pointer-coarse:h-10 pointer-coarse:w-10 ${className}`}
    >
      <GripVertical aria-hidden className="size-3.5" />
    </button>
  );
}
