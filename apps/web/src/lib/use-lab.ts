// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { LabFeature } from "@krypton/contracts";
import { useSyncExternalStore } from "react";
import { getLabs, subscribeLabs } from "./bootstrap";

/** Whether the account has a Labs feature on, following a Labs save made while the screen is open. */
export function useLab(feature: LabFeature) {
  return useSyncExternalStore(
    subscribeLabs,
    () => getLabs().includes(feature),
    () => false,
  );
}
