// Modified for the Krypton fork, October 2026: application identity and runtime namespace.

import type { TicketPriority } from "@krypton/contracts";
import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";

export function useTicketPriorityLabels(): Record<TicketPriority, string> {
  const { t } = useLingui();
  return useMemo(
    () => ({
      low: t`Low`,
      normal: t`Normal`,
      high: t`High`,
      urgent: t`Urgent`,
    }),
    [t],
  );
}
