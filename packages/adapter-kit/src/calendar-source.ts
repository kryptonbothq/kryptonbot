// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { CalendarEntry } from "@krypton/contracts";

export interface CalendarRangeQuery {
  spaceId: string;
  userId: string;
  spaceOnly?: boolean;
  from: Date;
  to: Date;
  includeCancelled?: boolean;
}

export interface CalendarSource {
  readonly id: string;
  listEntries(query: CalendarRangeQuery): Promise<CalendarEntry[]>;
}
