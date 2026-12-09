// Krypton fork, October 2026: marketplace presets and the request Chief receives.
// 2026-11-04: the dev team cards (4+4, Mid 10+10, Big 20+15), sections and model rules.
import { describe, expect, it } from "vitest";
import {
  KRYPTON_CHIEF_PRESET,
  KRYPTON_MODEL_CHOICE_RULES,
  KRYPTON_PRESETS,
  KRYPTON_TEAM_PRESETS,
  kryptonChiefRequest,
  kryptonChiefTeamRequest,
  kryptonPresetAvatar,
  kryptonPresetCreated,
  kryptonPresetSpawnKey,
  kryptonPresetTeam,
} from "./krypton-presets.js";

const researcher = KRYPTON_PRESETS.find((entry) => entry.id === "researcher")!;

describe("kryptonChiefRequest", () => {
  it("names the preset key and asks Chief to pick the model and effort", () => {
    const text = kryptonChiefRequest(researcher, "Rechercheur");
    expect(text).toContain("Preset key: krypton:preset:researcher");
    expect(text).toContain("preset_key");
    expect(text).toContain("Name: Rechercheur");
    expect(text).toContain(
      "Choose both the best model and the reasoning effort (thinking level) for this bot's job, from my current model connections, subscriptions and fallbacks",
    );
    expect(text).toContain("set_bot_model");
    expect(text).toContain("thinking_level");
    expect(text).toContain("Suggested skills: brainstorming, pdf");
    expect(text).toContain("Suggested apps: Notion");
    expect(text).toContain(researcher.instructions);
  });

  it("leaves out empty suggestion lines", () => {
    const developer = KRYPTON_PRESETS.find((entry) => entry.id === "developer")!;
    expect(kryptonChiefRequest(developer)).not.toContain("Suggested routines");
  });
});

describe("presets", () => {
  it("has Chief first with bot management and the model rules", () => {
    expect(KRYPTON_CHIEF_PRESET.id).toBe("chief");
    expect(KRYPTON_CHIEF_PRESET.fleetManagement).toBe(true);
    expect(KRYPTON_CHIEF_PRESET.instructions).toContain(KRYPTON_MODEL_CHOICE_RULES);
    expect(KRYPTON_CHIEF_PRESET.instructions).toContain("set_bot_model");
    expect(KRYPTON_CHIEF_PRESET.instructions).toContain("thinking level");
  });

  it("offers a full marketplace with unique keys and new presets marked", () => {
    expect(KRYPTON_PRESETS.length).toBeGreaterThanOrEqual(16);
    expect(KRYPTON_PRESETS.length).toBeLessThanOrEqual(24);
    const keys = KRYPTON_PRESETS.map((entry) => entry.spawnKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(KRYPTON_PRESETS.filter((entry) => entry.isNew).length).toBeGreaterThan(0);
    for (const entry of KRYPTON_PRESETS.slice(1)) {
      expect(kryptonPresetSpawnKey(entry.spawnKey), entry.id).toBe(entry.spawnKey);
      expect(entry.instructions.length, entry.id).toBeGreaterThan(80);
      expect(entry.skills.length, entry.id).toBeGreaterThan(0);
    }
  });

  it("shows Created once a bot carries the preset key", () => {
    expect(kryptonPresetCreated(researcher, [])).toBe(false);
    expect(kryptonPresetCreated(researcher, [{ name: "Researcher", spawnKey: null }])).toBe(false);
    expect(
      kryptonPresetCreated(researcher, [{ name: "Scout", spawnKey: "krypton:preset:researcher" }]),
    ).toBe(true);
  });
});

describe("website and personal assistant presets", () => {
  const byId = (id: string) => KRYPTON_PRESETS.find((entry) => entry.id === id)!;

  it("asks before deploying a site or spending money for the user", () => {
    expect(byId("website-builder").instructions).toContain("only after they approve the preview");
    expect(byId("personal-assistant").instructions).toContain(
      "Never buy, book, pay, sign up or share personal details without the user's explicit approval",
    );
    expect(kryptonChiefRequest(byId("website-builder"))).toContain(
      "Suggested apps: GitHub, Netlify, Figma",
    );
    for (const id of ["website-builder", "personal-assistant"]) {
      expect(byId(id).isNew, id).toBe(true);
      expect(byId(id).routines.length, id).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("preset faces", () => {
  it("gives every preset a distinct shipped shape and palette color", () => {
    const faces = KRYPTON_PRESETS.map((entry) => entry.avatar);
    expect(new Set(faces).size).toBe(faces.length);
    for (const entry of KRYPTON_PRESETS) {
      expect(entry.avatar, entry.id).toMatch(/^#[0-9A-F]{6}::shape_[0-7]$/);
    }
  });

  it("maps a marketplace key to its face and nothing else", () => {
    expect(kryptonPresetAvatar("krypton:preset:researcher")).toBe(researcher.avatar);
    expect(kryptonPresetAvatar("krypton:preset:unknown")).toBeUndefined();
    expect(kryptonPresetAvatar("effect:123")).toBeUndefined();
  });
});

describe("kryptonPresetSpawnKey", () => {
  it("accepts only marketplace keys", () => {
    expect(kryptonPresetSpawnKey("krypton:preset:qa-tester")).toBe("krypton:preset:qa-tester");
    for (const value of [
      undefined,
      3,
      "",
      "onboarding:first",
      "krypton:preset:",
      "krypton:preset:A B",
    ]) {
      expect(kryptonPresetSpawnKey(value)).toBeUndefined();
    }
  });
});

describe("Development Team", () => {
  const team = KRYPTON_TEAM_PRESETS.find((entry) => entry.id === "dev-team")!;
  const developer = KRYPTON_PRESETS.find((entry) => entry.id === "developer")!;
  const qa = KRYPTON_PRESETS.find((entry) => entry.id === "qa-tester")!;
  const members = team.members ?? [];

  it("are 4+4, Mid 10+10 and Big 20+15, each member with a key of its own", () => {
    const sizes = KRYPTON_TEAM_PRESETS.map((entry) => [
      entry.name,
      entry.members?.filter((member) => /-dev-\d+$/.test(member.id)).length,
      entry.members?.filter((member) => /-qa-\d+$/.test(member.id)).length,
    ]);
    expect(sizes).toEqual([
      ["Development Team", 4, 4],
      ["Mid Dev Team", 10, 10],
      ["Big Dev Team", 20, 15],
    ]);
    expect(members.map((member) => member.name)).toEqual([
      "Developer 1",
      "Developer 2",
      "Developer 3",
      "Developer 4",
      "QA tester 1",
      "QA tester 2",
      "QA tester 3",
      "QA tester 4",
    ]);
    const keys = KRYPTON_TEAM_PRESETS.flatMap((entry) => entry.members ?? []).map(
      (m) => m.spawnKey,
    );
    expect(new Set(keys).size).toBe(8 + 20 + 35);
    // A team never takes over a standalone Developer or QA tester.
    expect(keys).not.toContain(developer.spawnKey);
    expect(keys).not.toContain(qa.spawnKey);
    for (const entry of KRYPTON_TEAM_PRESETS) {
      // The team's own key is never a bot's; every member key is one spawn_bot accepts.
      expect(kryptonPresetSpawnKey(entry.spawnKey)).toBeUndefined();
      expect(entry.team?.section).toBe(entry.name);
      for (const member of entry.members ?? []) {
        expect(kryptonPresetSpawnKey(member.spawnKey), member.id).toBe(member.spawnKey);
        expect(kryptonPresetTeam(member.spawnKey)?.id).toBe(entry.id);
      }
    }
    expect(members[0]!.instructions).toContain("4 developers and 4 QA testers");
    expect(kryptonPresetTeam(developer.spawnKey)).toBeUndefined();
  });

  it("member bots get their role's face", () => {
    expect(kryptonPresetAvatar("krypton:preset:big-dev-team-dev-20")).toBe(developer.avatar);
    expect(kryptonPresetAvatar("krypton:preset:mid-dev-team-qa-10")).toBe(qa.avatar);
  });

  it("counts as created only once every member exists", () => {
    const bots = members.map((member) => ({ name: member.name, spawnKey: member.spawnKey }));
    expect(kryptonPresetCreated(team, bots)).toBe(true);
    expect(kryptonPresetCreated(team, bots.slice(0, 7))).toBe(false);
    expect(kryptonPresetCreated(team, [])).toBe(false);
  });

  it("asks Chief for each listed member with its own preset key, once", () => {
    const text = kryptonChiefTeamRequest(team, members.slice(1, 3), "Equipo");
    expect(text).toContain("Create a team from the Bot Marketplace: Equipo (2 bots).");
    expect(text).toContain("Preset key: krypton:preset:dev-team-dev-2 (");
    expect(text).toContain("Preset key: krypton:preset:dev-team-dev-3 (");
    expect(text).not.toContain("dev-team-dev-1");
    expect(text).not.toContain("dev-team-qa-");
    expect(text.split(KRYPTON_MODEL_CHOICE_RULES)).toHaveLength(2);
    // Owner 2026-11-04: Claude subscription defaults, else Chief's best match.
    expect(text).toContain(
      "give every developer the newest Claude Sonnet 5 model (Sonnet 5.5 today) with high effort, and every QA tester Claude Opus 5.5 with medium effort",
    );
    expect(text).toContain("With any other mix of subscriptions, routers and API keys");
    expect(text).toContain('filed in the "Development Team" section');
    expect(kryptonChiefRequest(team)).toContain("(8 bots)");
  });
});
