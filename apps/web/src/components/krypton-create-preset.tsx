// Krypton fork, October 2026: "Start from a preset" in the New bot dialog. Custom stays the
// default; a picked preset fills the name and face, shows what the bot does, and Create asks
// Chief to build it with the best model for the user's connections.
import { Badge, BotAvatar, Button } from "@krypton/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronLeft, ChevronRight, Plus, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import type { KryptonBotPreset } from "../lib/krypton-catalog";
import {
  CHIEF_NAME,
  CHIEF_SPAWN_KEY,
  KRYPTON_BOT_PRESETS,
  presetAppNames,
} from "../lib/krypton-catalog";
import type { KryptonPresets } from "./krypton-marketplace";
import { moveCardFocus, useKryptonPresets, useOptionalNavigate } from "./krypton-marketplace";

type Look = { value: string; identity: string };

/**
 * Translates a catalog label. ponytail: falls back to the English text when there is no i18n
 * instance, because upstream's New bot dialog test mocks useLingui with `t` only.
 */
function useLabel(): (label: MessageDescriptor) => string {
  const { i18n } = useLingui();
  return (label) => (i18n ? i18n._(label) : (label.message ?? ""));
}

/** The dialog's preset state: the slider, the preview, and the Create path through Chief. */
export function useKryptonCreatePreset({
  setName,
  setLook,
  onDone,
}: {
  setName: (name: string) => void;
  setLook: (look: Look) => void;
  onDone: () => void;
}): {
  preset: KryptonBotPreset | null;
  slider: ReactNode;
  preview: ReactNode;
  submit: (name: string) => Promise<boolean>;
} {
  const label = useLabel();
  const navigate = useOptionalNavigate();
  const [preset, setPreset] = useState<KryptonBotPreset | null>(null);
  const presets = useKryptonPresets({ onRequested: onDone });

  function select(next: KryptonBotPreset | null) {
    if (preset && !next) setName("");
    setPreset(next);
    if (!next) return;
    setName(next.spawnKey === CHIEF_SPAWN_KEY ? CHIEF_NAME : label(next.name));
    setLook({ value: next.avatar, identity: next.id });
  }

  return {
    preset,
    slider: <PresetSlider selected={preset} state={presets} onSelect={select} />,
    preview: preset ? <PresetPreview preset={preset} /> : null,
    async submit(name) {
      if (!preset) return false;
      const bot = await presets.add(preset, { name, rethrow: true });
      // Chief itself is created directly; every other preset already opened Chief's chat.
      if (preset.spawnKey === CHIEF_SPAWN_KEY && bot) {
        navigate(`/app/${bot.id}`);
        onDone();
      }
      return true;
    },
  };
}

function PresetSlider({
  selected,
  state,
  onSelect,
}: {
  selected: KryptonBotPreset | null;
  state: KryptonPresets;
  onSelect: (preset: KryptonBotPreset | null) => void;
}) {
  const { t } = useLingui();
  const label = useLabel();
  const row = useRef<HTMLUListElement>(null);
  const scroll = (direction: 1 | -1) => {
    const list = row.current;
    if (!list) return;
    const rtl = getComputedStyle(list).direction === "rtl";
    list.scrollBy({
      left: direction * (rtl ? -1 : 1) * list.clientWidth * 0.8,
      behavior: "smooth",
    });
  };
  const tile =
    "group relative flex w-[4.75rem] shrink-0 snap-start flex-col items-center gap-1 rounded-xl p-1.5 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45";
  // One look for every tile, Custom included: the selected one gets a ring around its circle.
  const circle =
    "grid size-10 shrink-0 place-items-center rounded-full ring-offset-2 ring-offset-background transition-shadow group-aria-pressed:ring-2 group-aria-pressed:ring-foreground/60 motion-reduce:transition-none";
  const caption =
    "line-clamp-2 h-7 w-full text-center text-caption leading-3.5 group-aria-pressed:font-medium group-aria-pressed:text-foreground";
  return (
    <div data-testid="create-preset-slider" className="min-w-0">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-caption font-medium tracking-wider text-muted-foreground uppercase">
          <Trans>Start from a preset</Trans>
        </span>
        <span className="flex">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t`Previous presets`}
            onClick={() => scroll(-1)}
          >
            <ChevronLeft className="rtl:rotate-180" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t`More presets`}
            onClick={() => scroll(1)}
          >
            <ChevronRight className="rtl:rotate-180" aria-hidden="true" />
          </Button>
        </span>
      </div>
      <ul
        ref={row}
        onKeyDown={(event) => moveCardFocus(event, "[data-preset-option]:not(:disabled)")}
        className="-mx-1 flex snap-x gap-0.5 overflow-x-auto px-1 pt-1 pb-1 [scrollbar-width:none]"
      >
        <li>
          <button
            type="button"
            data-preset-option=""
            aria-pressed={selected === null}
            onClick={() => onSelect(null)}
            className={tile}
          >
            <span className={`${circle} bg-muted text-muted-foreground`}>
              <Plus size={16} aria-hidden="true" />
            </span>
            <span className={caption}>
              <Trans>Custom</Trans>
            </span>
          </button>
        </li>
        {KRYPTON_BOT_PRESETS.map((preset) => {
          const created = state.created(preset);
          const name = label(preset.name);
          return (
            <li key={preset.id}>
              <button
                type="button"
                data-preset-option=""
                data-testid={`create-preset-${preset.id}`}
                aria-pressed={selected?.id === preset.id}
                aria-label={created ? t`${name} (created)` : name}
                disabled={created}
                onClick={() => onSelect(preset)}
                className={tile}
              >
                <span className={circle}>
                  <BotAvatar color={preset.avatar} identity={preset.id} size={40} />
                </span>
                <span className={caption}>{name}</span>
                {preset.isNew && !created ? (
                  <span className="absolute -top-0.5 end-0.5 rounded-full bg-primary px-1 text-caption leading-3.5 font-semibold text-primary-foreground uppercase">
                    <Trans>New</Trans>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** What the picked preset is and does, in the space the look picker uses for a custom bot. */
function PresetPreview({ preset }: { preset: KryptonBotPreset }) {
  const label = useLabel();
  const apps = presetAppNames(preset);
  return (
    <div
      data-testid="create-preset-preview"
      className="rounded-xl border border-border p-3 text-body-sm"
    >
      <p className="font-medium">{label(preset.description)}</p>
      <p className="mt-1 line-clamp-3 leading-5 text-muted-foreground" dir="ltr">
        {preset.instructions}
      </p>
      <ul className="mt-2 flex flex-wrap gap-1">
        {[...preset.skills, ...apps].map((item) => (
          <li key={item}>
            <Badge variant="outline" dir="ltr">
              {item}
            </Badge>
          </li>
        ))}
      </ul>
      {preset.spawnKey === CHIEF_SPAWN_KEY ? null : (
        <p className="mt-2 flex items-start gap-1.5 text-label text-muted-foreground">
          <Sparkles size={13} className="mt-0.5 shrink-0 text-foreground" aria-hidden="true" />
          <Trans>
            Chief will pick the best model and effort for your connections and create this bot.
          </Trans>
        </p>
      )}
    </div>
  );
}
