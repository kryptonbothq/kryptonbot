// Modified for the Krypton fork, November 2026: application identity and runtime namespace.

import type { LabFeature } from "@krypton/contracts";
import { labCopy } from "@krypton/i18n/workspace-apps";
import { useLingui } from "@lingui/react/macro";
import { SettingsGroup, SettingsSwitchRow } from "../../components/settings/SettingsRows";
import { useSave } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";

export function LabsSettingsPanel({
  labs,
  available,
  onLabToggle,
}: {
  labs: readonly LabFeature[];
  available: readonly LabFeature[];
  /** Toggles one feature; rejects after rolling back. */
  onLabToggle: (feature: LabFeature, enabled: boolean, client: RpcClient) => Promise<void>;
}) {
  const { t } = useLingui();
  const save = useSave({
    save: (next: { feature: LabFeature; enabled: boolean }, client) =>
      onLabToggle(next.feature, next.enabled, client),
    failed: t`Couldn't update Labs`,
  });
  const copy = labCopy();
  return (
    <SettingsGroup data-testid="settings-labs">
      {available.map((feature) => (
        <SettingsSwitchRow
          key={feature}
          label={copy[feature].title}
          description={copy[feature].description}
          data-testid={`lab-${feature}-toggle`}
          checked={labs.includes(feature)}
          disabled={save.pending}
          onCheckedChange={(checked) => save.run({ feature, enabled: checked })}
        />
      ))}
    </SettingsGroup>
  );
}
