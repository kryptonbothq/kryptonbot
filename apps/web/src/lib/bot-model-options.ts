// Krypton fork, October 2026: a chat's model choices and effort levels, shared by the chat panel's
// settings and the composer's context popover so both offer exactly the same list.
import type { Me, ModelCatalogEntry, ModelCredential } from "@krypton/contracts";
import { connectionDisplayName } from "@krypton/contracts";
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

export function botModelOptions({
  credentials,
  catalog,
  me,
  modelKey,
  metaReady,
  labels,
}: {
  credentials: readonly ModelCredential[];
  catalog: readonly ModelCatalogEntry[];
  me: Pick<Me, "defaultProvider" | "defaultModel"> | null;
  /** The saved or edited choice, as a model option key; "" is the space default. */
  modelKey: string;
  /** Catalog, connections and account loaded: only then is a leftover pin dropped. */
  metaReady: boolean;
  labels: { any: string; spaceDefault: string };
}) {
  const list = catalog as ModelCatalogEntry[];
  // A provider connected twice also offers each model on each connection, named by the member,
  // so a bot can keep its model and effort on another subscription; "Any connection" follows
  // the member's connection order.
  const connectedOptions = connectedModelChoices(credentials as ModelCredential[], list, {
    name: (credential) =>
      connectionDisplayName(
        credential,
        list.find((entry) => entry.provider === credential.provider)?.providerName ??
          credential.provider,
      ),
    any: labels.any,
  });
  const storedModel = modelKey ? parseModelOptionKey(modelKey) : null;
  const parsedModel = storedModel
    ? {
        provider: storedModel.provider,
        modelId: resolveSelectableModelId(list, storedModel.provider, storedModel.modelId),
        credentialId: storedModel.credentialId ?? null,
      }
    : null;
  // A leftover pin the list no longer offers shows as the model's own row and saves as no pin.
  const selectedModel = metaReady
    ? withOfferedConnection(parsedModel, connectedOptions)
    : parsedModel;
  const selectedModelKey = selectedModel
    ? modelOptionKey(selectedModel.provider, selectedModel.modelId, selectedModel.credentialId)
    : "";
  const defaultEntry =
    me?.defaultModel && me.defaultProvider
      ? list.find((entry) => entry.provider === me.defaultProvider && entry.id === me.defaultModel)
      : undefined;
  // Krypton fork hook: the space default stays the first choice (core no longer adds it).
  const modelChoices = [
    { key: "", label: labels.spaceDefault, images: defaultEntry?.images },
    ...chatModelChoices(connectedOptions, selectedModelKey),
  ];
  const effectiveProvider = selectedModel?.provider ?? me?.defaultProvider ?? null;
  const effectiveModelId = selectedModel?.modelId ?? me?.defaultModel ?? null;
  const effectiveEntry =
    effectiveProvider && effectiveModelId
      ? list.find(
          (entry) =>
            entry.provider === effectiveProvider &&
            resolveSelectableModelId(list, entry.provider, entry.id) === effectiveModelId,
        )
      : undefined;
  const effectiveCredential = credentialForModel(
    credentials as ModelCredential[],
    effectiveProvider,
    effectiveModelId,
  );
  const thinkingOptions = modelThinkingLevels(
    effectiveCredential,
    effectiveEntry,
    effectiveModelId,
  ).filter((level) => level !== "off");
  const defaultThinkingLevel = effectiveCredential?.thinkingLevel ?? "medium";
  return { modelChoices, selectedModel, selectedModelKey, thinkingOptions, defaultThinkingLevel };
}
