/**
 * Krypton fork: drag a bot in the roster with a finger. Native drag and drop never fires on
 * touch screens, so a press held for LONG_PRESS_MS picks the bot up and moving the finger drags
 * it; the same drop targets the mouse uses then take it. A quick swipe still scrolls, a tap still
 * opens the chat, and holding still past the menu's own long press opens the row's menu instead.
 */
import type { TouchEvent } from "react";
import { useRef } from "react";
import { scrollParent, scrollViewport } from "../../components/sortable-list";

export const LONG_PRESS_MS = 300;
/** The row menu opens on a 500ms press; an unmoved pick-up gives way to it just before. */
const MENU_PRESS_MS = 480;
/** Moving further than this before the pick-up is a scroll; after it, a drag (as the menu's). */
const MOVE_SLOP_PX = 10;
/** The lifted row's bottom edge sits this far above the finger. */
const LIFT_GAP_PX = 12;
const AUTO_SCROLL_EDGE_PX = 56;
const AUTO_SCROLL_MAX_STEP_PX = 12;

export function rosterDropKeyAt(x: number, y: number) {
  const hit = document.elementFromPoint(x, y);
  return hit?.closest<HTMLElement>("[data-roster-drop-key]")?.dataset.rosterDropKey ?? null;
}

export function useRosterTouchDrag(callbacks: {
  onStart: (botId: string) => void;
  onOver: (key: string | null) => void;
  onDrop: (key: string | null) => void;
  onCancel: () => void;
}) {
  const latest = useRef(callbacks);
  latest.current = callbacks;
  return (event: TouchEvent<HTMLElement>, botId: string) => {
    const touch = event.touches[0];
    if (event.touches.length !== 1 || !touch) return;
    const row = event.currentTarget;
    const startX = touch.clientX;
    const startY = touch.clientY;
    const scroller = scrollParent(row);
    const startScroll = scroller.scrollTop;
    const startBottom = row.getBoundingClientRect().bottom;
    let lastX = startX;
    let lastY = startY;
    let armed = false;
    let dragging = false;
    let frame = 0;

    const follow = () => {
      // The row rides just above the finger, so the drop target under it stays visible, and
      // follows it without re-rendering the sidebar on every move.
      const offset = lastY - LIFT_GAP_PX - startBottom + (scroller.scrollTop - startScroll);
      row.style.transform = `translate3d(0, ${offset}px, 0) scale(1.03)`;
      latest.current.onOver(rosterDropKeyAt(lastX, lastY));
    };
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
        follow();
      }
      frame = requestAnimationFrame(autoScroll);
    };
    const arm = window.setTimeout(() => {
      armed = true;
      row.dataset.rosterLifted = "true";
      latest.current.onStart(botId);
    }, LONG_PRESS_MS);
    // Still unmoved when the menu's press comes: the menu wins.
    const yieldToMenu = window.setTimeout(() => {
      if (!dragging) cleanup(true);
    }, MENU_PRESS_MS);

    function cleanup(cancel: boolean) {
      window.clearTimeout(arm);
      window.clearTimeout(yieldToMenu);
      cancelAnimationFrame(frame);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", abort);
      row.style.transform = "";
      row.style.pointerEvents = "";
      delete row.dataset.rosterLifted;
      if (cancel && armed) latest.current.onCancel();
      armed = false;
    }
    function move(moved: globalThis.TouchEvent) {
      const point = moved.touches[0];
      if (!point) return;
      lastX = point.clientX;
      lastY = point.clientY;
      // Per axis, as the menu measures it: once a drag starts, the menu's long press is cancelled too.
      const far = Math.max(Math.abs(lastX - startX), Math.abs(lastY - startY)) > MOVE_SLOP_PX;
      if (!armed) {
        if (far) cleanup(false);
        return;
      }
      // Picked up: the page must not scroll under the finger.
      if (moved.cancelable) moved.preventDefault();
      if (!dragging) {
        if (!far) return;
        dragging = true;
        window.clearTimeout(yieldToMenu);
        // The row under the finger would hide the drop target from hit testing.
        row.style.pointerEvents = "none";
        frame = requestAnimationFrame(autoScroll);
      }
      follow();
    }
    function end() {
      const dropped = dragging;
      const key = dropped ? rosterDropKeyAt(lastX, lastY) : null;
      cleanup(!dropped);
      if (!dropped) return;
      // The lifted finger is not also a tap on the row.
      const swallow = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      const release = () => window.removeEventListener("click", swallow, true);
      window.addEventListener("click", swallow, { capture: true, once: true });
      // A new touch is a real tap: never swallow its click.
      window.addEventListener("touchstart", release, { capture: true, once: true });
      window.setTimeout(release, 400);
      latest.current.onDrop(key);
    }
    function abort() {
      cleanup(true);
    }
    window.addEventListener("touchmove", move, { passive: false });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", abort);
  };
}
