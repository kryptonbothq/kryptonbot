// Krypton fork, October 2026: lets Settings > Text size scale the px text sizes too.
import type { Plugin } from "vite";

const TEXT_DECLARATION =
  /((?:^|[{;\s])(?:font-size|line-height|--text-(?!shadow)[\w-]+)\s*:)([^;{}]*)/g;
const PX = /(-?\d*\.?\d+)px\b/g;
const ROOT_PX = 16;

function rem(px: string): string {
  const value = Number(px) / ROOT_PX;
  return value === 0 ? "0" : `${Number(value.toFixed(4))}rem`;
}

/**
 * Rewrites px in font-size, line-height and --text-* declarations as rem at the browser's 16px
 * default, so they render the same until the root font size changes. Spacing and borders keep
 * their px.
 */
export function pxTextToRem(css: string): string {
  return css.replace(
    TEXT_DECLARATION,
    (_match, property: string, value: string) =>
      property + value.replace(PX, (_px, n: string) => rem(n)),
  );
}

/** Runs on each stylesheet right after Tailwind compiles it, before Vite minifies and hashes it. */
export function remText(): Plugin {
  return {
    name: "krypton-rem-text",
    // pre, listed after tailwindcss(): runs on its output before Vite hashes the CSS asset,
    // so shipped file names change with the rem rewrite (assets are cached immutable).
    enforce: "pre",
    transform(code, id) {
      if (!/\.css(?:$|\?)/.test(id) || /[?&](?:raw|url)\b/.test(id)) return null;
      const next = pxTextToRem(code);
      return next === code ? null : { code: next, map: null };
    },
  };
}
