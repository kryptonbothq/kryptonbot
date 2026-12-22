// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { ModelCatalogEntry, ModelCredential } from "@krypton/contracts";
import type { ConnectedModelChoice } from "@krypton/core";
import { connectedModelChoices } from "@krypton/core";
import { localizeModelEntry } from "@krypton/i18n/model-provider";

export { modelOptionKey, parseModelOptionKey } from "@krypton/core";

/** The models the connected credentials can run, as one list for a picker. */
export function connectedModelOptions(
  credentials: ModelCredential[],
  catalog: ModelCatalogEntry[],
): ConnectedModelChoice[] {
  return connectedModelChoices(credentials, catalog.map(localizeModelEntry), {
    connectedOnly: true,
  });
}
