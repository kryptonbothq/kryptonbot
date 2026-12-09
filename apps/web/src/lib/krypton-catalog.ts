// Krypton fork, October 2026: one catalog of preset bots and MCP apps for the app and krypton.bot.
// The preset data lives in @krypton/core (shared with mobile); this file adds translated labels.
import type { KryptonAppId, KryptonPreset, KryptonPresetCategory } from "@krypton/core";
import {
  KRYPTON_APP_NAMES,
  KRYPTON_CHIEF_NAME,
  KRYPTON_CHIEF_SPAWN_KEY,
  KRYPTON_PRESETS,
  KRYPTON_TEAM_PRESETS,
  kryptonPresetCreated,
  kryptonPresetInstructions,
} from "@krypton/core";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type { LucideIcon } from "lucide-react";
import {
  CalendarDays,
  ChartLine,
  Clapperboard,
  Contact,
  GitBranch,
  Mail,
  Megaphone,
  MessageSquare,
  NotebookText,
  Palette,
  ShoppingBag,
  Target,
} from "lucide-react";

export type { KryptonAppId, KryptonPresetCategory } from "@krypton/core";

export type KryptonApp = {
  id: KryptonAppId;
  /** Product names stay untranslated. */
  name: string;
  description: MessageDescriptor;
  icon: LucideIcon;
};

const app = (id: KryptonAppId, description: MessageDescriptor, icon: LucideIcon): KryptonApp => ({
  id,
  name: KRYPTON_APP_NAMES[id],
  description,
  icon,
});

/** MCP apps the cloud wires in one click. Self-host connects its own servers in MCP settings. */
export const KRYPTON_APPS: readonly KryptonApp[] = [
  app("meta-ads", msg`Campaigns and results`, Megaphone),
  app("google-ads", msg`Search campaigns`, Target),
  app("google-analytics", msg`Traffic and conversions`, ChartLine),
  app("canva", msg`Designs and brand kits`, Palette),
  app("higgsfield", msg`AI video and images`, Clapperboard),
  app("gmail", msg`Email`, Mail),
  app("google-calendar", msg`Meetings and events`, CalendarDays),
  app("slack", msg`Team chat`, MessageSquare),
  app("notion", msg`Docs and notes`, NotebookText),
  app("github", msg`Code and issues`, GitBranch),
  app("shopify", msg`Store and orders`, ShoppingBag),
  app("hubspot", msg`CRM and deals`, Contact),
];

export const KRYPTON_PRESET_CATEGORIES: ReadonlyArray<{
  id: KryptonPresetCategory;
  label: MessageDescriptor;
}> = [
  { id: "team", label: msg`Team` },
  { id: "research", label: msg`Research` },
  { id: "marketing", label: msg`Marketing` },
  { id: "sales", label: msg`Sales` },
  { id: "engineering", label: msg`Engineering` },
  { id: "support", label: msg`Support` },
  { id: "operations", label: msg`Operations` },
];

export type KryptonBotPreset = Omit<KryptonPreset, "name" | "description" | "members"> & {
  name: MessageDescriptor;
  description: MessageDescriptor;
  /** The shared preset, for the Chief request and anything else that needs the English text. */
  source: KryptonPreset;
  /** A team card's bots, in the order the team lists them. */
  members?: readonly KryptonBotPreset[];
};

/** Labels by preset id; the English text must match @krypton/core (tested). */
const PRESET_LABELS: Record<string, { name: MessageDescriptor; description: MessageDescriptor }> = {
  chief: {
    name: msg`Chief`,
    description: msg`Runs your team: plans, delegates and builds new bots`,
  },
  researcher: {
    name: msg`Researcher`,
    description: msg`Finds, checks and summarizes sources`,
  },
  inbox: {
    name: msg`Inbox assistant`,
    description: msg`Triages email and drafts replies`,
  },
  social: {
    name: msg`Social media manager`,
    description: msg`Plans, writes and schedules posts`,
  },
  ads: { name: msg`Ads manager`, description: msg`Runs and tunes paid campaigns` },
  developer: {
    name: msg`Developer`,
    description: msg`Builds, fixes and reviews code`,
  },
  sales: {
    name: msg`Sales and lead gen`,
    description: msg`Finds leads and writes outreach`,
  },
  support: {
    name: msg`Support agent`,
    description: msg`Answers customers and spots trends`,
  },
  writer: {
    name: msg`Content writer`,
    description: msg`Writes posts, pages and newsletters`,
  },
  analyst: {
    name: msg`Data analyst`,
    description: msg`Turns data into clear answers`,
  },
  "seo-writer": {
    name: msg`SEO writer`,
    description: msg`Writes pages that rank and convert`,
  },
  recruiter: {
    name: msg`Recruiter`,
    description: msg`Sources candidates and runs hiring`,
  },
  bookkeeper: {
    name: msg`Bookkeeper`,
    description: msg`Tracks expenses, invoices and cash`,
  },
  "customer-success": {
    name: msg`Customer success`,
    description: msg`Keeps customers happy and renewing`,
  },
  community: {
    name: msg`Community manager`,
    description: msg`Grows and moderates your community`,
  },
  "meeting-notes": {
    name: msg`Meeting notes`,
    description: msg`Preps agendas and sends recaps`,
  },
  "competitor-watch": {
    name: msg`Competitor watch`,
    description: msg`Tracks competitor launches and pricing`,
  },
  "qa-tester": {
    name: msg`QA tester`,
    description: msg`Tests your app and reports bugs`,
  },
  translator: {
    name: msg`Translator`,
    description: msg`Translates and localizes content`,
  },
  "product-manager": {
    name: msg`Product manager`,
    description: msg`Turns feedback into a clear roadmap`,
  },
  "website-builder": {
    name: msg`Website builder`,
    description: msg`Designs, builds and launches your website`,
  },
  "personal-assistant": {
    name: msg`Personal assistant`,
    description: msg`Plans trips, compares options and handles errands`,
  },
  "dev-team": {
    name: msg`Development Team`,
    description: msg`4 developers and 4 QA testers who build and test together`,
  },
  "mid-dev-team": {
    name: msg`Mid Dev Team`,
    description: msg`10 developers and 10 QA testers for bigger projects`,
  },
  "big-dev-team": {
    name: msg`Big Dev Team`,
    description: msg`20 developers and 15 QA testers for large products`,
  },
};

export const CHIEF_SPAWN_KEY = KRYPTON_CHIEF_SPAWN_KEY;
export const CHIEF_NAME = KRYPTON_CHIEF_NAME;

/** A team member ("<team>-dev-3", "<team>-qa-1"): its role's label with its number. */
function memberLabels(id: string) {
  const match = /-(dev|qa)-(\d+)$/.exec(id);
  if (!match) return undefined;
  const n = Number(match[2]);
  return match[1] === "dev"
    ? { name: msg`Developer ${n}`, description: msg`Builds, fixes and reviews code` }
    : { name: msg`QA tester ${n}`, description: msg`Tests your app and reports bugs` };
}

function botPreset(source: KryptonPreset): KryptonBotPreset {
  const labels = PRESET_LABELS[source.id] ?? memberLabels(source.id);
  if (!labels) throw new Error(`Missing labels for preset ${source.id}`);
  const { members, ...rest } = source;
  return members
    ? { ...rest, ...labels, source, members: members.map(botPreset) }
    : { ...rest, ...labels, source };
}

/** Single bots: the New bot dialog's presets. */
export const KRYPTON_BOT_PRESETS: readonly KryptonBotPreset[] = KRYPTON_PRESETS.map(botPreset);

export const CHIEF_PRESET = KRYPTON_BOT_PRESETS[0] as KryptonBotPreset;

/** The Bot Marketplace: Chief, then the team cards (owner 2026-11-04), then every other bot. */
export const KRYPTON_MARKETPLACE_PRESETS: readonly KryptonBotPreset[] = [
  CHIEF_PRESET,
  ...KRYPTON_TEAM_PRESETS.map(botPreset),
  ...KRYPTON_BOT_PRESETS.slice(1),
];

export function kryptonApp(id: KryptonAppId): KryptonApp | undefined {
  return KRYPTON_APPS.find((entry) => entry.id === id);
}

/** Every app a preset suggests, featured in the catalog or not (Netlify, Figma, ...). */
export function presetAppNames(preset: KryptonBotPreset): string[] {
  return preset.apps.map((id) => KRYPTON_APP_NAMES[id]);
}

/** The instructions a preset bot starts with: its role plus what to offer the user first. */
export function presetInstructions(preset: KryptonBotPreset): string {
  return kryptonPresetInstructions(preset.source);
}

/** A preset counts as created when its bot exists; Chief also matches upstream's legacy name. */
export function presetCreated(
  preset: KryptonBotPreset,
  bots: ReadonlyArray<{ name: string; spawnKey: string | null }>,
): boolean {
  return kryptonPresetCreated(preset.source, bots);
}

/** "new" filters to presets marked new; null shows every preset. */
export type KryptonPresetFilter = KryptonPresetCategory | "new" | null;

/**
 * Presets matching a category chip and a search over the shown name, description and skills.
 * Krypton fork hook: a typed search covers every category, so a leftover chip never hides a match.
 */
export function filterPresets(
  presets: readonly KryptonBotPreset[],
  filter: { query: string; category: KryptonPresetFilter },
  label: (preset: KryptonBotPreset) => string,
): KryptonBotPreset[] {
  const needle = filter.query.trim().toLocaleLowerCase();
  return presets.filter((preset) => {
    if (
      !needle &&
      (filter.category === "new"
        ? !preset.isNew
        : filter.category && preset.category !== filter.category)
    ) {
      return false;
    }
    if (!needle) return true;
    const haystack = [
      label(preset),
      preset.source.name,
      ...preset.skills,
      ...preset.apps,
      ...(preset.source.keywords ?? []),
    ]
      .join(" ")
      .toLocaleLowerCase();
    return haystack.includes(needle);
  });
}
