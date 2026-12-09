// Added for the Krypton fork, November 2026: Google / Apple in mobile Account. Which of the server's
// built-in providers Account offers to link, and the linked sign-ins it lists. App Store guideline
// 4.8: where Google sign-in is offered on iOS, Sign in with Apple must be offered too, so iOS shows
// Google only together with Apple, Apple first.
import type { AuthCapabilities } from "@krypton/contracts";
import { authHeaders, currentApiBase, fetchMobileJson } from "./api/api";
import { t } from "./i18n/i18n";
import { authResponseErrorText } from "./api/user-error";

export type MobileSocialProvider = "google" | "apple";
export interface LinkedAccount {
  id: string;
  providerId: string;
}

export function mobileSocialProviders(
  capabilities: Pick<AuthCapabilities, "providers"> | null | undefined,
  os: string,
): MobileSocialProvider[] {
  const offered = (id: string) => capabilities?.providers?.some((provider) => provider.id === id);
  const google = offered("google") === true;
  const apple = offered("apple") === true;
  if (os === "ios") return apple ? (google ? ["apple", "google"] : ["apple"]) : [];
  return [...(google ? (["google"] as const) : []), ...(apple ? (["apple"] as const) : [])];
}

/** Every sign-in this account has (password, Google, Apple, SSO), by account row. */
export async function listLinkedAccounts(): Promise<LinkedAccount[]> {
  const { response, body, invalidJson } = await fetchMobileJson<unknown>(
    `${currentApiBase()}/api/auth/list-accounts`,
    { headers: { origin: "krypton://", ...(await authHeaders()) } },
    {},
  );
  if (!response.ok || invalidJson || !Array.isArray(body))
    throw new Error(authResponseErrorText(response.status, body, invalidJson));
  return body.flatMap((item) =>
    item && typeof item.id === "string" && typeof item.providerId === "string"
      ? [{ id: item.id, providerId: item.providerId }]
      : [],
  );
}

export async function unlinkAccount(accountId: string): Promise<void> {
  const { response, body, invalidJson } = await fetchMobileJson<unknown>(
    `${currentApiBase()}/api/auth/unlink-account`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "krypton://",
        ...(await authHeaders()),
      },
      body: JSON.stringify({ accountId }),
    },
    {},
  );
  if (!response.ok)
    throw new Error(
      authResponseErrorText(response.status, body, invalidJson, t("Could not continue")),
    );
}
