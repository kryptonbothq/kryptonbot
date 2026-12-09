// Krypton fork, November 2026: Settings > Notifications, account-wide bot alerts. Two switches for
// every bot; a notice goes out only when this and the bot's own switch (Advanced) both allow it.
// Saves at once, optimistic, rolled back with a toast on failure.
import type { Me } from "@krypton/contracts";
import { Switch, toast } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { SETTINGS_CONTENT_WIDTH, SettingsGroup } from "../components/settings/SettingsRows";
import { useSpaceQueries } from "../lib/query/query";
import { useSpaceRpc } from "../lib/query/space-rpc";

type AlertSwitch = "notifyBotReplies" | "notifyBotNeeds";

function AlertRow({
  name,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  name: AlertSwitch;
  label: React.ReactNode;
  hint: React.ReactNode;
  checked: boolean;
  disabled: boolean;
  onChange: (name: AlertSwitch, value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <label htmlFor={id} className="flex min-w-0 flex-1 flex-col gap-0.5 text-body">
        <span className="text-foreground">{label}</span>
        <span id={`${id}-hint`} className="text-body-sm text-muted-foreground">
          {hint}
        </span>
      </label>
      <div className="flex shrink-0 items-center pt-0.5">
        <Switch
          id={id}
          checked={checked}
          disabled={disabled}
          aria-describedby={`${id}-hint`}
          onCheckedChange={(value) => onChange(name, value)}
          data-testid={`bot-alert-${name}`}
        />
      </div>
    </div>
  );
}

/** Settings > Notifications for an account without Krypton Cloud emails: the bot alerts alone. */
export function KryptonBotAlertsPanel() {
  return (
    <div className={`flex flex-col gap-5 ${SETTINGS_CONTENT_WIDTH}`}>
      <h2 className="text-body-lg font-semibold text-foreground">
        <Trans>Notifications</Trans>
      </h2>
      <KryptonBotAlertSettings />
    </div>
  );
}

export function KryptonBotAlertSettings() {
  const { t } = useLingui();
  const rpc = useSpaceRpc();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const key = queries.me.queryKey();
  const me = useQuery({ queryKey: key, queryFn: () => rpc.me() });

  const save = useMutation({
    mutationFn: (change: Partial<Record<AlertSwitch, boolean>>) => rpc.preferences.update(change),
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Me>(key);
      if (previous) queryClient.setQueryData<Me>(key, { ...previous, ...change });
      return { previous };
    },
    onError: (_error, _change, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      toast.error(t`Could not save your alert settings. Try again.`);
    },
    onSuccess: (next) => queryClient.setQueryData(key, next),
  });

  const change = (name: AlertSwitch, value: boolean) => save.mutate({ [name]: value });
  // Older servers leave the switches out: everything is on there.
  const replies = me.data?.notifyBotReplies !== false;
  const needs = me.data?.notifyBotNeeds !== false;
  const disabled = !me.data;

  return (
    <SettingsGroup title={<Trans>Bot alerts</Trans>} data-testid="krypton-bot-alerts">
      <AlertRow
        name="notifyBotReplies"
        label={<Trans>Every bot reply</Trans>}
        hint={<Trans>A notice each time any bot finishes a reply.</Trans>}
        checked={replies}
        disabled={disabled}
        onChange={change}
      />
      <AlertRow
        name="notifyBotNeeds"
        label={<Trans>When a bot needs me</Trans>}
        hint={
          <Trans>
            Questions, approvals, logins and codes, or a takeover. Each bot can also turn these off
            in its Advanced settings.
          </Trans>
        }
        checked={needs}
        disabled={disabled}
        onChange={change}
      />
    </SettingsGroup>
  );
}
