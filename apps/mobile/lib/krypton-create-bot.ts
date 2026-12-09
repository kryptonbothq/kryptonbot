// Krypton fork, October 2026: the mobile New bot screen. A custom bot is created directly with the
// chosen name and face; a preset is handed to Chief, like the Bot Marketplace.

import { BOT_AVATAR_SHAPE_COUNT, BOT_COLORS, BOT_NAME_MAX_LENGTH } from "@krypton/contracts";
import type { KryptonPreset, MarketplaceBot } from "./krypton-marketplace";
import { addPreset, KRYPTON_PRESETS, presetIsCreated } from "./krypton-marketplace";

export const DEFAULT_BOT_NAME = "New Bot";
export { BOT_AVATAR_SHAPE_COUNT };

type Rpc = <T>(proc: string, body?: unknown) => Promise<T>;

// White stays pickable but is not a default: it vanishes on the light sheet.
const DEFAULT_FACE_COLORS = BOT_COLORS.filter((color) => color.toUpperCase() !== "#FFFFFF");

/** A random palette color drawn as a studio shape, so the preview is exactly the face created. */
export function randomBotFace(random: () => number = Math.random): string {
  const color = DEFAULT_FACE_COLORS[Math.floor(random() * DEFAULT_FACE_COLORS.length)];
  return `${color}::shape_${Math.floor(random() * BOT_AVATAR_SHAPE_COUNT)}`;
}

/** The body the custom create sends: an empty name falls back to "New Bot". */
export function customBotInput(name: string, face: string) {
  return {
    name: (name.trim() || DEFAULT_BOT_NAME).slice(0, BOT_NAME_MAX_LENGTH),
    description: "",
    instructions: "",
    color: face,
    notifyOnFinish: true,
    computerMode: "team" as const,
  };
}

export type CreatedBot = { bot: MarketplaceBot; viaChief: boolean };

/**
 * Creates the bot the screen describes. Custom returns the new bot; a preset sends Chief the
 * request and returns Chief, whose chat the caller opens.
 */
export async function createFromScreen(
  rpc: Rpc,
  input: { name: string; face: string; preset: KryptonPreset | null },
  bots: readonly MarketplaceBot[],
  nonce: string,
): Promise<CreatedBot> {
  if (!input.preset) {
    const bot = await rpc<MarketplaceBot>("bots/create", customBotInput(input.name, input.face));
    return { bot, viaChief: false };
  }
  const shownName = input.name.trim() || input.preset.name;
  const bot = await addPreset(rpc, input.preset, shownName, bots, nonce);
  return { bot, viaChief: true };
}

/** Slider tiles: every preset, greyed (created: true) once the user already has that bot. */
export function presetTiles(bots: readonly MarketplaceBot[]) {
  return KRYPTON_PRESETS.map((preset) => ({ preset, created: presetIsCreated(preset, bots) }));
}
