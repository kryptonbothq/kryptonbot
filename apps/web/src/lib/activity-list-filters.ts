// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { RunActivityRow } from "@krypton/contracts";
import type { ActivityListFilters } from "@krypton/core/activity-filters";
import {
  filterActivityRuns as filterRuns,
  runMatchesActivityFilters as matchesFilters,
} from "@krypton/core/activity-filters";
import { activityPreview } from "@krypton/i18n/activity";

export type { ActivityListFilters, ActivityStatusFilter } from "@krypton/core/activity-filters";
export {
  activityFiltersActive,
  clearActivityFilterField,
  emptyActivityFilters,
} from "@krypton/core/activity-filters";

export function runMatchesActivityFilters(run: RunActivityRow, filters: ActivityListFilters) {
  return matchesFilters(run, filters, activityPreview);
}

export function filterActivityRuns(runs: RunActivityRow[], filters: ActivityListFilters) {
  return filterRuns(runs, filters, activityPreview);
}
