// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { useEffect, useSyncExternalStore } from "react";
import { createDeviceBooleanPreference } from "../composer/device-boolean-preference";

export const allAccounts = createDeviceBooleanPreference("krypton.inbox.all-accounts", false);

export function useAllAccounts() {
  useEffect(() => {
    void allAccounts.load();
  }, []);
  return useSyncExternalStore(allAccounts.subscribe, allAccounts.get);
}
