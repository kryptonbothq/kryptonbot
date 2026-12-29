// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
// Krypton fork, October 2026: on the desktop app the right-hand actions sit below the window buttons; the title stays in the top row.
import type { Bot, Group, ThreadSnapshot } from "@krypton/contracts";
import { MEETING_CALENDAR_RETURN_PARAM } from "@krypton/contracts";
import { meetingDestination, shownBotThreadId } from "@krypton/core";
import { BotAvatar, Button, cn, GroupAvatar } from "@krypton/ui-web";
import { useLingui } from "@lingui/react/macro";
import { ArrowLeft, Gift, Menu, Monitor, Video } from "lucide-react";
import type { ReactNode } from "react";
import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useBilling } from "../../../components/billing/SubscriptionGate";
import { lazyOverlay } from "../../../components/ErrorBoundary";
import { IconTooltip } from "../../../components/IconTooltip";
import { WindowChrome } from "../../../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../../../lib/platform/desktop";
import { usePreloadRecoveryState } from "../../../lib/platform/preload-recovery";
import { AvatarDownloadMenu } from "../bots/avatar-download-menu";
import { InviteDialog } from "../organization-dialogs";
import { ChatCartButton } from "./chat-cart";
import { MessagePinsMenu } from "./message-pins";

const MeetingsDialog = lazyOverlay(() =>
  import("../meetings/meetings-dialog").then((module) => module.default),
);

/** The floating header over the transcript: navigation, the chat's name, meetings and invite. */
export function ChatHeader({
  inGroup,
  active,
  activeGroup,
  activeSnapshot,
  panelOpen,
  computerOpen,
  onBack,
  onOpenNavigation,
  onTogglePanel,
  onToggleComputer,
  trailing,
}: {
  inGroup: boolean;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  activeSnapshot: ThreadSnapshot | null;
  panelOpen: boolean;
  /** Krypton fork hook: the sidebar is open on its Computer tab. */
  computerOpen: boolean;
  onBack?: () => void;
  onOpenNavigation: () => void;
  onTogglePanel: () => void;
  /** Krypton fork hook: open or close the sidebar on the Computer tab. */
  onToggleComputer: (bot: Bot) => void;
  /** Phones only: the context ring, at the end corner (top-left in right-to-left). */
  trailing?: ReactNode;
}) {
  const { t } = useLingui();
  const computerBot = inGroup ? undefined : active;
  const referral = useBilling().status?.referral;
  const [inviteOpen, setInviteOpen] = useState(false);
  const macChrome = windowChromeKind(desktopBridge()) === "darwin";
  return (
    <div
      data-testid="chat-header"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 grid grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-2 px-3 pt-2 pb-3 md:px-[22px] [&_button]:pointer-events-auto"
    >
      <div className="flex items-center gap-2">
        {macChrome ? <WindowChrome className="md:hidden" /> : null}
        <Button
          variant="floating"
          size="icon-lg"
          data-navigation-trigger=""
          aria-label={onBack ? t`Back` : t`Open navigation`}
          onClick={onBack ?? onOpenNavigation}
          className={onBack ? "app-no-drag" : "app-no-drag md:hidden"}
        >
          {onBack ? (
            <ArrowLeft className="size-4" />
          ) : (
            <Menu strokeWidth={1.75} className="size-4" />
          )}
        </Button>
      </div>
      {/* With no bot or group the chip has nothing to open, so it is left out. */}
      {inGroup || active ? (
        <Button
          variant="floating"
          size="lg"
          data-testid="bot-settings-trigger"
          aria-expanded={panelOpen}
          onClick={onTogglePanel}
          className="app-no-drag min-w-0 gap-2 ps-1.5 pe-3.5"
        >
          {inGroup ? (
            <GroupAvatar
              members={activeSnapshot?.members ?? activeGroup?.members ?? []}
              size={26}
            />
          ) : active ? (
            <AvatarDownloadMenu name={active.name}>
              <BotAvatar
                isPrimary={active.isPrimary}
                avatarSet={active.avatarSet}
                color={active.color}
                identity={active.id}
                size={26}
                status={active.status}
              />
            </AvatarDownloadMenu>
          ) : null}
          <span className="min-w-0">
            <span className="block truncate text-body-lg font-medium text-foreground" dir="auto">
              {inGroup
                ? (activeGroup?.name ?? activeSnapshot?.groupName ?? t`Group`)
                : active?.name}
            </span>
          </span>
          {onBack ? (
            <span className="shrink-0 text-label text-muted-foreground">{t`Thread`}</span>
          ) : null}
        </Button>
      ) : (
        <div />
      )}
      {/* Under the desktop caption buttons (--titlebar-height is 0 in browsers and on macOS). */}
      <div className="flex translate-y-[var(--titlebar-height)] items-center justify-self-end gap-2 md:gap-1">
        <MessagePinsMenu />
        <ChatCartButton />
        {/* Krypton fork hook: the floating Agent computer button upstream removed. */}
        {computerBot ? (
          <IconTooltip label={t`Agent computer`} side="bottom">
            <Button
              variant="floating"
              size="icon-lg"
              data-testid="computer-button"
              aria-label={t`Agent computer`}
              aria-pressed={computerOpen}
              onClick={() => onToggleComputer(computerBot)}
              className={cn("app-no-drag", trailing && "max-md:hidden")}
            >
              <Monitor strokeWidth={1.6} className="size-[18px]" />
            </Button>
          </IconTooltip>
        ) : null}
        {trailing ? (
          // Phones: one floating pill holds the context ring | divider | computer button.
          // Children are borderless 32px circles inside the 36px pill, each with an invisible 40px hit area.
          <div
            data-testid="header-end-pill"
            className="flex items-center max-md:h-9 max-md:rounded-full max-md:border max-md:border-border max-md:bg-muted/90 max-md:px-0.5 max-md:backdrop-blur max-md:empty:hidden md:contents [&>:first-child]:max-md:relative [&>:first-child]:max-md:size-8 [&>:first-child]:max-md:after:absolute [&>:first-child]:max-md:after:-inset-1 [&>:first-child]:max-md:after:content-['']"
          >
            {trailing}
            {computerBot ? (
              <>
                <span aria-hidden className="mx-0.5 h-5 w-px bg-border/70 md:hidden" />
                <button
                  type="button"
                  data-testid="computer-button-inline"
                  aria-label={t`Agent computer`}
                  aria-pressed={computerOpen}
                  onClick={() => onToggleComputer(computerBot)}
                  className="app-no-drag relative grid size-8 shrink-0 place-items-center rounded-full text-foreground/75 outline-none transition-colors hover:bg-accent after:absolute after:-inset-1 after:content-[''] focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent aria-pressed:bg-accent/60 aria-pressed:text-foreground motion-reduce:transition-none md:hidden"
                >
                  <Monitor strokeWidth={1.6} className="size-[18px]" />
                </button>
              </>
            ) : null}
          </div>
        ) : null}
        {!inGroup && active ? (
          <MeetingsControl
            key={active.id}
            bot={meetingDestination(
              active,
              shownBotThreadId(active.id, activeSnapshot, active.threadId),
            )}
          />
        ) : null}
        {referral && !inGroup && active ? (
          <IconTooltip label={t`Invite a friend`}>
            <Button
              variant="floating"
              size="icon-lg"
              aria-label={t`Invite a friend`}
              onClick={() => setInviteOpen(true)}
              className="app-no-drag"
            >
              <Gift strokeWidth={1.75} className="size-4" />
            </Button>
          </IconTooltip>
        ) : null}
      </div>
      {referral && inviteOpen ? (
        <Suspense>
          <InviteDialog referral={referral} onClose={() => setInviteOpen(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}

function MeetingsControl({ bot }: { bot: ReturnType<typeof meetingDestination> }) {
  const botId = bot.id;
  const { t } = useLingui();
  const { botId: routeBotId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const returningToCalendar =
    routeBotId === botId && searchParams.get(MEETING_CALENDAR_RETURN_PARAM) === "1";
  const [view, setView] = usePreloadRecoveryState<"closed" | "meetings" | "calendar">(
    `meetings:${botId}`,
    returningToCalendar ? "calendar" : "closed",
  );
  useEffect(() => {
    if (!returningToCalendar) return;
    setView("calendar");
    const next = new URLSearchParams(searchParams);
    next.delete(MEETING_CALENDAR_RETURN_PARAM);
    setSearchParams(next, { replace: true });
  }, [returningToCalendar, searchParams, setSearchParams, setView]);
  return (
    <>
      <IconTooltip label={t`Meetings`}>
        <Button
          variant="floating"
          size="icon-lg"
          aria-label={t`Meetings`}
          onClick={() => setView("meetings")}
          className="app-no-drag"
        >
          <Video strokeWidth={1.75} className="size-4" />
        </Button>
      </IconTooltip>
      {view !== "closed" ? (
        <Suspense>
          <MeetingsDialog
            bot={bot}
            showCalendar={view === "calendar"}
            onToggleCalendar={() => setView(view === "calendar" ? "meetings" : "calendar")}
            onClose={() => setView("closed")}
          />
        </Suspense>
      ) : null}
    </>
  );
}
