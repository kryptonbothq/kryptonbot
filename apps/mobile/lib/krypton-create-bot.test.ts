// Krypton fork, October 2026: the mobile New bot screen creates custom bots directly and presets
// through Chief.
import { describe, expect, it, vi } from "vitest";
import {
  createFromScreen,
  customBotInput,
  DEFAULT_BOT_NAME,
  presetTiles,
  randomBotFace,
} from "./krypton-create-bot";
import { KRYPTON_PRESETS } from "./krypton-marketplace";

const preset = (id: string) => KRYPTON_PRESETS.find((entry) => entry.id === id)!;
const chief = { id: "chief-1", name: "Chief", spawnKey: "onboarding:first" };

describe("mobile New bot screen", () => {
  it("creates a custom bot with the chosen name and face", async () => {
    const rpc = vi.fn(async () => ({ id: "bot-1", name: "Scout" }));
    const created = await createFromScreen(
      rpc as never,
      { name: "  Scout ", face: "#10B981::shape_3", preset: null },
      [chief],
      "n1",
    );
    expect(created).toEqual({ bot: { id: "bot-1", name: "Scout" }, viaChief: false });
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(
      "bots/create",
      expect.objectContaining({
        name: "Scout",
        color: "#10B981::shape_3",
        notifyOnFinish: true,
        computerMode: "team",
      }),
    );
  });

  it("falls back to New Bot when the name is empty", () => {
    expect(customBotInput("   ", "#3B82F6::shape_0").name).toBe(DEFAULT_BOT_NAME);
    expect(DEFAULT_BOT_NAME).toBe("New Bot");
  });

  it("sends a preset to Chief and opens Chief", async () => {
    const rpc = vi.fn(async () => ({}));
    const created = await createFromScreen(
      rpc as never,
      { name: "Lingo", face: preset("translator").avatar, preset: preset("translator") },
      [chief],
      "n2",
    );
    expect(created).toEqual({ bot: chief, viaChief: true });
    expect(rpc).toHaveBeenCalledOnce();
    const [proc, body] = rpc.mock.calls[0] as unknown as [string, { botId: string; text: string }];
    expect(proc).toBe("threads/send");
    expect(body.botId).toBe("chief-1");
    expect(body.text).toContain("krypton:preset:translator");
    expect(body.text).toContain("Name: Lingo");
  });

  it("uses the preset name when the preset name field is cleared", async () => {
    const rpc = vi.fn(async () => ({}));
    await createFromScreen(
      rpc as never,
      { name: " ", face: "", preset: preset("translator") },
      [chief],
      "n3",
    );
    const [, body] = rpc.mock.calls[0] as unknown as [string, { text: string }];
    expect(body.text).toContain(`Name: ${preset("translator").name}`);
  });

  it("greys presets the user already created", () => {
    const tiles = presetTiles([
      chief,
      { id: "b2", name: "Lingo", spawnKey: preset("translator").spawnKey },
    ]);
    expect(tiles).toHaveLength(KRYPTON_PRESETS.length);
    const created = tiles.filter((tile) => tile.created).map((tile) => tile.preset.id);
    expect(created).toContain("translator");
    expect(created).toContain(KRYPTON_PRESETS.find((p) => p.spawnKey === chief.spawnKey)!.id);
    expect(tiles.find((tile) => tile.preset.id === "researcher")!.created).toBe(false);
  });

  it("draws a random non-white palette color and a studio shape", () => {
    expect(randomBotFace(() => 0)).toBe("#A97EFE::shape_0");
    for (let i = 0; i < 50; i += 1) expect(randomBotFace()).not.toMatch(/^#FFFFFF/i);
    expect(randomBotFace(() => 0.999)).toMatch(/^#[0-9A-F]{6}::shape_7$/);
  });
});
