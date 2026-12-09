// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { AgentImportNeed, AgentImportStatus } from "@krypton/contracts";
import { englishImportNeed, importNeedMessage } from "@krypton/i18n/import-need";

export function need(item: AgentImportNeed): string {
  return englishImportNeed(importNeedMessage(item));
}

export function importStatusText(status: AgentImportStatus): string {
  switch (status.kind) {
    case "ready":
      return "Ready";
    case "needs_setup":
      return status.needs.map(need).join(", ");
    case "needs_review":
      return "Contains code to run";
    case "unsupported":
      return status.reason === "not_in_catalog"
        ? "Not in Krypton's catalog"
        : "Not supported in Krypton";
  }
}
