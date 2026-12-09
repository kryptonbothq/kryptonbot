// Krypton fork, October 2026: Bot Marketplace (modal and page) and the MCP app catalog cards.
// Presets are created through Chief: the marketplace sends Chief a request, and Chief creates the
// bot with the best model and effort for the user's model connections.
// 2026-11-04 (owner): team cards after Chief; one Add asks Chief for every member bot still
// missing, and their details list the member bots.
// 2026-11-04 (owner): team cards show a stack of member faces, developers and QA mixed, and "+N".
// 2026-11-04 (owner 2026-10-28, "missing computer box and what included for the agent"): Chief's
// card and details show what Chief gets: its own computer, apps and memory. A part the plan does
// not include shows a lock, so nothing is promised that the account does not have.
import type { Bot } from "@krypton/contracts";
import { kryptonChiefRequest, kryptonChiefTeamRequest } from "@krypton/core";
import {
  Badge,
  BotAvatar,
  Button,
  buttonVariants,
  CommandItem,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Switch,
} from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  Blocks,
  Brain,
  Check,
  ChevronLeft,
  Clock,
  Lock,
  Monitor,
  Search,
  Sparkles,
  Store,
} from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, UNSAFE_NavigationContext } from "react-router-dom";
import { readComposerDraft, writeComposerDraft } from "../lib/composer/composer-draft";
import type { KryptonApp, KryptonBotPreset, KryptonPresetFilter } from "../lib/krypton-catalog";
import {
  CHIEF_NAME,
  CHIEF_PRESET,
  CHIEF_SPAWN_KEY,
  filterPresets,
  KRYPTON_MARKETPLACE_PRESETS,
  KRYPTON_PRESET_CATEGORIES,
  presetAppNames,
  presetCreated,
  presetInstructions,
} from "../lib/krypton-catalog";
import { queryClient } from "../lib/query/query";
import { rpc } from "../lib/query/rpc";
import { errorText } from "../lib/query/user-error";

type BotRow = Pick<Bot, "id" | "name" | "spawnKey">;

const AUTO_SEND_KEY = "krypton.marketplace.autoSend";

/** Send the request to Chief right away (default), or leave it in Chief's composer to edit. */
export function readMarketplaceAutoSend(): boolean {
  try {
    return localStorage.getItem(AUTO_SEND_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeMarketplaceAutoSend(value: boolean): void {
  try {
    localStorage.setItem(AUTO_SEND_KEY, value ? "1" : "0");
  } catch {
    // Without storage the choice lasts for this page only.
  }
}

// ponytail: requests live for this page load; the bot list is the lasting record once Chief acts.
const requestedKeys = new Set<string>();

/**
 * When a team (and its member keys) was last asked for. It stays "Sent to Chief" for a while
 * Chief creates up to 35 bots; after that, a team Chief only partly made offers Add again for the
 * rest (the request then names only those).
 */
const teamRequestedAt = new Map<string, number>();
const TEAM_REQUEST_MS = 10 * 60 * 1000;

function teamRecentlyRequested(key: string): boolean {
  const at = teamRequestedAt.get(key);
  return at !== undefined && Date.now() - at < TEAM_REQUEST_MS;
}

/** Put a request in Chief's composer, after anything already drafted there. */
function prefillChief(chiefId: string, text: string): void {
  const key = `bot:${chiefId}`;
  const current = readComposerDraft(key).trim();
  writeComposerDraft(key, current ? `${current}\n\n${text}` : text);
}

/**
 * navigate() inside a router, a no-op outside one: the New bot dialog also renders bare in
 * upstream unit tests.
 */
export function useOptionalNavigate(): (to: string) => void {
  const navigator = useContext(UNSAFE_NavigationContext)?.navigator;
  return useCallback((to: string) => navigator?.push(to), [navigator]);
}

/** The space's bots, and adding a preset: Chief directly, every other preset through Chief. */
export function useKryptonPresets(
  options: { openChief?: boolean; onRequested?: (chiefId: string) => void } = {},
) {
  const { openChief = true, onRequested } = options;
  const { t, i18n } = useLingui();
  const navigate = useOptionalNavigate();
  const [bots, setBots] = useState<BotRow[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoSend, setAutoSendState] = useState(readMarketplaceAutoSend);
  const [, setRequestedVersion] = useState(0);

  useEffect(() => {
    let live = true;
    rpc.bots
      .list()
      .then((list) => live && setBots(list))
      .catch(() => live && setBots([]));
    return () => {
      live = false;
    };
  }, []);

  const createPreset = useCallback(
    async (preset: KryptonBotPreset): Promise<BotRow> => {
      const bot = await rpc.bots.create({
        name: preset.spawnKey === CHIEF_SPAWN_KEY ? CHIEF_NAME : i18n._(preset.name),
        description: i18n._(preset.description),
        instructions: presetInstructions(preset),
        notifyOnFinish: true,
        fleetManagement: preset.fleetManagement,
        computerMode: "team",
        color: preset.avatar,
        spawnKey: preset.spawnKey,
      });
      // Skills are a nicety: a missing slug must not undo the bot.
      await Promise.allSettled(
        preset.skills.map((slug) => rpc.agentSkills.bundled.attach({ botId: bot.id, slug })),
      );
      setBots((list) => [...(list ?? []).filter((row) => row.id !== bot.id), bot]);
      void queryClient.invalidateQueries();
      return bot;
    },
    [i18n],
  );

  const add = useCallback(
    async (
      preset: KryptonBotPreset,
      options: { name?: string; rethrow?: boolean } = {},
    ): Promise<BotRow | null> => {
      setPending(preset.id);
      setError(null);
      try {
        if (preset.spawnKey === CHIEF_SPAWN_KEY) return await createPreset(preset);
        // A click before the bot list loads reads it first: no second Chief, no bot asked twice.
        let known: readonly BotRow[] | null = bots;
        if (!known) {
          const list = await rpc.bots.list();
          setBots(list);
          known = list;
        }
        const chief =
          known.find((bot) => presetCreated(CHIEF_PRESET, [bot])) ??
          (await createPreset(CHIEF_PRESET));
        const label = options.name?.trim() || i18n._(preset.name);
        // A team asks only for the members still missing, by the names the user saw.
        const text = preset.members
          ? kryptonChiefTeamRequest(
              preset.source,
              preset.members
                .filter((member) => !presetCreated(member, known))
                .map((member) => ({ ...member.source, name: i18n._(member.name) })),
              label,
            )
          : kryptonChiefRequest(preset.source, label);
        if (autoSend) {
          await rpc.threads.send({
            botId: chief.id,
            clientNonce: `krypton-preset:${preset.id}:${crypto.randomUUID()}`,
            text,
          });
        } else {
          prefillChief(chief.id, text);
        }
        if (preset.members) {
          const now = Date.now();
          for (const key of [preset.spawnKey, ...preset.members.map((member) => member.spawnKey)])
            teamRequestedAt.set(key, now);
        } else {
          requestedKeys.add(preset.spawnKey);
        }
        setRequestedVersion((version) => version + 1);
        onRequested?.(chief.id);
        if (openChief) navigate(`/app/${chief.id}`);
        return chief;
      } catch (err) {
        if (options.rethrow) throw err;
        setError(errorText(err, t`Could not send the request to Chief`));
        return null;
      } finally {
        setPending(null);
      }
    },
    [autoSend, bots, createPreset, i18n, navigate, onRequested, openChief, t],
  );

  return {
    loading: bots === null,
    created: (preset: KryptonBotPreset) => presetCreated(preset, bots ?? []),
    requested: (preset: KryptonBotPreset) =>
      (requestedKeys.has(preset.spawnKey) || teamRecentlyRequested(preset.spawnKey)) &&
      !presetCreated(preset, bots ?? []),
    botFor: (preset: KryptonBotPreset) =>
      (bots ?? []).find((bot) => presetCreated(preset, [bot])) ?? null,
    pending,
    error,
    add,
    autoSend,
    setAutoSend: (value: boolean) => {
      writeMarketplaceAutoSend(value);
      setAutoSendState(value);
    },
  };
}

export type KryptonPresets = ReturnType<typeof useKryptonPresets>;

/** The preset's real bot face, the same avatar the created bot gets; a team shows two faces. */
export function PresetAvatar({ preset, size = 40 }: { preset: KryptonBotPreset; size?: number }) {
  const [first, ...rest] = preset.members ?? [];
  const second = rest.find((member) => member.avatar !== first?.avatar);
  if (!first || !second)
    return <BotAvatar color={preset.avatar} identity={preset.id} size={size} />;
  const face = Math.round(size * 0.72);
  return (
    <span
      aria-hidden="true"
      data-testid={`preset-${preset.id}-faces`}
      className="relative block shrink-0"
      style={{ width: size, height: size }}
    >
      <span className="absolute start-0 top-0">
        <BotAvatar color={first.avatar} identity={first.id} size={face} />
      </span>
      <span className="absolute end-0 bottom-0 rounded-full ring-2 ring-card">
        <BotAvatar color={second.avatar} identity={second.id} size={face} />
      </span>
    </span>
  );
}

const TEAM_FACES = 5;

/** A team card's member faces: developers and QA testers taking turns, then "+N" for the rest. */
function TeamFaces({ team }: { team: KryptonBotPreset }) {
  const members = team.members ?? [];
  const count = members.length;
  if (!count) return null;
  // Ids are `${team.id}-dev-N` / `${team.id}-qa-N`; the team id itself can contain "-dev-".
  const isDev = (member: { id: string }) => member.id.startsWith(`${team.id}-dev-`);
  const devs = members.filter(isDev);
  const testers = members.filter((member) => !isDev(member));
  const mixed = Array.from({ length: Math.max(devs.length, testers.length) }, (_, index) => [
    devs[index],
    testers[index],
  ])
    .flat()
    .filter((member) => member !== undefined);
  const shown = mixed.slice(0, TEAM_FACES);
  const more = count - shown.length;
  return (
    <span className="flex min-w-0 items-center">
      <span className="sr-only">
        <Trans>Bots in this team ({count})</Trans>
      </span>
      <span
        aria-hidden="true"
        data-testid={`preset-${team.id}-stack`}
        className="flex min-w-0 items-center"
      >
        {shown.map((member, index) => (
          <span
            key={member.id}
            data-team-face={member.id}
            className={`shrink-0 rounded-full ring-2 ring-card ${index ? "-ms-1.5" : ""}`}
          >
            <BotAvatar color={member.avatar} identity={member.id} size={22} />
          </span>
        ))}
        {more > 0 ? (
          <span className="-ms-1.5 inline-flex h-[22px] min-w-[22px] shrink-0 items-center justify-center rounded-full bg-muted px-1 text-caption font-medium tabular-nums text-muted-foreground ring-2 ring-card">
            +{more}
          </span>
        ) : null}
      </span>
    </span>
  );
}

/** A team's bots, each with the state the marketplace shows for it. */
function TeamMembers({ team, state }: { team: KryptonBotPreset; state: KryptonPresets }) {
  const { i18n } = useLingui();
  const members = team.members ?? [];
  const count = members.length;
  return (
    <div className="text-body-sm">
      <div className="mb-1.5 font-medium">
        <Trans>Bots in this team ({count})</Trans>
      </div>
      <ul data-testid="team-members" className="grid gap-2 sm:grid-cols-2">
        {members.map((member) => {
          const created = state.created(member);
          const requested = !created && state.requested(member);
          return (
            <li
              key={member.id}
              data-testid={`team-member-${member.id}`}
              className={`flex min-w-0 items-center gap-2.5 rounded-xl border p-2.5 ${created || requested ? "border-primary/60 bg-primary/5" : "border-border bg-card"}`}
            >
              <PresetAvatar preset={member} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{i18n._(member.name)}</span>
                <span className="block truncate text-label text-muted-foreground">
                  {i18n._(member.description)}
                </span>
              </span>
              {created ? (
                <Badge variant="secondary" className="shrink-0">
                  <Check aria-hidden="true" />
                  <Trans>Created</Trans>
                </Badge>
              ) : requested ? (
                <Badge variant="outline" className="shrink-0">
                  <Clock aria-hidden="true" />
                  <Trans>Sent to Chief</Trans>
                </Badge>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * What Chief gets. This edition has no plans, so everything is there: its own computer, apps
 * (custom MCP servers too) and memory.
 */
export function useChiefIncludes() {
  const { t } = useLingui();
  return [
    { key: "computer", icon: Monitor, label: t`Own computer`, included: true },
    { key: "apps", icon: Blocks, label: t`Apps`, included: true },
    { key: "memory", icon: Brain, label: t`Memory`, included: true },
  ] as const;
}

/** Chief's "includes" chips: inside a card button, so only phrasing content (spans). */
function ChiefIncludes({ className = "" }: { className?: string }) {
  const items = useChiefIncludes();
  return (
    <span className={`flex flex-wrap items-center gap-1 ${className}`} data-testid="chief-includes">
      <span className="sr-only">
        <Trans>Chief gets:</Trans>
      </span>
      {items.map(({ key, icon: Icon, label }) => (
        <span
          key={key}
          data-included="true"
          className="inline-flex h-5 items-center gap-1 rounded-full border border-primary/30 bg-primary/5 px-1.5 text-caption font-medium text-foreground"
        >
          <Icon size={11} aria-hidden="true" />
          {label}
        </span>
      ))}
    </span>
  );
}

function NewBadge() {
  return (
    <Badge variant="outline" className="h-4.5 px-1.5 text-caption uppercase tracking-wide">
      <Trans>New</Trans>
    </Badge>
  );
}

/** Created, Requested, or the Add button that sends the preset to Chief. */
function PresetAction({
  preset,
  created,
  requested,
  pending,
  onAdd,
  size = "sm",
}: {
  preset: KryptonBotPreset;
  created: boolean;
  requested: boolean;
  pending: boolean;
  onAdd: () => void;
  size?: "sm" | "default";
}) {
  const { t, i18n } = useLingui();
  const name = i18n._(preset.name);
  if (created) {
    return (
      <Badge variant="secondary" data-testid={`preset-${preset.id}-created`}>
        <Check aria-hidden="true" />
        <Trans>Created</Trans>
      </Badge>
    );
  }
  if (requested) {
    return (
      <Badge variant="outline" data-testid={`preset-${preset.id}-requested`}>
        <Clock aria-hidden="true" />
        <Trans>Sent to Chief</Trans>
      </Badge>
    );
  }
  return (
    <Button
      size={size}
      variant={preset.spawnKey === CHIEF_SPAWN_KEY ? "default" : "outline"}
      disabled={pending}
      aria-label={t`Add ${name}`}
      onClick={onAdd}
    >
      {pending ? <Trans>Adding…</Trans> : <Trans>Add</Trans>}
    </Button>
  );
}

export function PresetCard({
  preset,
  created,
  requested = false,
  pending,
  onAdd,
  onDetails,
  layout = "row",
}: {
  preset: KryptonBotPreset;
  created: boolean;
  requested?: boolean;
  pending: boolean;
  onAdd: () => void;
  onDetails: () => void;
  layout?: "row" | "grid";
}) {
  const { i18n } = useLingui();
  const chief = preset.spawnKey === CHIEF_SPAWN_KEY;
  return (
    <li
      data-testid={`preset-${preset.id}`}
      className={`flex flex-col rounded-xl border border-border bg-card p-3 transition-colors hover:border-foreground/25 ${layout === "row" ? "w-[13.25rem] shrink-0 snap-start" : "min-w-0"}`}
    >
      <div className="flex items-start justify-between gap-2">
        <PresetAvatar preset={preset} />
        {preset.isNew ? <NewBadge /> : null}
      </div>
      <button
        type="button"
        data-preset-card=""
        onClick={onDetails}
        className="mt-2.5 min-w-0 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="block truncate text-body font-medium">{i18n._(preset.name)}</span>
        <span className="mt-0.5 line-clamp-2 min-h-8 text-label leading-4 text-muted-foreground">
          {i18n._(preset.description)}
        </span>
        {chief ? <ChiefIncludes className="mt-2" /> : null}
      </button>
      {preset.members ? (
        <span className="mt-2 flex">
          <TeamFaces team={preset} />
        </span>
      ) : null}
      <div className="mt-auto flex items-center justify-end gap-2 pt-3">
        <PresetAction
          preset={preset}
          created={created}
          requested={requested}
          pending={pending}
          onAdd={onAdd}
        />
      </div>
    </li>
  );
}

/** Arrow keys, Home and End move focus along a row of cards and keep the focused one in view. */
export function moveCardFocus(event: KeyboardEvent<HTMLElement>, selector: string) {
  const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
  const keys: Record<string, number | "first" | "last"> = {
    ArrowRight: rtl ? -1 : 1,
    ArrowLeft: rtl ? 1 : -1,
    Home: "first",
    End: "last",
  };
  const step = keys[event.key];
  if (step === undefined) return;
  const cards = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(selector)];
  const index = cards.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    step === "first"
      ? 0
      : step === "last"
        ? cards.length - 1
        : Math.min(cards.length - 1, Math.max(0, (index < 0 ? -step : index) + step));
  const target = cards[next];
  if (!target) return;
  event.preventDefault();
  target.focus();
  target.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" });
}

/** One horizontal row: scrolls with the trackpad, swipe or arrow keys, fading at the far edge. */
function PresetRow({ children, fadeClass }: { children: ReactNode; fadeClass: string }) {
  const ref = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const row = ref.current;
    if (!row) return;
    setMore(Math.abs(row.scrollLeft) + row.clientWidth < row.scrollWidth - 4);
  }, []);
  // Filtering changes the content width, so measure after every render.
  useEffect(measure);
  useEffect(() => {
    const row = ref.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [measure]);
  return (
    <div className="relative -mx-1">
      <ul
        ref={ref}
        data-testid="preset-row"
        onScroll={measure}
        onKeyDown={(event) => moveCardFocus(event, "[data-preset-card]")}
        className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto scroll-smooth px-1 pb-2 [scrollbar-width:thin]"
      >
        {children}
      </ul>
      {more ? (
        <div
          aria-hidden="true"
          data-testid="preset-row-fade"
          className={`pointer-events-none absolute inset-y-0 end-0 w-14 from-transparent ltr:bg-gradient-to-r rtl:bg-gradient-to-l ${fadeClass}`}
        />
      ) : null}
    </div>
  );
}

function DetailList({ label, items }: { label: ReactNode; items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <div className="text-body-sm">
      <div className="mb-1.5 font-medium">{label}</div>
      <ul className="flex flex-wrap gap-1">
        {items.map((item) => (
          <li key={item}>
            <Badge variant="outline" className="h-auto whitespace-normal" dir="ltr">
              {item}
            </Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Chief's details: each part it gets, in one line of plain words. */
function ChiefIncludesDetail() {
  const items = useChiefIncludes();
  const text: Record<(typeof items)[number]["key"], ReactNode> = {
    computer: (
      <Trans>Its own computer to run code, browse websites and keep files between chats.</Trans>
    ),
    apps: <Trans>Your connected apps and MCP servers, to act in the tools you use.</Trans>,
    memory: <Trans>Memory of your clients, preferences and past work across every chat.</Trans>,
  };
  return (
    <div className="text-body-sm" data-testid="chief-includes-detail">
      <div className="mb-1.5 font-medium">
        <Trans>What Chief gets</Trans>
      </div>
      <ul className="grid gap-2 sm:grid-cols-3">
        {items.map(({ key, icon: Icon, label }) => (
          <li
            key={key}
            data-included="true"
            className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5"
          >
            <span
              aria-hidden="true"
              className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-foreground"
            >
              <Icon size={15} />
            </span>
            <span className="min-w-0">
              <span className="block font-medium">{label}</span>
              <span className="block text-label leading-4 text-muted-foreground">{text[key]}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What a preset is and does, and what Chief will do with it. */
export function PresetDetails({
  preset,
  state,
  onBack,
}: {
  preset: KryptonBotPreset;
  state: KryptonPresets;
  onBack: () => void;
}) {
  const { t, i18n } = useLingui();
  const apps = presetAppNames(preset);
  const chief = preset.spawnKey === CHIEF_SPAWN_KEY;
  return (
    <section
      data-testid="preset-details"
      aria-labelledby="preset-details-title"
      className="min-w-0"
    >
      <Button variant="ghost" size="sm" className="-ms-2 mb-2" onClick={onBack}>
        <ChevronLeft className="rtl:rotate-180" aria-hidden="true" />
        <Trans>All bots</Trans>
      </Button>
      <div className="flex items-start gap-3">
        <PresetAvatar preset={preset} size={52} />
        <div className="min-w-0 flex-1">
          <h3
            id="preset-details-title"
            className="flex items-center gap-2 text-body-lg font-medium"
          >
            <span className="truncate">{i18n._(preset.name)}</span>
            {preset.isNew ? <NewBadge /> : null}
          </h3>
          <p className="text-body text-muted-foreground">{i18n._(preset.description)}</p>
        </div>
      </div>
      <div className="mt-4 grid gap-4">
        {chief ? <ChiefIncludesDetail /> : null}
        {preset.members ? (
          <TeamMembers team={preset} state={state} />
        ) : (
          <div className="text-body-sm">
            <div className="mb-1.5 font-medium">
              <Trans>Instructions</Trans>
            </div>
            <p
              className="max-h-36 overflow-y-auto rounded-lg bg-muted/50 p-3 leading-5 text-muted-foreground"
              dir="ltr"
            >
              {preset.instructions}
            </p>
          </div>
        )}
        <DetailList label={<Trans>Skills</Trans>} items={preset.skills} />
        <DetailList label={<Trans>Apps</Trans>} items={apps} />
        <DetailList label={<Trans>Routines</Trans>} items={preset.routines} />
        {chief ? null : (
          <p className="flex items-start gap-2 rounded-lg border border-border p-3 text-body-sm text-muted-foreground">
            <Sparkles size={15} className="mt-0.5 shrink-0 text-foreground" aria-hidden="true" />
            {preset.members ? (
              <Trans>
                Chief will pick the best model and effort for your connections and create every bot
                in this team.
              </Trans>
            ) : (
              <Trans>
                Chief will pick the best model and effort for your connections and create this bot.
              </Trans>
            )}
          </p>
        )}
      </div>
      <div className="mt-5 flex justify-end">
        <PresetAction
          preset={preset}
          size="default"
          created={state.created(preset)}
          requested={state.requested(preset)}
          pending={state.pending === preset.id}
          onAdd={() => void state.add(preset)}
        />
      </div>
      {state.error ? (
        <p role="alert" className="mt-2 text-body text-destructive">
          {state.error}
        </p>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {state.requested(preset) ? t`Sent to Chief` : ""}
      </span>
    </section>
  );
}

/**
 * The marketplace body the modal, the page and onboarding share: search, category chips, one
 * scrolling row (or every preset in a grid), details, and how the request reaches Chief.
 */
export function KryptonMarketplace({
  state,
  surface = "page",
  initialPresetId,
}: {
  state: KryptonPresets;
  surface?: "page" | "dialog";
  /** Opens this preset's details first: krypton.bot's Hire links use /app/marketplace?bot=<id>. */
  initialPresetId?: string | null;
}) {
  const { t, i18n } = useLingui();
  const id = useId();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<KryptonPresetFilter>(null);
  const [expanded, setExpanded] = useState(false);
  const [details, setDetails] = useState<KryptonBotPreset | null>(
    () => KRYPTON_MARKETPLACE_PRESETS.find((preset) => preset.id === initialPresetId) ?? null,
  );
  const shown = filterPresets(
    KRYPTON_MARKETPLACE_PRESETS,
    { query, category },
    (preset) => `${i18n._(preset.name)} ${i18n._(preset.description)}`,
  );
  const chips: Array<{ id: KryptonPresetFilter; label: string }> = [
    { id: null, label: t`All` },
    { id: "new", label: t`New` },
    ...KRYPTON_PRESET_CATEGORIES.map((entry) => ({ id: entry.id, label: i18n._(entry.label) })),
  ];

  if (details) {
    return <PresetDetails preset={details} state={state} onBack={() => setDetails(null)} />;
  }

  const cards = shown.map((preset) => (
    <PresetCard
      key={preset.id}
      preset={preset}
      layout={expanded ? "grid" : "row"}
      created={state.created(preset)}
      requested={state.requested(preset)}
      pending={state.pending === preset.id}
      onAdd={() => void state.add(preset)}
      onDetails={() => setDetails(preset)}
    />
  ));

  return (
    <div data-testid="krypton-marketplace" aria-busy={state.loading} className="min-w-0">
      <div className="relative">
        <label htmlFor={`${id}-search`} className="sr-only">
          <Trans>Search bots</Trans>
        </label>
        <Search
          size={15}
          aria-hidden="true"
          className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={`${id}-search`}
          type="search"
          value={query}
          placeholder={t`Search bots, skills or apps`}
          onChange={(event) => setQuery(event.target.value)}
          className="ps-9"
          data-testid="marketplace-search"
        />
      </div>
      <fieldset className="-mx-1 mt-3 flex min-w-0 gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        <legend className="sr-only">
          <Trans>Categories</Trans>
        </legend>
        {chips.map((chip) => (
          <button
            key={chip.id ?? "all"}
            type="button"
            aria-pressed={category === chip.id}
            onClick={() => setCategory(chip.id)}
            className="h-7 shrink-0 rounded-full border border-border px-3 text-label outline-none transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            {chip.label}
          </button>
        ))}
      </fieldset>
      <div className="mt-4 mb-2 flex items-center justify-between gap-2">
        <p className="text-label text-muted-foreground" aria-live="polite">
          {shown.length === 1 ? <Trans>1 bot</Trans> : <Trans>{shown.length} bots</Trans>}
        </p>
        {shown.length > 1 ? (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-controls={`${id}-presets`}
            data-testid="marketplace-show-all"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? <Trans>Show less</Trans> : <Trans>Show all</Trans>}
          </Button>
        ) : null}
      </div>
      <div id={`${id}-presets`}>
        {shown.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-body text-muted-foreground">
            <Trans>No bots match. Ask Chief to build a custom one.</Trans>
          </p>
        ) : expanded ? (
          <ul data-testid="preset-grid" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {cards}
          </ul>
        ) : (
          <PresetRow fadeClass={surface === "dialog" ? "to-dialog" : "to-background"}>
            {cards}
          </PresetRow>
        )}
      </div>
      {state.error ? (
        <p role="alert" className="mt-2 text-body text-destructive">
          {state.error}
        </p>
      ) : null}
      <div className="mt-4 flex items-start justify-between gap-4 rounded-xl border border-border p-3">
        <label htmlFor={`${id}-auto-send`} className="min-w-0 text-body-sm">
          <span className="block font-medium">
            <Trans>Send to Chief right away</Trans>
          </span>
          <span className="block text-muted-foreground">
            {state.autoSend ? (
              <Trans>
                Chief gets the request and creates the bot with the best model and effort.
              </Trans>
            ) : (
              <Trans>The request waits in Chief's message box so you can edit it first.</Trans>
            )}
          </span>
        </label>
        <Switch
          id={`${id}-auto-send`}
          data-testid="marketplace-auto-send"
          checked={state.autoSend}
          onCheckedChange={(checked) => state.setAutoSend(checked)}
          className="mt-0.5"
        />
      </div>
    </div>
  );
}

// The + menu lives in a popover that unmounts as it closes, so the modal opens from a host
// mounted beside it and the menu row only asks for it.
let marketplaceRequests = 0;
const marketplaceListeners = new Set<() => void>();

export function openKryptonMarketplace(): void {
  marketplaceRequests += 1;
  for (const listener of marketplaceListeners) listener();
}

function subscribeMarketplace(listener: () => void) {
  marketplaceListeners.add(listener);
  return () => {
    marketplaceListeners.delete(listener);
  };
}

/** The Bot Marketplace modal, opened from the + menu; `close` shuts the menus that opened it. */
export function KryptonMarketplaceDialogHost({
  close = [],
}: {
  close?: ReadonlyArray<(open: boolean) => void>;
}) {
  const requests = useSyncExternalStore(
    subscribeMarketplace,
    () => marketplaceRequests,
    () => marketplaceRequests,
  );
  const seen = useRef(requests);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (requests === seen.current) return;
    seen.current = requests;
    for (const setMenuOpen of close) setMenuOpen(false);
    setOpen(true);
  }, [requests, close]);
  return <KryptonMarketplaceDialog open={open} onOpenChange={setOpen} />;
}

export function KryptonMarketplaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <DialogContent
          data-testid="bot-marketplace-dialog"
          className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto sm:max-w-2xl"
        >
          <MarketplaceDialogBody onDone={() => onOpenChange(false)} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function MarketplaceDialogBody({ onDone }: { onDone: () => void }) {
  const state = useKryptonPresets({ onRequested: onDone });
  return (
    <>
      <DialogHeader className="mb-4 pe-8">
        <DialogTitle className="flex items-center gap-2">
          <Store size={17} strokeWidth={1.8} aria-hidden="true" />
          <Trans>Bot Marketplace</Trans>
        </DialogTitle>
        <DialogDescription>
          <Trans>
            Pick a bot. Chief sets it up with the best model and effort for your connections.
          </Trans>
        </DialogDescription>
      </DialogHeader>
      <KryptonMarketplace state={state} surface="dialog" />
    </>
  );
}

/** One MCP app. Locked shows the upgrade path; unlocked links to the existing MCP settings. */
export function AppCard({
  app,
  locked,
  upgrade,
}: {
  app: KryptonApp;
  locked: boolean;
  upgrade: { href: string; external: boolean };
}) {
  const { t, i18n } = useLingui();
  const Icon = app.icon;
  const linkClass = `${buttonVariants({ size: "sm", variant: "outline" })} h-7 w-full`;
  return (
    <li
      data-testid={`app-${app.id}`}
      data-locked={locked ? "true" : "false"}
      className="flex flex-col items-center gap-1.5 rounded-xl border border-border p-3 text-center"
    >
      <span
        aria-hidden="true"
        className={`relative grid size-9 place-items-center rounded-lg bg-muted ${locked ? "text-muted-foreground" : "text-foreground"}`}
      >
        <Icon size={18} strokeWidth={1.75} />
        {locked ? (
          <Lock size={11} className="absolute -end-1 -bottom-1 rounded-full bg-background p-px" />
        ) : null}
      </span>
      <span className="w-full truncate text-body font-medium" dir="ltr">
        {app.name}
      </span>
      <span className="w-full truncate text-label text-muted-foreground">
        {i18n._(app.description)}
      </span>
      {locked ? (
        upgrade.external ? (
          <a
            className={`${linkClass} text-muted-foreground`}
            href={upgrade.href}
            target="_blank"
            rel="noreferrer"
            aria-label={t`Upgrade to unlock ${app.name}`}
          >
            <Trans>Upgrade to unlock</Trans>
          </a>
        ) : (
          <Link
            className={`${linkClass} text-muted-foreground`}
            to={upgrade.href}
            aria-label={t`Upgrade to unlock ${app.name}`}
          >
            <Trans>Upgrade to unlock</Trans>
          </Link>
        )
      ) : (
        // Krypton fork: Connect is filled so it reads as the card's action (owner 2026-11-03).
        <Link
          className={`${buttonVariants({ size: "sm" })} h-7 w-full`}
          to="/app?integrations"
          aria-label={t`Connect ${app.name}`}
        >
          <Trans>Connect</Trans>
        </Link>
      )}
    </li>
  );
}

/** "Bot Marketplace" in the sidebar's + menu, under New bot: opens the marketplace modal. */
export function KryptonMarketplaceCommandItem() {
  return (
    <CommandItem
      value="bot-marketplace"
      data-testid="open-bot-marketplace"
      onSelect={() => openKryptonMarketplace()}
      className="gap-2"
    >
      <span className="flex size-[22px] shrink-0 items-center justify-center">
        <Store size={16} strokeWidth={1.8} aria-hidden="true" />
      </span>
      <Trans>Bot Marketplace</Trans>
    </CommandItem>
  );
}
