// Krypton fork, October 2026: Krypton brand mark and wordmark, ported from krypton.bot.
import type { CSSProperties } from "react";

type MarkProps = {
  className?: string;
  /** Eyes scan and blink (styles.css). Off renders the static mark. */
  animated?: boolean;
  /** Busy: faster scan and a glow pulse. */
  active?: boolean;
  title?: string;
};

/** Krypton mark: a square-cut kryptonite diamond with two eyes. Pure SVG. */
export function KryptonMark({
  className = "size-6",
  animated = true,
  active = false,
  title,
}: MarkProps) {
  return (
    <svg
      viewBox="0 0 40 40"
      className={`krypton-mark ${animated ? "krypton-animated" : ""} ${active ? "krypton-active" : ""} ${className}`}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      <path d="M20 1 39 20 20 39 1 20Z" fill="var(--krypton-brand)" />
      <path d="M20 1 39 20H1Z" fill="#fff" opacity=".28" />
      <path d="M20 20h19L20 39Z" fill="#000" opacity=".18" />
      <g className="krypton-eyes">
        <rect className="krypton-eye" x="12.5" y="17" width="4" height="6" rx="1" fill="#0a0c08" />
        <rect className="krypton-eye" x="23.5" y="17" width="4" height="6" rx="1" fill="#0a0c08" />
      </g>
    </svg>
  );
}

/** Any word with the logo's letter drop-in and one shine (plays once per mount). */
export function KryptonWordmark({
  text = "Krypton",
  className = "",
}: {
  text?: string;
  className?: string;
}) {
  return (
    // dir="ltr": the brand name reads left to right in RTL locales, where per-letter spans would reverse.
    <span
      dir="ltr"
      className={`krypton-word relative inline-block whitespace-nowrap ${className}`}
      data-text={text}
    >
      <span className="sr-only">{text}</span>
      {[...text].map((ch, i) => (
        <span
          key={i}
          className="krypton-letter inline-block"
          style={{ "--i": i } as CSSProperties}
          aria-hidden="true"
        >
          {ch === " " ? " " : ch}
        </span>
      ))}
    </span>
  );
}
