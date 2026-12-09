// Krypton fork, October 2026: the composer's context ring. A small ring beside Send fills with how
// much of the model's context window this chat used at its latest answer; clicking it opens this
// chat's tokens, the limits of the connection that served it (a Claude or
// ChatGPT plan's windows, or a pointer to the provider) and the chat's quick settings (model,
// thinking, computer, voice). A popover on desktop, a bottom sheet on phones. The fill is never
// guessed: with no known number a group chat shows no ring and a bot chat an empty one.
import type { Bot, ThreadContextUsage } from "@krypton/contracts";
import type { ChatContextTone, ChatContextView, ChatLimits } from "@krypton/core";
import { chatContextView, chatLimits, formatTokenCount } from "@krypton/core";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@krypton/ui-web";
import { useIsMobile } from "@krypton/ui-web/hooks/use-mobile";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { ModelCredential } from "../lib/models/model-auth";
import { useSpaceQueries } from "../lib/query/query";
import { useSpaceRpc } from "../lib/query/space-rpc";
import { ChatProviderRow, PROVIDER_NAMES, providerFocusId } from "./krypton-chat-provider-row";
import type { ChatSettingsPatch } from "./krypton-chat-quick-settings";
import { ChatQuickSettings } from "./krypton-chat-quick-settings";
import { UsageMeter, useSubscriptionUsage } from "./krypton-subscription-usage";

export type ContextRingTarget = { botId: string } | { groupId: string };

const RING_SIZE = 24;
const STROKE = 3;
const RADIUS = (RING_SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const NO_ITEMS: never[] = [];

const RING_TONE: Record<ChatContextTone, string> = {
  normal: "text-foreground/60",
  warning: "text-warning",
  critical: "text-destructive",
};

/**
 * Reads the chat's usage, the catalog and the connections; refreshes after every run. Before the
 * first recorded answer, the bot's own connection says whose limits apply.
 */
export function useChatContext(
  target: ContextRingTarget,
  running: boolean,
  botCredentialId: string | null | undefined,
) {
  const rpc = useSpaceRpc();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const usageKey = queries.threads.contextUsage.queryKey({ input: target });
  const usage = useQuery({
    queryKey: usageKey,
    queryFn: (): Promise<ThreadContextUsage> => rpc.threads.contextUsage(target),
    retry: false,
  });
  const catalog = useQuery({
    queryKey: queries.models.list.queryKey(),
    queryFn: () => rpc.models.list(),
    enabled: Boolean(usage.data),
    staleTime: 5 * 60_000,
  });
  const credentials = useQuery({
    queryKey: queries.models.credentials.queryKey(),
    queryFn: () => rpc.models.credentials(),
    enabled: Boolean(usage.data?.modelCredentialId || botCredentialId),
    staleTime: 60_000,
  });
  // A finished run has new numbers.
  const wasRunning = useRef(running);
  const keyText = JSON.stringify(usageKey);
  useEffect(() => {
    if (wasRunning.current && !running)
      void queryClient.invalidateQueries({ queryKey: JSON.parse(keyText) });
    wasRunning.current = running;
  }, [running, queryClient, keyText]);
  const credentialList = credentials.data ?? NO_ITEMS;
  const credentialId = usage.data?.modelCredentialId || botCredentialId || null;
  const credential = credentialList.find((entry) => entry.id === credentialId);
  const view = chatContextView(usage.data, catalog.data, credentialList);
  // A connection still loading, removed or not named yet is "unavailable" (null).
  const limits: ChatLimits | null = view
    ? view.limits
    : credential
      ? chatLimits(credential, credential.provider)
      : null;
  return { view, credential, limits };
}

/** The ring itself: a faint track and an arc filled clockwise from the top. */
export function ContextRingGlyph({ percent, tone }: { percent: number; tone: ChatContextTone }) {
  const filled = Math.min(100, Math.max(0, percent));
  return (
    <svg
      aria-hidden
      width={RING_SIZE}
      height={RING_SIZE}
      viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
      className={`-rotate-90 ${RING_TONE[tone]}`}
    >
      <circle
        cx={RING_SIZE / 2}
        cy={RING_SIZE / 2}
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.18}
        strokeWidth={STROKE}
      />
      <circle
        data-slot="context-ring-arc"
        cx={RING_SIZE / 2}
        cy={RING_SIZE / 2}
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - filled / 100)}
        className="transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none"
      />
    </svg>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-label font-medium tracking-wide text-muted-foreground uppercase">
      {children}
    </h3>
  );
}

function SubscriptionLimits({ credential }: { credential: ModelCredential }) {
  const { t } = useLingui();
  const { data, isPending } = useSubscriptionUsage(credential);
  if (isPending)
    return (
      <div
        aria-hidden
        className="h-[30px] animate-pulse rounded bg-muted motion-reduce:animate-none"
      />
    );
  if (data?.state === "expired")
    return (
      <p className="text-body-sm text-destructive">
        <Trans>This sign-in needs to be connected again.</Trans>
      </p>
    );
  if (data?.state !== "ok" || (!data.fiveHour && !data.weekly))
    return (
      <p className="text-body-sm text-muted-foreground">
        <Trans>Usage unavailable right now</Trans>
      </p>
    );
  return (
    <div className="flex flex-col gap-3">
      {data.fiveHour ? (
        <UsageMeter
          label={t`5-hour`}
          percent={data.fiveHour.usedPercent}
          resetsAt={data.fiveHour.resetsAt}
        />
      ) : null}
      {data.weekly ? (
        <UsageMeter
          label={t`Weekly`}
          percent={data.weekly.usedPercent}
          resetsAt={data.weekly.resetsAt}
        />
      ) : null}
    </div>
  );
}

function ProviderLimits({ limits }: { limits: Extract<ChatLimits, { kind: "provider" }> }) {
  const name = PROVIDER_NAMES[limits.provider] ?? limits.provider;
  return (
    <div className="flex flex-col gap-1.5 text-body-sm text-muted-foreground">
      <p>
        <Trans>Limits are managed by {name}.</Trans>
      </p>
      {limits.url ? (
        <a
          href={limits.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex w-fit items-center gap-1 rounded-sm text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <Trans>Open {name} usage</Trans>
          <ArrowUpRight aria-hidden size={13} />
        </a>
      ) : null}
    </div>
  );
}

/** The popover body, exported for tests. */
export function ContextUsageDetails({
  view,
  credential,
  limits = view?.limits ?? null,
  onOpenUsage,
}: {
  /** Null before the chat has a recorded answer: only the plan limits and the link show. */
  view: ChatContextView | null;
  credential?: ModelCredential | undefined;
  /** Whose limits apply; null when a named connection cannot be read yet. */
  limits?: ChatLimits | null;
  /** The Providers row to open: the connection's id. */
  onOpenUsage: (credentialId?: string | null) => void;
}) {
  const { t, i18n } = useLingui();
  const locale = i18n.locale || "en";
  return (
    <div className="flex flex-col gap-4">
      {view ? (
        <section className="flex flex-col gap-2">
          <SectionTitle>
            <Trans>This chat</Trans>
          </SectionTitle>
          <UsageMeter
            label={t`Context`}
            percent={view.percent}
            extra={t`${formatTokenCount(view.usedTokens, locale)} of ${formatTokenCount(view.contextWindow, locale)} tokens`}
          />
          {view.tone !== "normal" ? (
            <p data-slot="context-full-hint" className="text-body-sm text-muted-foreground">
              <Trans>
                This chat is nearly full. Older messages are summarized automatically; clear the
                conversation for a fresh start.
              </Trans>
            </p>
          ) : null}
        </section>
      ) : null}
      <section className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <SectionTitle>
            <Trans>Your limits</Trans>
          </SectionTitle>
          <button
            type="button"
            onClick={() => onOpenUsage(providerFocusId(limits, credential))}
            className="rounded-sm text-body-sm font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <Trans>See all</Trans>
          </button>
        </div>
        {!limits ? (
          <p className="text-body-sm text-muted-foreground">
            <Trans>Usage unavailable right now</Trans>
          </p>
        ) : limits.kind === "subscription" && credential ? (
          <SubscriptionLimits credential={credential} />
        ) : limits.kind === "provider" ? (
          <ProviderLimits limits={limits} />
        ) : null}
      </section>
    </div>
  );
}

/**
 * Sits in the composer's action row, just before Send: the spot Claude uses for the same ring.
 * Krypton's model is a chat setting, not a composer control, so Send is its nearest neighbor.
 */
export function ContextRing({
  target,
  running,
  onOpenUsage,
  bot,
  onSaveBot,
  onOpenChatSettings,
  floating = false,
}: {
  target: ContextRingTarget;
  running: boolean;
  onOpenUsage: (credentialId?: string | null) => void;
  /** A one-to-one chat's bot: its quick settings join the popover, and the ring always shows. */
  bot?: Bot | undefined;
  onSaveBot?: (patch: ChatSettingsPatch) => Promise<void>;
  onOpenChatSettings?: () => void;
  /** In the phone's top bar: the frosted surface of the header's other floating buttons. */
  floating?: boolean;
}) {
  const { t } = useLingui();
  const { view, credential, limits } = useChatContext(target, running, bot?.modelCredentialId);
  const [open, setOpen] = useState(false);
  const isMobile = useIsMobile();
  const settings = bot && onSaveBot && onOpenChatSettings;
  if (!view && !settings) return null;
  const close = (then: () => void) => () => {
    setOpen(false);
    then();
  };
  const body = (
    <div className="flex flex-col gap-4">
      <ContextUsageDetails
        view={view}
        credential={credential}
        limits={limits}
        onOpenUsage={(credentialId) => {
          setOpen(false);
          onOpenUsage(credentialId);
        }}
      />
      {settings ? (
        <section className="flex flex-col gap-1 border-t border-border pt-3">
          <SectionTitle>
            <Trans>Chat settings</Trans>
          </SectionTitle>
          <ChatQuickSettings
            bot={bot}
            onSave={onSaveBot}
            onOpenAll={close(onOpenChatSettings)}
            afterModel={
              <ChatProviderRow
                limits={limits}
                credential={credential}
                onOpen={(focusId) => {
                  setOpen(false);
                  onOpenUsage(focusId);
                }}
              />
            }
          />
        </section>
      ) : null}
    </div>
  );
  const triggerProps = {
    "data-testid": "context-ring",
    "data-tone": view?.tone ?? "normal",
    "aria-label": view ? t`Context ${view.percent}% used` : t`Chat settings and usage`,
    className: `app-no-drag grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:bg-accent motion-reduce:transition-none${floating ? " border border-border bg-muted/90 backdrop-blur" : ""}`,
    children: <ContextRingGlyph percent={view?.percent ?? 0} tone={view?.tone ?? "normal"} />,
  };
  // Phones get a bottom sheet: the same content, thumb-reachable, scrolling when tall.
  if (isMobile)
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger {...triggerProps} />
        <SheetContent
          side="bottom"
          className="max-h-[85dvh] gap-0 overflow-y-auto rounded-t-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          <SheetTitle className="sr-only">{t`Chat settings and usage`}</SheetTitle>
          {body}
        </SheetContent>
      </Sheet>
    );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger {...triggerProps} />
      <PopoverContent
        side={floating ? "bottom" : "top"}
        align="end"
        sideOffset={8}
        aria-label={t`Chat settings and usage`}
        className="max-h-(--available-height) w-[min(20rem,calc(100vw-2rem))] gap-0 overflow-y-auto p-4"
      >
        {body}
      </PopoverContent>
    </Popover>
  );
}
