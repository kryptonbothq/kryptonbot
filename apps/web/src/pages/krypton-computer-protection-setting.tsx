// Krypton, 2026-11-12: Settings, Computer, "Protect the computer's browser and screen" (owner
// ruling 2026-11-12: "Put ui and toggle in settings and off by default"). One switch for the
// whole account; the account owner or an admin changes it, other members see it read-only.
import type { KryptonComputerProtectionView } from "@krypton/contracts";
import { Label, Switch } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { SettingsGroup, SettingsRow } from "../components/settings/SettingsRows";
import { queryClient } from "../lib/query/query";
import { kryptonShowsComputerSettings } from "./krypton-computer-sleep-setting";

export const KRYPTON_COMPUTER_PROTECTION_URL = "/api/v1/krypton/computer-protection";
const KEY = ["krypton", "computer-protection"] as const;

async function request(init?: RequestInit): Promise<KryptonComputerProtectionView> {
  const response = await fetch(KRYPTON_COMPUTER_PROTECTION_URL, {
    credentials: "include",
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as KryptonComputerProtectionView;
}

export function KryptonComputerProtectionSetting({
  sandboxProvider,
}: {
  sandboxProvider?: string | null;
}) {
  const { t } = useLingui();
  const switchId = useId();
  const detailId = useId();
  const visible = kryptonShowsComputerSettings(sandboxProvider);
  // Explicit client: Settings also renders outside the app's provider in tests.
  const query = useQuery(
    { queryKey: KEY, queryFn: () => request(), enabled: visible, retry: false, staleTime: 30_000 },
    queryClient,
  );
  const save = useMutation(
    {
      mutationFn: (enabled: boolean) =>
        request({ method: "PUT", body: JSON.stringify({ enabled }) }),
      onMutate: (enabled) => {
        const previous = queryClient.getQueryData<KryptonComputerProtectionView>(KEY);
        if (previous) queryClient.setQueryData(KEY, { ...previous, enabled });
        return { previous };
      },
      onError: (_error, _enabled, context) => {
        if (context?.previous) queryClient.setQueryData(KEY, context.previous);
      },
      onSuccess: (next) => queryClient.setQueryData(KEY, next),
    },
    queryClient,
  );
  // An older server without this route (404) shows nothing rather than an error.
  if (!visible || (query.isError && query.error.message === "404")) return null;
  const state = query.data;
  return (
    <SettingsGroup data-testid="krypton-computer-protection">
      <SettingsRow
        label={
          <Label htmlFor={switchId} className="text-body font-normal text-foreground">
            <Trans>Protect the computer's browser and screen</Trans>
          </Label>
        }
        control={
          <Switch
            id={switchId}
            data-testid="krypton-computer-protection-toggle"
            aria-describedby={detailId}
            checked={state?.enabled ?? false}
            disabled={!state?.canManage || save.isPending}
            onCheckedChange={(checked) => save.mutate(checked)}
          />
        }
      >
        <div id={detailId} className="mt-1 text-body-sm leading-relaxed text-muted-foreground">
          <p>
            <Trans>
              When on, bots can't stop programs, the browser or the screen on their computer. Off
              lets bots clean up stuck programs themselves.
            </Trans>
          </p>
          {!state && query.isError ? (
            <p>{t`Computer settings are unavailable right now.`}</p>
          ) : null}
          {state && !state.canManage ? (
            <p>{t`Only the account owner or an admin can change this.`}</p>
          ) : null}
          {save.isError ? (
            <p role="alert" className="text-destructive">
              <Trans>Could not save. Try again.</Trans>
            </p>
          ) : null}
        </div>
      </SettingsRow>
    </SettingsGroup>
  );
}
