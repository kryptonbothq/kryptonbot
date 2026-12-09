// Modified for the Krypton fork, October 2026: application identity and runtime namespace; shared model selection.
import { modelConnectionNames } from "@krypton/contracts";
import type { ChatModelChoice } from "@krypton/core";
import {
  chatModelChoices,
  connectedModelChoices,
  credentialForModel,
  modelOptionKey,
  modelThinkingLevels,
  parseModelOptionKey,
  resolveSelectableModelId,
  withOfferedConnection,
} from "@krypton/core";
import { t } from "@lingui/core/macro";
import { localizeModelEntry } from "@krypton/i18n/model-provider";
import type { MobileMe, MobileModel, MobileModelCredential } from "../api/mobile-types";

/** What a chat's model picker lists, with the space default named after its model. */
export function chatModelPickerChoices(
  me: MobileMe | null,
  catalog: MobileModel[],
  credentials: MobileModelCredential[],
  selectedKey: string,
): ChatModelChoice[] {
  const defaultEntry = me?.defaultModel
    ? catalogEntry(catalog, me.defaultProvider, me.defaultModel)
    : undefined;
  const spaceDefaultLabel = me?.defaultModel
    ? `${t`Space default`} (${defaultEntry?.label ?? me.defaultModel})`
    : t`Space default`;
  const connected = connectedPickerChoices(catalog, credentials);
  // Krypton fork hook: the space default stays the first choice (core no longer adds it).
  const choices: ChatModelChoice[] = [
    { key: "", label: spaceDefaultLabel, images: defaultEntry?.images },
    ...chatModelChoices(connected, selectedKey),
  ];
  choices[0] = {
    ...choices[0]!,
    title: t`Space default`,
    detail: me?.defaultModel ? (defaultEntry?.label ?? me.defaultModel) : undefined,
  };
  return choices;
}

function catalogEntry(
  catalog: MobileModel[],
  provider: string | null | undefined,
  modelId: string,
) {
  if (!provider) return undefined;
  return catalog.find((entry) => entry.provider === provider && entry.id === modelId);
}

/**
 * Krypton fork: a chat's selected model and its effort levels, shared by Chat settings and the
 * composer's usage sheet. A leftover pin the list no longer offers saves as no pin.
 */
export function chatModelSelection(
  me: MobileMe | null,
  catalog: MobileModel[],
  credentials: MobileModelCredential[],
  modelKey: string,
  metaReady: boolean,
  // Unused since the Lingui catalogs: kept so existing callers still type-check.
  _t?: (message: string) => string,
) {
  const stored = modelKey ? parseModelOptionKey(modelKey) : null;
  const parsed = stored
    ? {
        provider: stored.provider,
        modelId: resolveSelectableModelId(catalog, stored.provider, stored.modelId),
        credentialId: stored.credentialId ?? null,
      }
    : null;
  const selectedModel = metaReady
    ? withOfferedConnection(parsed, connectedPickerChoices(catalog, credentials))
    : parsed;
  const selectedModelKey = selectedModel
    ? modelOptionKey(selectedModel.provider, selectedModel.modelId, selectedModel.credentialId)
    : "";
  const provider = selectedModel?.provider ?? me?.defaultProvider ?? null;
  const modelId = selectedModel?.modelId ?? me?.defaultModel ?? null;
  const entry =
    provider && modelId
      ? catalog.find(
          (item) =>
            item.provider === provider &&
            resolveSelectableModelId(catalog, item.provider, item.id) === modelId,
        )
      : undefined;
  const credential = credentialForModel(credentials, provider, modelId);
  const thinkingOptions = modelThinkingLevels(credential, entry, modelId).filter(
    (level) => level !== "off",
  );
  return { selectedModel, selectedModelKey, thinkingOptions };
}

/** Connected models; a provider connected twice also offers each model on each connection. */
export function connectedPickerChoices(
  catalog: MobileModel[],
  credentials: MobileModelCredential[],
) {
  return connectedModelChoices(credentials, catalog.map(localizeModelEntry), {
    name: (credential) =>
      modelConnectionNames(
        localizeModelEntry(
          catalog.find((entry) => entry.provider === credential.provider) ?? {
            provider: credential.provider,
          },
        ),
        credential,
      ).connectionName,
    any: t`Any connection`,
  });
}
