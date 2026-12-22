// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { localDateKey, localDayOfIso, parseLocalDate } from "@krypton/core";

/** The YYYY-MM-DD a date input shows for a stored date value, or null when it names no date. */
export function fieldDateKey(value: string): string | null {
  const day = localDayOfIso(value);
  if (day) return day;
  const date = parseLocalDate(value);
  return date ? localDateKey(date) : null;
}
