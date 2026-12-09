// Krypton fork, October 2026: the chat settings people change most, in the composer's context
// popover: model (with search), thinking effort, reading replies aloud, voice and computer mode.
// Each change saves at once, like a native settings toggle; the rest stays in the chat panel.
import type { Bot, ComputerMode, ThinkingLevel } from "@krypton/contracts";
import { ComputerModeSchema } from "@krypton/contracts";
import { modelOptionKey, parseModelOptionKey } from "@krypton/core";
import { NativeSelect, NativeSelectOption, Switch } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useState } from "react";
import { botModelOptions } from "../lib/bot-model-options";
import { thinkingLevelLabel } from "@krypton/i18n/thinking-level";
import { useSpaceQueries } from "../lib/query/query";
import { errorText } from "../lib/query/user-error";
import { ChatModelPicker } from "../pages/shell/chat/chat-model-picker";

export type ChatSettingsPatch = {
  modelProvider?: string | null;
  modelId?: string | null;
  modelCredentialId?: string | null;
  thinkingLevel?: ThinkingLevel | null;
  autoSpeak?: boolean;
  voiceId?: string | null;
  computerMode?: ComputerMode;
};

const ROW = "flex min-h-10 items-center justify-between gap-3 text-body-sm text-foreground";
const NO_ITEMS: never[] = [];

export function ChatQuickSettings({
  bot,
  onSave,
  onOpenAll,
  afterModel,
}: {
  bot: Bot;
  onSave: (patch: ChatSettingsPatch) => Promise<void>;
  onOpenAll: () => void;
  /** Krypton fork: the Provider row, directly under Model. */
  afterModel?: ReactNode;
}) {
  const { t } = useLingui();
  const ids = useId();
  const queries = useSpaceQueries();
  const catalogQuery = useQuery(queries.models.list.queryOptions());
  const credentialsQuery = useQuery(queries.models.credentials.queryOptions());
  const meQuery = useQuery(queries.me.queryOptions());
  const voices = useQuery(queries.voice.voices.queryOptions({ input: {} })).data ?? NO_ITEMS;
  // What is on screen: the bot, with this popover's unsaved-yet edits on top.
  const [edits, setEdits] = useState<ChatSettingsPatch>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setEdits({}), [bot]);
  const shown = { ...bot, ...edits };
  const options = botModelOptions({
    credentials: credentialsQuery.data ?? NO_ITEMS,
    catalog: catalogQuery.data ?? NO_ITEMS,
    me: meQuery.data ?? null,
    modelKey:
      shown.modelProvider && shown.modelId
        ? modelOptionKey(shown.modelProvider, shown.modelId, shown.modelCredentialId)
        : "",
    metaReady:
      catalogQuery.data !== undefined &&
      credentialsQuery.data !== undefined &&
      meQuery.data !== undefined,
    labels: { any: t`Any connection`, spaceDefault: t`Space default` },
  });

  function save(patch: ChatSettingsPatch) {
    setEdits((current) => ({ ...current, ...patch }));
    setError(null);
    onSave(patch).catch((err: unknown) => {
      setEdits({});
      setError(errorText(err, t`Could not save`));
    });
  }

  return (
    <div className="flex flex-col gap-1" data-testid="chat-quick-settings">
      <div>
        <label htmlFor={`${ids}-model`} className="text-body-sm text-muted-foreground">
          <Trans>Model</Trans>
        </label>
        <ChatModelPicker
          id={`${ids}-model`}
          searchable
          choices={options.modelChoices}
          value={options.selectedModelKey}
          onChange={(key) => {
            const next = key ? parseModelOptionKey(key) : null;
            const sameModel =
              next?.provider === options.selectedModel?.provider &&
              next?.modelId === options.selectedModel?.modelId;
            save({
              modelProvider: next?.provider ?? null,
              modelId: next?.modelId ?? null,
              modelCredentialId: next?.credentialId ?? null,
              // Another connection for the same model keeps the chosen effort.
              ...(sameModel ? {} : { thinkingLevel: null }),
            });
          }}
        />
      </div>
      {afterModel}
      {options.thinkingOptions.length ? (
        <label htmlFor={`${ids}-thinking`} className={ROW}>
          <Trans>Thinking</Trans>
          <NativeSelect
            id={`${ids}-thinking`}
            size="sm"
            className="w-auto max-w-[65%]"
            value={shown.thinkingLevel ?? ""}
            onChange={(event) =>
              save({ thinkingLevel: (event.target.value || null) as ThinkingLevel | null })
            }
          >
            <NativeSelectOption value="">
              {t`Default (${thinkingLevelLabel(options.defaultThinkingLevel)})`}
            </NativeSelectOption>
            {options.thinkingOptions.map((level) => (
              <NativeSelectOption key={level} value={level}>
                {thinkingLevelLabel(level)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      ) : null}
      <label htmlFor={`${ids}-computer`} className={ROW}>
        <Trans>Computer</Trans>
        <NativeSelect
          id={`${ids}-computer`}
          size="sm"
          className="w-auto max-w-[65%]"
          value={shown.computerMode}
          onChange={(event) => save({ computerMode: ComputerModeSchema.parse(event.target.value) })}
        >
          <NativeSelectOption value="team">{t`Team`}</NativeSelectOption>
          <NativeSelectOption value="dedicated">{t`Private`}</NativeSelectOption>
        </NativeSelect>
      </label>
      <label htmlFor={`${ids}-speak`} className={`${ROW} cursor-pointer`}>
        <Trans>Read replies aloud</Trans>
        <Switch
          id={`${ids}-speak`}
          size="sm"
          checked={shown.autoSpeak}
          onCheckedChange={(checked) => save({ autoSpeak: checked })}
        />
      </label>
      {voices.length ? (
        <label htmlFor={`${ids}-voice`} className={ROW}>
          <Trans>Voice</Trans>
          <NativeSelect
            id={`${ids}-voice`}
            size="sm"
            className="w-auto max-w-[65%]"
            value={shown.voiceId ?? ""}
            onChange={(event) => save({ voiceId: event.target.value || null })}
          >
            <NativeSelectOption value="">{t`Account default`}</NativeSelectOption>
            {voices.map((voice) => (
              <NativeSelectOption key={voice.id} value={voice.id}>
                {voice.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="text-body-sm text-destructive">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        onClick={onOpenAll}
        className="mt-1 flex min-h-10 items-center justify-between rounded-md text-start text-body-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Trans>All chat settings</Trans>
        <ChevronRight aria-hidden className="size-4 rtl:rotate-180" />
      </button>
    </div>
  );
}
