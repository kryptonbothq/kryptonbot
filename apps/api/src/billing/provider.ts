// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { BillingProvider } from "@krypton/adapter-kit";
import { BillingEmulator, configuredBillingProviders } from "@krypton/adapters";
import { isLocalhostOrLoopbackIp } from "@krypton/contracts";
import { requireBillingConfiguration } from "@krypton/db";
import type { AppEnv } from "../env.js";

function localBillingProvider(env: AppEnv) {
  if (!env.billingEmulator) return undefined;
  if (!isLocalhostOrLoopbackIp(env.apiHost)) {
    throw new Error("BILLING_EMULATOR requires API_HOST to be a loopback host");
  }
  return new BillingEmulator({ modelCredits: true });
}

export function billingProviders(env: AppEnv, billingOverride?: BillingProvider) {
  const { stores, web } = configuredBillingProviders(env);
  const billingProvider = billingOverride ?? web ?? localBillingProvider(env);
  requireBillingConfiguration(Boolean(billingProvider || stores.length));
  return { stores, billingProvider };
}
