// Modified for the Krypton fork, October 2026: application identity and runtime namespace; saving straight from the chat's usage sheet.

import { parseModelOptionKey } from "@krypton/core";
import { useLingui } from "@lingui/react/macro";
import { botModelState } from "@krypton/core";
import { localizeModelEntry } from "@krypton/i18n/model-provider";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ModelPickerList } from "../components/models/model-picker-list";
import { errorText } from "../lib/api/user-error";
import { connectableCliChoices, connectableCliHref } from "../lib/models/model-connection-request";
import { connectedPickerChoices } from "../lib/models/chat-model"; // Krypton fork hook
import { rpcQuery } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";
import { rpc } from "../lib/api/api";

export default function BotModelScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const {
    botId,
    value = "",
    save,
  } = useLocalSearchParams<{ botId: string; value?: string; save?: string }>();
  // A model missing from the connections is named from the selected Space's default.
  const me = useScreenQuery(rpcQuery("me"));
  const catalog = useScreenQuery(rpcQuery("models/list"));
  const credentials = useScreenQuery(rpcQuery("models/credentials"));
  // Read each render, so model names follow a change of language.
  const state =
    me.data && catalog.data && credentials.data
      ? botModelState({
          credentials: credentials.data,
          catalog: catalog.data.map(localizeModelEntry),
          me: me.data,
          modelKey: value,
        })
      : null;
  // Krypton fork hook: a provider connected more than once also offers each model on each connection.
  const connectionChoices =
    state && catalog.data && credentials.data
      ? connectedPickerChoices(catalog.data, credentials.data)
      : [];
  const choices = state
    ? [
        ...state.choices.filter(
          (choice) => !connectionChoices.some((offered) => offered.key === choice.key),
        ),
        ...connectionChoices,
      ]
    : null;
  const pinnedOffered =
    !!parseModelOptionKey(value)?.credentialId &&
    connectionChoices.some((offered) => offered.key === value);
  const connectChoices = connectableCliChoices(state?.connectableCliProviders);
  const failure = me.error ?? catalog.error ?? credentials.error;
  const [saveError, setSaveError] = useState<string | null>(null);
  const error =
    saveError ??
    (failure && !choices ? errorText(failure, t`Could not load model settings`) : null);

  /** Krypton fork: opened from the composer's sheet, the pick saves at once and returns. */
  async function saveNow(key: string) {
    // Picking the Space default saves no pin, so the bot keeps following it.
    const saved = state?.savedModelKey(key) ?? key;
    const next = saved ? parseModelOptionKey(saved) : null;
    const current = value ? parseModelOptionKey(value) : null;
    const sameModel = next?.provider === current?.provider && next?.modelId === current?.modelId;
    try {
      await rpc("bots/update", {
        botId,
        modelProvider: next?.provider ?? null,
        modelId: next?.modelId ?? null,
        modelCredentialId: next?.credentialId ?? null,
        ...(sameModel ? {} : { thinkingLevel: null }),
      });
      router.back();
    } catch (err) {
      setSaveError(errorText(err, t`Could not save bot`));
    }
  }

  return (
    <ModelPickerList
      latestOnly
      choices={choices}
      connectChoices={connectChoices}
      // A bot that follows the Space default shows the default's model checked.
      selectedKey={pinnedOffered ? value : (state?.shownKey ?? value)}
      error={error}
      onSelect={(item) => {
        const href = connectableCliHref(item, {
          needsModel: me.data?.needsModel || me.data?.starterCredits,
          credentialCount: credentials.data?.length ?? 0,
        });
        if (href) {
          router.push(href);
          return;
        }
        if (save === "1") {
          void saveNow(item.key);
          return;
        }
        router.dismissTo({ pathname: "/bot-settings", params: { botId, model: item.key } });
      }}
    />
  );
}
