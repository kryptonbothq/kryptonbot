// Krypton fork, October 2026: a Claude or ChatGPT subscription row's 5-hour and weekly limits in
// Settings, Models, Providers, read server side (tokens never reach the browser), plus the pieces
// every Providers row shares: the whole-row hover/focus target, the status chip and the meters
// (label, % used, a bar colored by level, reset time). API keys and custom servers have no plan
// limits to show.
import type { SubscriptionUsage, SubscriptionUsageWindow } from "@krypton/contracts";
import { Switch } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import type { ModelCredential } from "../lib/models/model-auth";
import { useSpaceRpc } from "../lib/query/space-rpc";

type UsageTone = "normal" | "warning" | "critical";

/** Neutral below 80%, amber from 80%, red at 100%. */
export function usageTone(percent: number | null): UsageTone {
  if (percent === null) return "normal";
  if (percent >= 100) return "critical";
  return percent >= 80 ? "warning" : "normal";
}

const TONE_BAR = {
  normal: "bg-foreground/55",
  warning: "bg-warning",
  critical: "bg-destructive",
} as const;

/** A usage bar: neutral, amber from 80%, red when full. */
export function UsageBar({
  percent,
  label,
  thin = false,
  meter = false,
  valueText,
}: {
  percent: number;
  label: string;
  thin?: boolean;
  /** A usage reading (role meter) rather than progress toward a goal. */
  meter?: boolean;
  valueText?: string;
}) {
  const tone = usageTone(percent);
  const width = Math.min(100, Math.max(0, percent));
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: meter and progressbar both take a label.
    <div
      role={meter ? "meter" : "progressbar"}
      aria-label={label}
      aria-valuetext={valueText}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={width}
      className={`${thin ? "h-1" : "h-1.5"} w-full overflow-hidden rounded-full bg-foreground/10`}
    >
      <div
        className={`h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none ${TONE_BAR[tone]}`}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

const SUBSCRIPTION_PROVIDERS = new Set(["anthropic", "openai-codex"]);
const USAGE_REFRESH_MS = 60_000;

/**
 * A Providers row: the whole block (title and meters) is one hover, active and focus target. The
 * row's own button or link carries ROW_TARGET, whose ::after covers the block, so a click anywhere
 * on it opens the row; a separate action inside (Top up) sits above it with ROW_ACTION.
 */
export const PROVIDER_ROW =
  "group/row relative px-4 py-3 transition-colors motion-reduce:transition-none " +
  "has-[[data-row-target]:enabled:hover]:bg-accent/50 has-[a[data-row-target]:hover]:bg-accent/50 " +
  "has-[[data-row-target]:active]:bg-accent has-[[data-row-target]:focus-visible]:ring-3 " +
  "has-[[data-row-target]:focus-visible]:ring-ring/50 has-[[data-row-target]:focus-visible]:ring-inset " +
  "data-[open=true]:bg-accent/40";
export const ROW_TARGET =
  "flex min-h-11 w-full min-w-0 flex-1 cursor-pointer items-center gap-3 text-start outline-none " +
  "after:absolute after:inset-0 after:content-[''] disabled:cursor-not-allowed disabled:opacity-60";
export const ROW_ACTION = "relative z-10";

export const hasSubscriptionUsage = (credential: ModelCredential) =>
  credential.authKind === "oauth" && SUBSCRIPTION_PROVIDERS.has(credential.provider);

/** The row's usage, or undefined while loading, for other connections, or when the read failed. */
export function useSubscriptionUsage(credential: ModelCredential) {
  const rpc = useSpaceRpc();
  return useQuery({
    queryKey: ["models", "subscriptionUsage", credential.id],
    queryFn: (): Promise<SubscriptionUsage> =>
      rpc.models.subscriptionUsage({ credentialId: credential.id }),
    enabled: hasSubscriptionUsage(credential),
    staleTime: USAGE_REFRESH_MS,
    refetchInterval: USAGE_REFRESH_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
}

/** "in 2 hours", "in 45 minutes", "in 3 days", in the member's language. */
export function resetsIn(resetsAt: string, locale: string, now = Date.now()): string | null {
  const minutes = Math.round((Date.parse(resetsAt) - now) / 60_000);
  if (Number.isNaN(minutes)) return null;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (Math.abs(minutes) < 60) return format.format(Math.max(minutes, 1), "minute");
  const hours = Math.round(minutes / 60);
  return hours < 48 ? format.format(hours, "hour") : format.format(Math.round(hours / 24), "day");
}

const TONE_TEXT = {
  normal: "text-muted-foreground",
  warning: "text-warning",
  critical: "text-destructive",
} as const;

/** One limit: label and % used on top, the bar, then when it resets and what is left. */
export function UsageMeter({
  label,
  percent: raw,
  resetsAt,
  extra,
}: {
  label: string;
  percent: number;
  resetsAt?: string | null;
  /** A second note under the bar, such as "$4.20 left". */
  extra?: string | null;
}) {
  const { t, i18n } = useLingui();
  const percent = Math.round(raw);
  const tone = usageTone(percent);
  const used = t`${percent}% used`;
  const when = resetsAt ? resetsIn(resetsAt, i18n.locale || "en") : null;
  const resets = when ? t`Resets ${when}` : null;
  const notes = [extra, resets].filter(Boolean).join(" · ");
  return (
    <div data-slot="usage-meter" data-tone={tone} className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-body-sm">
        <span className="truncate text-foreground/80">{label}</span>
        <span className={`shrink-0 tabular-nums ${TONE_TEXT[tone]}`}>{used}</span>
      </div>
      <UsageBar
        thin
        percent={percent}
        label={label}
        valueText={notes ? `${used} · ${notes}` : used}
      />
      {notes ? (
        <p className="mt-1 truncate text-label text-muted-foreground tabular-nums">{notes}</p>
      ) : null}
    </div>
  );
}

/** The meters under a row: stacked on phones, side by side from sm; a lone meter spans the row. */
export function UsageMeterGrid({ children }: { children: ReactNode[] }) {
  const items = children.filter(Boolean);
  if (!items.length) return null;
  return (
    <div
      data-slot="usage-meters"
      className={`mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:ps-11 ${items.length > 1 ? "sm:grid-cols-2" : ""}`}
    >
      {items}
    </div>
  );
}

/** Meters for a subscription row, a skeleton while loading, a quiet note when the read failed. */
export function SubscriptionUsageMeters({ credential }: { credential: ModelCredential }) {
  const { t } = useLingui();
  const { data, isPending } = useSubscriptionUsage(credential);
  if (!hasSubscriptionUsage(credential)) return null;
  if (isPending)
    return (
      <div
        aria-hidden
        data-slot="usage-loading"
        className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 sm:ps-11"
      >
        <div className="h-[30px] animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="h-[30px] animate-pulse rounded bg-muted motion-reduce:animate-none" />
      </div>
    );
  if (data?.state === "expired") return null;
  // A failed refresh keeps the last reading; with none, say so quietly.
  if (data?.state !== "ok" || (!data.fiveHour && !data.weekly))
    return (
      <p data-slot="usage-unavailable" className="mt-2 text-label text-muted-foreground sm:ps-11">
        <Trans>Usage unavailable right now</Trans>
      </p>
    );
  const meter = (label: string, window: SubscriptionUsageWindow | null) =>
    window ? (
      <UsageMeter
        key={label}
        label={label}
        percent={window.usedPercent}
        resetsAt={window.resetsAt}
      />
    ) : null;
  return (
    <UsageMeterGrid>
      {[meter(t`5-hour`, data.fiveHour), meter(t`Weekly`, data.weekly)]}
    </UsageMeterGrid>
  );
}

/** True when any of the subscription's limits is used up. */
export function subscriptionLimitReached(usage: SubscriptionUsage | undefined): boolean {
  if (usage?.state !== "ok") return false;
  return [usage.fiveHour, usage.weekly].some((window) => window && window.usedPercent >= 100);
}

export type ConnectionState = "connected" | "signin" | "limit" | "off";

const CHIP = {
  connected: "bg-success/12 text-success",
  signin: "bg-destructive/12 text-destructive",
  limit: "bg-warning/15 text-warning",
  off: "bg-muted text-muted-foreground",
} as const;

/** A switched-off row: everything but its switch and menu reads as muted. */
export const ROW_OFF = "opacity-60";

/** Connected / Needs sign-in / Limit reached / Off (locked), as a small colored pill. */
export function StatusChip({ state }: { state: ConnectionState }) {
  return (
    <span
      data-slot="connection-status"
      data-state={state}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-label leading-4 font-medium ${CHIP[state]}`}
    >
      {state === "off" ? (
        <Lock aria-hidden className="size-3" data-testid="connection-locked" />
      ) : (
        <span aria-hidden className="size-1.5 rounded-full bg-current" />
      )}
      {state === "connected" ? (
        <Trans>Connected</Trans>
      ) : state === "signin" ? (
        <Trans>Needs sign-in</Trans>
      ) : state === "off" ? (
        <Trans>Off</Trans>
      ) : (
        <Trans>Limit reached</Trans>
      )}
    </span>
  );
}

/**
 * A row's on/off switch, above the row's click target. Off keeps the connection and its place in
 * the order; bots skip it until it is on again.
 */
export function RowSwitch({
  label,
  checked,
  disabled,
  onCheckedChange,
  testId,
}: {
  /** What the switch turns on, such as "Use OpenAI". */
  label: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  testId?: string;
}) {
  return (
    <span
      className={`${ROW_ACTION} grid min-h-11 min-w-11 shrink-0 place-items-center`}
      data-no-drag
    >
      <Switch
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onCheckedChange(next)}
        data-testid={testId}
      />
    </span>
  );
}

/** The highlight a focused row shows, fading out after about two seconds. */
export const FOCUS_STYLE =
  "data-[focus=true]:animate-[provider-focus_2s_ease-out_1] motion-reduce:data-[focus=true]:animate-none motion-reduce:data-[focus=true]:bg-accent/60";

/** The leading tile every row shares, so names line up: an icon, or the name's first letter. */
export function RowTile({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="hidden size-8 shrink-0 place-items-center sm:grid rounded-lg bg-muted text-body-sm font-medium text-foreground uppercase transition-colors group-hover/row:bg-background motion-reduce:transition-none"
    >
      {children}
    </span>
  );
}

/** The title block every row shares: name, then the chip and a muted detail. */
export function ConnectionTitle({
  name,
  state,
  detail,
}: {
  name: ReactNode;
  state: ConnectionState;
  detail: ReactNode;
}) {
  return (
    <span className="min-w-0 flex-1">
      <span
        data-slot="connection-name"
        title={typeof name === "string" ? name : undefined}
        className="line-clamp-2 text-body-lg break-words text-foreground sm:block sm:truncate"
      >
        {name}
      </span>
      <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <StatusChip state={state} />
        <span data-slot="connection-detail" className="min-w-0 text-body-sm text-muted-foreground">
          {detail}
        </span>
      </span>
    </span>
  );
}
