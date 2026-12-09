// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { textDirectionForLocale } from "@krypton/core";
import { resolveUiLocale } from "./ui-locale";

export function applyUiDirection(locale: string = resolveUiLocale()) {
  const direction = textDirectionForLocale(locale);
  document.documentElement.dir = direction;
  document.documentElement.lang = locale;
  return direction;
}
