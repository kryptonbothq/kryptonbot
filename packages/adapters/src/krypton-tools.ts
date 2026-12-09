// Krypton fork, October 2026: tool schema additions for the Bot Marketplace.

/** spawn_bot's preset_key: a marketplace request names it so the preset shows as created. */
export const KRYPTON_SPAWN_BOT_PROPERTIES = {
  preset_key: {
    type: "string",
    description:
      "Only when the user's request names a Bot Marketplace preset key (krypton:preset:...): pass it exactly. Creating the same preset again returns the existing bot.",
  },
} as const;
