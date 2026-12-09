// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { configuredProtectedBrowser, EncryptedSecretStore } from "@krypton/adapters";

export async function organizationLoginBrowser(encryptionKey: string) {
  const launch = await configuredProtectedBrowser();
  if (launch) return { launch, encryption: new EncryptedSecretStore(encryptionKey) };
}
