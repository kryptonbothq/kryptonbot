// Krypton fork, October 2026: the mobile Bot Marketplace. Presets come from @krypton/core and are
// created through Chief, which picks the best model and effort for the user's connections.
// November 2026 (owner): the Development, Mid and Big Dev Team cards follow Chief, as on the web.
import type { KryptonPreset, KryptonPresetCategory } from "@krypton/core";
import {
  KRYPTON_APP_NAMES,
  KRYPTON_CHIEF_PRESET,
  KRYPTON_CHIEF_SPAWN_KEY,
  KRYPTON_PRESETS,
  KRYPTON_TEAM_PRESETS,
  kryptonChiefRequest,
  kryptonChiefTeamRequest,
  kryptonPresetCreated,
  kryptonPresetInstructions,
} from "@krypton/core";

export type { KryptonPreset };
export { KRYPTON_PRESETS };

/** The Bot Marketplace: Chief, then the team cards (owner 2026-11-04), then every other bot. */
export function marketplacePresets(presets: readonly KryptonPreset[]): KryptonPreset[] {
  const [chief, ...rest] = presets;
  return chief ? [chief, ...KRYPTON_TEAM_PRESETS, ...rest] : [...KRYPTON_TEAM_PRESETS];
}

export const KRYPTON_MARKETPLACE_PRESETS = marketplacePresets(KRYPTON_PRESETS);

/** A `?bot=<id>` deep link's preset (a team too); null when unknown. */
export function presetForLink(id: string | string[] | undefined): KryptonPreset | null {
  const value = Array.isArray(id) ? id[0] : id;
  return KRYPTON_MARKETPLACE_PRESETS.find((preset) => preset.id === value) ?? null;
}

type Translate = (text: string, values?: Record<string, string | number>) => string;

/** The name a preset shows; a team member ("<team>-dev-3") is its role's label and number. */
export function presetLabel(preset: KryptonPreset, t: Translate): string {
  const team = KRYPTON_TEAM_PRESETS.find((entry) =>
    entry.members?.some((member) => member.id === preset.id),
  );
  const match = team ? /-(dev|qa)-(\d+)$/.exec(preset.id) : null;
  if (!match) return t(preset.name);
  const n = Number(match[2]);
  return match[1] === "dev" ? t("Developer {n}", { n }) : t("QA tester {n}", { n });
}

/** A team card's faces: developers and QA testers taking turns, the first `limit` of them. */
export function teamFaces(team: KryptonPreset, limit: number): KryptonPreset[] {
  const members = team.members ?? [];
  // Ids are `${team.id}-dev-N` / `${team.id}-qa-N`; the team id itself can contain "-dev-".
  const isDev = (member: KryptonPreset) => member.id.startsWith(`${team.id}-dev-`);
  const devs = members.filter(isDev);
  const testers = members.filter((member) => !isDev(member));
  return Array.from({ length: Math.max(devs.length, testers.length) }, (_, index) => [
    devs[index],
    testers[index],
  ])
    .flat()
    .filter((member): member is KryptonPreset => member !== undefined)
    .slice(0, limit);
}

/**
 * When a team's keys were last asked for. A key stays "Sent to Chief" while Chief creates up to
 * 35 bots; after that, a team Chief only partly made offers Add again for the rest.
 * ponytail: lives for this app session; the bot list is the lasting record once Chief acts.
 */
const requestedAt = new Map<string, number>();
export const TEAM_REQUEST_MS = 10 * 60 * 1000;

export function presetRequested(preset: KryptonPreset, now = Date.now()): boolean {
  const at = requestedAt.get(preset.spawnKey);
  return at !== undefined && now - at < TEAM_REQUEST_MS;
}

/** "new" shows presets marked new; null shows all. */
export type MarketplaceFilter = KryptonPresetCategory | "new" | null;

export type MarketplaceBot = { id: string; name: string; spawnKey?: string | null };

/** Any procedure; the app's `rpc` is typed per path, so screens pass `looseRpc`. */
export type KryptonRpc = <T>(proc: string, body?: unknown) => Promise<T>;
type Rpc = KryptonRpc;

/** The app's path-typed `rpc` as the loose call these helpers and their fakes share. */
export function looseRpc(rpc: unknown): KryptonRpc {
  return rpc as KryptonRpc;
}

export function isChiefPreset(preset: KryptonPreset): boolean {
  return preset.spawnKey === KRYPTON_CHIEF_SPAWN_KEY;
}

export function presetIsCreated(preset: KryptonPreset, bots: readonly MarketplaceBot[]): boolean {
  return kryptonPresetCreated(
    preset,
    bots.map((bot) => ({ name: bot.name, spawnKey: bot.spawnKey ?? null })),
  );
}

export function presetAppNames(preset: KryptonPreset): string[] {
  return preset.apps.map((id) => KRYPTON_APP_NAMES[id]);
}

/**
 * Presets matching a chip and a search over the shown name, description, skills and apps.
 * Krypton fork hook: a typed search covers every category, so a leftover chip never hides a match.
 */
export function filterMarketplace(
  presets: readonly KryptonPreset[],
  filter: { query: string; category: MarketplaceFilter },
  label: (preset: KryptonPreset) => string,
): KryptonPreset[] {
  const needle = filter.query.trim().toLocaleLowerCase();
  return presets.filter((preset) => {
    if (!needle) {
      if (filter.category === "new" && !preset.isNew) return false;
      if (filter.category && filter.category !== "new" && preset.category !== filter.category) {
        return false;
      }
      return true;
    }
    return [
      label(preset),
      preset.name,
      ...preset.skills,
      ...presetAppNames(preset),
      ...(preset.keywords ?? []),
    ]
      .join(" ")
      .toLocaleLowerCase()
      .includes(needle);
  });
}

/** Chief with bot management on, created the same way as on the web when it is missing. */
export async function ensureChief(
  rpc: Rpc,
  bots: readonly MarketplaceBot[],
): Promise<MarketplaceBot> {
  const existing = bots.find((bot) => presetIsCreated(KRYPTON_CHIEF_PRESET, [bot]));
  if (existing) return existing;
  const chief = await rpc<MarketplaceBot>("bots/create", {
    name: KRYPTON_CHIEF_PRESET.name,
    title: "",
    description: KRYPTON_CHIEF_PRESET.description,
    instructions: kryptonPresetInstructions(KRYPTON_CHIEF_PRESET),
    notifyOnFinish: true,
    fleetManagement: true,
    computerMode: "team",
    color: KRYPTON_CHIEF_PRESET.avatar,
    spawnKey: KRYPTON_CHIEF_PRESET.spawnKey,
  });
  // Skills are a nicety: a missing slug must not undo the bot.
  await Promise.allSettled(
    KRYPTON_CHIEF_PRESET.skills.map((slug) =>
      rpc("agentSkills/bundled/attach", { botId: chief.id, slug }),
    ),
  );
  return chief;
}

/**
 * Chief's preset adds Chief itself; every other preset (a team: one request for its missing bots,
 * named by `memberName`) becomes a request in Chief's chat, which the caller then opens. Returns
 * the bot whose chat to open.
 */
export async function addPreset(
  rpc: Rpc,
  preset: KryptonPreset,
  shownName: string,
  bots: readonly MarketplaceBot[],
  nonce: string,
  memberName: (member: KryptonPreset) => string = (member) => member.name,
): Promise<MarketplaceBot> {
  const chief = await ensureChief(rpc, bots);
  if (isChiefPreset(preset)) return chief;
  const missing = preset.members?.filter((member) => !presetIsCreated(member, bots));
  await rpc("threads/send", {
    botId: chief.id,
    clientNonce: `krypton-preset:${preset.id}:${nonce}`,
    text: missing
      ? kryptonChiefTeamRequest(
          preset,
          missing.map((member) => ({ ...member, name: memberName(member) })),
          shownName,
        )
      : kryptonChiefRequest(preset, shownName),
  });
  if (missing) {
    const now = Date.now();
    for (const key of [preset.spawnKey, ...missing.map((member) => member.spawnKey)]) {
      requestedAt.set(key, now);
    }
  }
  return chief;
}
