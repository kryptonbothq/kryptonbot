// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { i18n } from "@lingui/core";
import type { ModelCatalogEntry } from "@krypton/contracts";
import { organizationModelProviders, providerDisplayName } from "@krypton/contracts";
import { popularModelProvidersFirst } from "@krypton/core";

export function localizeModelEntry<
  T extends Pick<ModelCatalogEntry, "provider" | "subscriptionName" | "subscriptionNameId">,
>(entry: T): T {
  return entry.subscriptionName
    ? {
        ...entry,
        subscriptionName: /* lingui-extract-ignore */ i18n._({
          id: entry.subscriptionNameId ?? entry.subscriptionName,
          message: entry.subscriptionName,
        }),
      }
    : entry;
}

/** The providers an organization admin can add a shared model for, popular ones first. */
export function organizationProviderChoices(catalog: readonly ModelCatalogEntry[]) {
  return organizationModelProviders(
    popularModelProvidersFirst(
      [...new Map(catalog.map((entry) => [entry.provider, entry])).values()].map((entry) => ({
        id: entry.provider,
        name: providerDisplayName(localizeModelEntry(entry)),
      })),
      (entry) => entry.id,
      (entry) => entry.name,
    ),
  );
}
