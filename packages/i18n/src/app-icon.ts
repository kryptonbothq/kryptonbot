// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { t } from "@lingui/core/macro";
import type { AppIcon } from "@krypton/contracts";

export function appIconLabel(icon: AppIcon): string {
  switch (icon) {
    case "default":
      return t`Original`;
  }
}
