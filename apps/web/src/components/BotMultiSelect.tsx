// Krypton fork, October 2026: pick which bots may use something (MCP servers), as a searchable
// multi-select with the bots' faces instead of a wall of name chips.

import type { Bot } from "@krypton/contracts";
import {
  BotAvatar,
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@krypton/ui-web";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Check, ChevronsUpDown } from "lucide-react";
import { useMemo, useRef, useState } from "react";

/** Faces shown on the button before the rest fold into the count. */
const STACK = 3;

export function BotMultiSelect({
  bots,
  value,
  onChange,
  disabled = false,
  label,
  id,
}: {
  bots: Bot[];
  /** Selected bot ids. */
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  /** Accessible name of the button, e.g. "Agents for Higgsfield". */
  label: string;
  id?: string;
}) {
  const { t } = useLingui();
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const chosen = useMemo(() => new Set(value), [value]);
  const selectedBots = bots.filter((bot) => chosen.has(bot.id));
  const needle = query.trim().toLowerCase();
  const matched = needle
    ? bots.filter(
        (bot) =>
          bot.name.toLowerCase().includes(needle) || bot.title.toLowerCase().includes(needle),
      )
    : bots;
  const allSelected = bots.length > 0 && selectedBots.length === bots.length;
  const toggle = (botId: string) =>
    onChange(chosen.has(botId) ? value.filter((item) => item !== botId) : [...value, botId]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setQuery("");
        setOpen(next);
      }}
    >
      <PopoverTrigger
        id={id}
        disabled={disabled}
        aria-label={label}
        data-testid="bot-multi-select"
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 w-full justify-start gap-2 px-2.5 font-normal"
          />
        }
      >
        {selectedBots.length > 0 ? (
          <span className="flex shrink-0 -space-x-1.5" aria-hidden="true">
            {selectedBots.slice(0, STACK).map((bot) => (
              <span key={bot.id} className="rounded-full ring-2 ring-background">
                <BotAvatar
                  avatarSet={bot.avatarSet}
                  color={bot.color}
                  identity={bot.id}
                  size={20}
                />
              </span>
            ))}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-start text-foreground">
          {selectedBots.length === 0 ? (
            <span className="text-muted-foreground">
              <Trans>No agents</Trans>
            </span>
          ) : allSelected ? (
            <Trans>All agents</Trans>
          ) : (
            <Plural value={selectedBots.length} one="# agent" other="# agents" />
          )}
        </span>
        <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        initialFocus={searchRef}
        className="w-[min(320px,var(--available-width))] gap-0 overflow-hidden p-0 motion-reduce:animate-none"
      >
        <Command label={label} shouldFilter={false} loop>
          <CommandInput
            ref={searchRef}
            value={query}
            onValueChange={setQuery}
            aria-label={t`Search agents`}
            placeholder={t`Search agents`}
          />
          <div className="flex items-center justify-between gap-2 border-b border-border px-2 py-1.5">
            <span className="text-label text-muted-foreground" aria-live="polite">
              <Trans>
                {selectedBots.length} of {bots.length} selected
              </Trans>
            </span>
            <span className="flex gap-1">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={allSelected}
                onClick={() => onChange(bots.map((bot) => bot.id))}
              >
                <Trans>Select all</Trans>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={selectedBots.length === 0}
                onClick={() => onChange([])}
              >
                <Trans>Clear</Trans>
              </Button>
            </span>
          </div>
          <CommandList label={t`Agents`} className="rk-scroll max-h-64">
            <CommandEmpty>
              <Trans>No agents match</Trans>
            </CommandEmpty>
            <CommandGroup>
              {matched.map((bot) => {
                const selected = chosen.has(bot.id);
                return (
                  <CommandItem
                    key={bot.id}
                    value={bot.id}
                    aria-checked={selected}
                    data-testid={`bot-option-${bot.id}`}
                    onSelect={() => toggle(bot.id)}
                    // The shared item's trailing check would duplicate the checkbox.
                    className="gap-2.5 [&>svg:last-child]:hidden"
                  >
                    <span
                      aria-hidden="true"
                      className={`flex size-4 shrink-0 items-center justify-center rounded-[4px] border ${selected ? "border-primary bg-primary text-primary-foreground" : "border-input"}`}
                    >
                      {selected ? <Check className="size-3" /> : null}
                    </span>
                    <BotAvatar
                      avatarSet={bot.avatarSet}
                      color={bot.color}
                      identity={bot.id}
                      size={24}
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{bot.name}</span>
                      {bot.title ? (
                        <span className="truncate text-label text-muted-foreground">
                          {bot.title}
                        </span>
                      ) : null}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
