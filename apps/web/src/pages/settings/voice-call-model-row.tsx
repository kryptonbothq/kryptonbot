// Modified for the Krypton fork, November 2026: application identity and runtime namespace.

import { CUSTOM_CALL_MODEL, useVoiceCallModel } from "@krypton/chat-ui/voice-settings";
import type { VoiceModelInfo } from "@krypton/contracts";
import { Input, OptionSelect } from "@krypton/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useId } from "react";
import { SettingsRow } from "../../components/settings/SettingsRows";
import { isComposingKey } from "../shell/shell-shortcuts";

export function VoiceCallModelRow({
  models,
  value,
  disabled,
  onChange,
}: {
  models: VoiceModelInfo[];
  value: string | null | undefined;
  disabled: boolean;
  onChange: (model: string) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const customInputId = useId();
  const callModel = useVoiceCallModel(models, value, onChange);

  return (
    <SettingsRow
      label={t`Call model`}
      labelFor={id}
      control={
        <div className="w-56">
          <OptionSelect
            id={id}
            value={callModel.selected}
            disabled={disabled}
            options={[
              ...models.map((model) => ({ value: model.id, label: model.label })),
              { value: CUSTOM_CALL_MODEL, label: t`Custom…` },
            ]}
            onValueChange={callModel.select}
          />
        </div>
      }
    >
      {callModel.customOpen ? (
        <div className="mt-3 flex justify-end">
          <Input
            id={customInputId}
            aria-label={t`Call model ID`}
            className="w-56 max-w-full"
            value={callModel.draft}
            maxLength={64}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            placeholder={t`Model ID`}
            onChange={(event) => callModel.setDraft(event.target.value)}
            onBlur={callModel.commitCustom}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || isComposingKey(event.nativeEvent)) return;
              event.preventDefault();
              event.currentTarget.blur();
            }}
          />
        </div>
      ) : null}
    </SettingsRow>
  );
}
