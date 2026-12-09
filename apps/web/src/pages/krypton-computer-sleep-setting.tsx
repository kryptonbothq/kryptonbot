// Krypton fork, October 2026: Settings, Computer, "Sleep when idle" with its minutes underneath.
// One setting for the whole account. The server resolves it (self-host: the member's choice, on
// by default; cloud: plan, admin override, dedicated-host default) and says when it is locked.
import { Label, Switch } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { SettingsGroup, SettingsRow } from "../components/settings/SettingsRows";
import { computersAreUnavailable } from "../lib/computers/computer-sandbox";
import { queryClient } from "../lib/query/query";

export const KRYPTON_COMPUTER_SLEEP_URL = "/api/v1/krypton/computer-sleep";
const KEY = ["krypton", "computer-sleep"] as const;

export type KryptonComputerSleep = {
  enabled: boolean;
  idleMinutes: number;
  locked: "plan" | "admin" | "always_awake" | null;
  canManage: boolean;
};

async function request(init?: RequestInit): Promise<KryptonComputerSleep> {
  const response = await fetch(KRYPTON_COMPUTER_SLEEP_URL, {
    credentials: "include",
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as KryptonComputerSleep;
}

/** Computers that run on a server (not the desktop app's own) are the ones that sleep. */
export function kryptonShowsComputerSettings(sandboxProvider: string | null | undefined): boolean {
  return (
    Boolean(sandboxProvider) &&
    !computersAreUnavailable(sandboxProvider) &&
    sandboxProvider !== "desktop"
  );
}

export function KryptonComputerSleepSetting({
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
        const previous = queryClient.getQueryData<KryptonComputerSleep>(KEY);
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
  const minutes = state?.idleMinutes ?? 0;
  const detail = !state
    ? query.isError
      ? t`Computer settings are unavailable right now.`
      : null
    : state.locked === "plan"
      ? t`Included in Pro and Max`
      : state.locked === "always_awake"
        ? t`Computers on this server never sleep.`
        : state.enabled
          ? t`Sleeps after ${minutes} minutes without use and wakes in a few seconds when needed.`
          : t`Always awake: your computer keeps running between tasks.`;
  const note =
    state?.locked === "admin"
      ? t`Set by an administrator for your account.`
      : state && !state.locked && !state.canManage
        ? t`Only the account owner can change this.`
        : null;
  return (
    <SettingsGroup data-testid="krypton-computer-sleep">
      <SettingsRow
        label={
          <Label htmlFor={switchId} className="text-body font-normal text-foreground">
            <Trans>Sleep when idle</Trans>
          </Label>
        }
        control={
          <Switch
            id={switchId}
            data-testid="krypton-computer-sleep-toggle"
            aria-describedby={detailId}
            checked={state?.enabled ?? false}
            disabled={!state?.canManage || save.isPending}
            onCheckedChange={(checked) => save.mutate(checked)}
          />
        }
      >
        <div id={detailId} className="mt-1 text-body-sm leading-relaxed text-muted-foreground">
          {detail ? <p>{detail}</p> : null}
          {note ? <p>{note}</p> : null}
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
