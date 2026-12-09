// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { BillingProvider } from "@krypton/adapter-kit";
import { StripeBillingProvider, stripeBillingConfigFromEnv } from "@krypton/adapters";
import type { AppEnv } from "../../env.js";

export function adminBillingProvider(env: AppEnv): BillingProvider | undefined {
  const config = stripeBillingConfigFromEnv(env);
  return config ? new StripeBillingProvider(config) : undefined;
}
