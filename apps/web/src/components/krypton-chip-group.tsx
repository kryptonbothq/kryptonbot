// Krypton fork, November 2026: the category chips of the Bot Marketplace and the onboarding Apps
// step as one radio group: one Tab stop, arrow keys (Home/End) move and pick, and the row scrolls
// sideways on narrow screens. The chosen chip is outlined, quieter than the page's main button.
// A row that runs past the edge fades out there, so it reads as "scroll for more"; one row at every
// width (a wrapped row made the sticky filter bar tall).
import type { KeyboardEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

export type Chip<T> = { id: T; label: string };

export function ChipGroup<T>({
  label,
  chips,
  value,
  onChange,
  className = "",
}: {
  label: string;
  chips: readonly Chip<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const node = row.current;
    if (!node) return;
    setMore(Math.abs(node.scrollLeft) + node.clientWidth < node.scrollWidth - 4);
  }, []);
  useEffect(() => {
    measure();
    const node = row.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [measure, chips.length]);
  const index = Math.max(
    0,
    chips.findIndex((chip) => chip.id === value),
  );
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const last = chips.length - 1;
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const back = rtl ? "ArrowRight" : "ArrowLeft";
    let next: number | null = null;
    if (event.key === forward || event.key === "ArrowDown") next = index === last ? 0 : index + 1;
    else if (event.key === back || event.key === "ArrowUp") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    if (next === null) return;
    event.preventDefault();
    const chip = chips[next];
    if (!chip) return;
    onChange(chip.id);
    const node = refs.current[next];
    node?.focus();
    node?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };
  return (
    <div
      ref={row}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      onScroll={measure}
      data-more={more ? "true" : undefined}
      className={`-mx-1 flex min-w-0 gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] data-[more=true]:ltr:[mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] data-[more=true]:rtl:[mask-image:linear-gradient(to_left,black_calc(100%-2.5rem),transparent)] ${className}`}
    >
      {chips.map((chip, position) => {
        const checked = position === index;
        return (
          // biome-ignore lint/a11y/useSemanticElements: WAI-ARIA radio pattern (roving tabindex, arrow keys) on styled chips.
          <button
            key={String(chip.id ?? "all")}
            ref={(node) => {
              refs.current[position] = node;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(chip.id)}
            className="h-7 shrink-0 rounded-full border border-border px-3 text-label text-muted-foreground outline-none transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-foreground aria-checked:bg-foreground/[0.07] aria-checked:font-medium aria-checked:text-foreground motion-reduce:transition-none"
          >
            {chip.label}
          </button>
        );
      })}
    </div>
  );
}
