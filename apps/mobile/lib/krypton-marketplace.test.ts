// Krypton fork, October 2026: the mobile Bot Marketplace creates presets through Chief.
import { describe, expect, it, vi } from "vitest";
import type { KryptonPreset } from "./krypton-marketplace";
import {
  addPreset,
  ensureChief,
  filterMarketplace,
  KRYPTON_MARKETPLACE_PRESETS,
  KRYPTON_PRESETS,
  presetForLink,
  presetIsCreated,
  presetLabel,
  presetRequested,
  TEAM_REQUEST_MS,
  teamFaces,
} from "./krypton-marketplace";

const preset = (id: string) => KRYPTON_PRESETS.find((entry) => entry.id === id)!;
const chief = { id: "chief-1", name: "Chief", spawnKey: "onboarding:first" };

describe("mobile marketplace", () => {
  it("sends the preset request to an existing Chief", async () => {
    const rpc = vi.fn(async () => ({}));
    const opened = await addPreset(rpc as never, preset("translator"), "Traductor", [chief], "n1");
    expect(opened).toBe(chief);
    expect(rpc).toHaveBeenCalledOnce();
    const [proc, body] = rpc.mock.calls[0] as unknown as [
      string,
      { botId: string; text: string; clientNonce: string },
    ];
    expect(proc).toBe("threads/send");
    expect(body.botId).toBe("chief-1");
    expect(body.clientNonce).toBe("krypton-preset:translator:n1");
    expect(body.text).toContain("krypton:preset:translator");
    expect(body.text).toContain("Name: Traductor");
    expect(body.text).toContain("Choose both the best model and the reasoning effort");
  });

  it("creates Chief with bot management first when it is missing", async () => {
    const rpc = vi.fn(async (proc: string) =>
      proc === "bots/create" ? { id: "chief-new", name: "Chief" } : {},
    );
    const opened = await ensureChief(rpc as never, []);
    expect(opened.id).toBe("chief-new");
    expect(rpc).toHaveBeenCalledWith(
      "bots/create",
      expect.objectContaining({
        spawnKey: "onboarding:first",
        fleetManagement: true,
        color: KRYPTON_PRESETS[0]!.avatar,
      }),
    );
    expect(rpc.mock.calls.filter(([proc]) => proc === "agentSkills/bundled/attach")).toHaveLength(
      3,
    );
  });

  it("adds Chief itself without sending a request", async () => {
    const rpc = vi.fn(async () => ({}));
    expect(await addPreset(rpc as never, preset("chief"), "Chief", [chief], "n")).toBe(chief);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shows Created by preset key and filters by New, category and search", () => {
    const researcher = preset("researcher");
    expect(
      presetIsCreated(researcher, [{ id: "b", name: "Scout", spawnKey: researcher.spawnKey }]),
    ).toBe(true);
    expect(presetIsCreated(researcher, [{ id: "b", name: "Researcher" }])).toBe(false);
    const label = (entry: (typeof KRYPTON_PRESETS)[number]) => entry.name;
    expect(
      filterMarketplace(KRYPTON_PRESETS, { query: "", category: "new" }, label).every(
        (entry) => entry.isNew,
      ),
    ).toBe(true);
    expect(
      filterMarketplace(KRYPTON_PRESETS, { query: "", category: "support" }, label).map(
        (entry) => entry.id,
      ),
    ).toEqual(["support", "customer-success"]);
    expect(
      filterMarketplace(KRYPTON_PRESETS, { query: "hubspot", category: null }, label).map(
        (entry) => entry.id,
      ),
    ).toEqual(["sales", "customer-success"]);
  });

  it("searches every category: a leftover chip does not hide a match", () => {
    const label = (entry: KryptonPreset) => entry.name;
    const found = filterMarketplace(
      KRYPTON_PRESETS,
      { query: "translator", category: "sales" },
      label,
    );
    expect(found.map((entry) => entry.id)).toContain("translator");
  });

  it("opens a deep-linked preset and ignores unknown ids", () => {
    expect(presetForLink("translator")?.id).toBe("translator");
    expect(presetForLink(["translator"])?.id).toBe("translator");
    expect(presetForLink("nope")).toBeNull();
    expect(presetForLink(undefined)).toBeNull();
  });
});

// Owner, 2026-11-04: Development (4+4), Mid (10+10) and Big (20+15) Dev Team cards after Chief.
describe("team cards", () => {
  const team = (id: string) => KRYPTON_MARKETPLACE_PRESETS.find((entry) => entry.id === id)!;
  const t = (text: string, values?: Record<string, string | number>) =>
    `[${text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key]))}]`;

  it("lists Chief, then the three teams, then the single bots", () => {
    expect(KRYPTON_MARKETPLACE_PRESETS.slice(0, 4).map((entry) => entry.id)).toEqual([
      "chief",
      "dev-team",
      "mid-dev-team",
      "big-dev-team",
    ]);
    expect(KRYPTON_MARKETPLACE_PRESETS.slice(4)).toEqual(KRYPTON_PRESETS.slice(1));
    const sizes = ["dev-team", "mid-dev-team", "big-dev-team"].map((id) => {
      const members = team(id).members ?? [];
      return [
        members.filter((member) => member.id.startsWith(`${id}-dev-`)).length,
        members.filter((member) => member.id.startsWith(`${id}-qa-`)).length,
      ];
    });
    expect(sizes).toEqual([
      [4, 4],
      [10, 10],
      [20, 15],
    ]);
    expect(presetForLink("mid-dev-team")?.id).toBe("mid-dev-team");
    const found = filterMarketplace(
      KRYPTON_MARKETPLACE_PRESETS,
      { query: "qa", category: null },
      (entry) => entry.name,
    ).map((entry) => entry.id);
    expect(found).toEqual(expect.arrayContaining(["dev-team", "mid-dev-team", "big-dev-team"]));
  });

  it("labels members by role and number, and mixes faces developer, QA tester, developer", () => {
    const dev = team("dev-team");
    expect(presetLabel(dev.members![1]!, t)).toBe("[Developer 2]");
    expect(presetLabel(dev.members![4]!, t)).toBe("[QA tester 1]");
    expect(presetLabel(dev, t)).toBe("[Development Team]");
    expect(presetLabel(preset("developer"), t)).toBe("[Developer]");
    expect(teamFaces(dev, 5).map((member) => member.id)).toEqual([
      "dev-team-dev-1",
      "dev-team-qa-1",
      "dev-team-dev-2",
      "dev-team-qa-2",
      "dev-team-dev-3",
    ]);
    // "mid-dev-team" contains "-dev-": testers are still told apart.
    expect(teamFaces(team("mid-dev-team"), 2).map((member) => member.id)).toEqual([
      "mid-dev-team-dev-1",
      "mid-dev-team-qa-1",
    ]);
    expect(teamFaces(preset("translator"), 5)).toEqual([]);
  });

  it("asks Chief once for only the missing members, by their shown names, then shows Sent", async () => {
    const big = team("big-dev-team");
    const made = big.members!.slice(0, 2).map((member, index) => ({
      id: `m${index}`,
      name: member.name,
      spawnKey: member.spawnKey,
    }));
    const rpc = vi.fn(async () => ({}));
    expect(presetRequested(big)).toBe(false);
    await addPreset(rpc as never, big, "Grosses Team", [chief, ...made], "n9", (member) =>
      presetLabel(member, t),
    );
    expect(rpc).toHaveBeenCalledOnce();
    const [proc, body] = rpc.mock.calls[0] as unknown as [
      string,
      { botId: string; text: string; clientNonce: string },
    ];
    expect(proc).toBe("threads/send");
    expect(body.clientNonce).toBe("krypton-preset:big-dev-team:n9");
    expect(body.text).toContain("Create a team from the Bot Marketplace: Grosses Team (33 bots).");
    expect(body.text).toContain("Bot: [Developer 3]");
    expect(body.text).toContain("Preset key: krypton:preset:big-dev-team-qa-15 (");
    expect(body.text).not.toContain("big-dev-team-dev-1 (");
    expect(body.text).not.toContain("krypton:team:big-dev-team");
    expect(body.text).toContain("section of my sidebar");
    expect(presetRequested(big)).toBe(true);
    expect(presetRequested(big.members![5]!)).toBe(true);
    expect(presetRequested(big.members![0]!)).toBe(false);
    expect(presetRequested(big, Date.now() + TEAM_REQUEST_MS + 1)).toBe(false);
    expect(presetIsCreated(big, [chief, ...made])).toBe(false);
    const everyone = big.members!.map((member, index) => ({
      id: `x${index}`,
      name: member.name,
      spawnKey: member.spawnKey,
    }));
    expect(presetIsCreated(big, everyone)).toBe(true);
  });
});
