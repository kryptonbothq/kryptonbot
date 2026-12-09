// Krypton fork, October 2026: catalog cards, the preset Created label, and the Bot Marketplace
// modal: + menu entry, scrolling row, Show all, details, and requests sent through Chief.
// 2026-11-04: the dev team cards (after Chief, member list, one request for the team, face stack).
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { KRYPTON_PRESETS } from "@krypton/core";
import { Command, CommandList } from "@krypton/ui-web";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHIEF_PRESET,
  filterPresets,
  KRYPTON_APPS,
  KRYPTON_BOT_PRESETS,
  KRYPTON_MARKETPLACE_PRESETS,
  presetCreated,
} from "../lib/krypton-catalog";
import { CreateBotDialog } from "../pages/shell/bots/create-bot-dialog";
import type { KryptonPresets } from "./krypton-marketplace";
import {
  AppCard,
  KryptonMarketplace,
  KryptonMarketplaceCommandItem,
  KryptonMarketplaceDialogHost,
  PresetCard,
  useKryptonPresets,
} from "./krypton-marketplace";

/** A marketplace state with nothing created; enough to render cards and details. */
function useStubPresets(): KryptonPresets {
  return {
    loading: false,
    created: () => false,
    requested: () => false,
    botFor: () => null,
    pending: null,
    error: null,
    add: vi.fn(),
    autoSend: true,
    setAutoSend: vi.fn(),
  };
}

const rpcMock = vi.hoisted(() => ({
  bots: { list: vi.fn(), create: vi.fn() },
  threads: { send: vi.fn() },
  agentSkills: { bundled: { attach: vi.fn() } },
}));
vi.mock("../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../lib/query/rpc")>()),
  rpc: rpcMock,
}));
vi.mock("../lib/query/query", async (original) => ({
  ...(await original<typeof import("../lib/query/query")>()),
  queryClient: { invalidateQueries: vi.fn() },
}));

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
    i18n: {
      _: (descriptor: { message?: string; values?: Record<string, unknown> } | string) =>
        typeof descriptor === "string"
          ? descriptor
          : descriptor.message?.replace(/\{(\w+)\}/g, (all, key: string) =>
              key in (descriptor.values ?? {}) ? String(descriptor.values?.[key]) : all,
            ),
    },
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  // The bot avatar reads reduced motion; jsdom has no matchMedia.
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

let currentPath = "/";
function LocationProbe() {
  currentPath = useLocation().pathname;
  return null;
}

async function render(node: ReactNode) {
  await act(async () =>
    root.render(
      <MemoryRouter>
        <LocationProbe />
        {node}
      </MemoryRouter>,
    ),
  );
}

const app = KRYPTON_APPS[0]!;
const upgrade = { href: "https://krypton.bot/sign-up", external: true };

describe("AppCard", () => {
  it("is locked with an upgrade link and no Connect", async () => {
    await render(<AppCard app={app} locked upgrade={upgrade} />);
    const card = host.querySelector(`[data-testid="app-${app.id}"]`)!;
    expect(card.getAttribute("data-locked")).toBe("true");
    const link = card.querySelector("a")!;
    expect(link.textContent).toBe("Upgrade to unlock");
    expect(link.getAttribute("href")).toBe("https://krypton.bot/sign-up");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(card.textContent).not.toContain("Connect");
  });

  it("links Connect to Integrations when unlocked", async () => {
    await render(<AppCard app={app} locked={false} upgrade={upgrade} />);
    const card = host.querySelector(`[data-testid="app-${app.id}"]`)!;
    expect(card.getAttribute("data-locked")).toBe("false");
    const link = card.querySelector("a")!;
    expect(link.textContent).toBe("Connect");
    expect(link.getAttribute("href")).toBe("/app?integrations");
    expect(link.getAttribute("aria-label")).toBe(`Connect ${app.name}`);
  });
});

describe("PresetCard", () => {
  const preset = KRYPTON_BOT_PRESETS[1]!;

  it("offers Add until the bot exists", async () => {
    const onAdd = vi.fn();
    await render(
      <ul>
        <PresetCard
          preset={preset}
          created={false}
          pending={false}
          onAdd={onAdd}
          onDetails={vi.fn()}
        />
      </ul>,
    );
    expect(host.querySelector(`[data-testid="preset-${preset.id}-created"]`)).toBeNull();
    const add = host.querySelector<HTMLButtonElement>(
      `button[aria-label="Add ${preset.name.message}"]`,
    )!;
    await act(async () => add.click());
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it("shows Created instead of Add", async () => {
    await render(
      <ul>
        <PresetCard preset={preset} created pending={false} onAdd={vi.fn()} onDetails={vi.fn()} />
      </ul>,
    );
    expect(host.querySelector(`[data-testid="preset-${preset.id}-created"]`)?.textContent).toBe(
      "Created",
    );
    expect(host.textContent).not.toContain("Add");
  });
});

describe("team card faces (owner 2026-11-04)", () => {
  const team = (id: string) => KRYPTON_MARKETPLACE_PRESETS.find((preset) => preset.id === id)!;

  it.each([
    ["dev-team", "row", "+3"],
    ["big-dev-team", "grid", "+30"],
    ["mid-dev-team", "row", "+15"],
  ] as const)(
    "%s (%s) shows five member faces, developers and QA mixed, and %s",
    async (id, layout, more) => {
      await render(
        <ul>
          <PresetCard
            preset={team(id)}
            created={false}
            pending={false}
            onAdd={vi.fn()}
            onDetails={vi.fn()}
            layout={layout}
          />
        </ul>,
      );
      const stack = host.querySelector(`[data-testid="preset-${id}-stack"]`)!;
      expect(stack.getAttribute("aria-hidden")).toBe("true");
      const faces = [...stack.querySelectorAll("[data-team-face]")].map((face) =>
        face.getAttribute("data-team-face"),
      );
      expect(faces).toHaveLength(5);
      expect(faces.filter((face) => face?.startsWith(`${id}-dev-`)).length).toBeGreaterThan(0);
      expect(faces.filter((face) => face?.startsWith(`${id}-qa-`)).length).toBeGreaterThan(0);
      expect(stack.textContent).toBe(more);
      const count = team(id).members!.length;
      expect(host.querySelector(".sr-only")?.textContent).toBe(`Bots in this team (${count})`);
    },
  );

  it("a single bot card has no face stack", async () => {
    const preset = KRYPTON_BOT_PRESETS[1]!;
    await render(
      <ul>
        <PresetCard
          preset={preset}
          created={false}
          pending={false}
          onAdd={vi.fn()}
          onDetails={vi.fn()}
        />
      </ul>,
    );
    expect(host.querySelector('[data-testid$="-stack"]')).toBeNull();
    expect(host.querySelector("[data-team-face]")).toBeNull();
  });
});

describe("presetCreated", () => {
  it("matches by spawn key, and Chief also by upstream's legacy name", () => {
    const researcher = KRYPTON_BOT_PRESETS.find((entry) => entry.id === "researcher")!;
    expect(presetCreated(researcher, [{ name: "Researcher", spawnKey: null }])).toBe(false);
    expect(
      presetCreated(researcher, [{ name: "Anything", spawnKey: "krypton:preset:researcher" }]),
    ).toBe(true);
    expect(presetCreated(CHIEF_PRESET, [{ name: "Chief", spawnKey: null }])).toBe(true);
    expect(presetCreated(CHIEF_PRESET, [{ name: "Helper", spawnKey: "onboarding:first" }])).toBe(
      true,
    );
    expect(presetCreated(CHIEF_PRESET, [])).toBe(false);
  });

  it("keeps Chief first and every preset key unique", () => {
    expect(KRYPTON_BOT_PRESETS[0]?.id).toBe("chief");
    expect(CHIEF_PRESET.fleetManagement).toBe(true);
    const keys = KRYPTON_BOT_PRESETS.map((entry) => entry.spawnKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("suggests only bundled skills", () => {
    const catalog = JSON.parse(
      readFileSync(join(process.cwd(), "infra/sandboxes/computer/skills/catalog.json"), "utf8"),
    ) as { skills?: Array<{ slug: string }> } | Array<{ slug: string }>;
    const entries = Array.isArray(catalog) ? catalog : (catalog.skills ?? []);
    const slugs = new Set(entries.map((entry) => entry.slug));
    for (const preset of KRYPTON_BOT_PRESETS) {
      for (const slug of preset.skills) expect(slugs.has(slug), `${preset.id}: ${slug}`).toBe(true);
    }
  });
});

describe("catalog labels", () => {
  it("match the shared English preset text", () => {
    for (const preset of KRYPTON_BOT_PRESETS) {
      expect(preset.name.message, preset.id).toBe(preset.source.name);
      expect(preset.description.message, preset.id).toBe(preset.source.description);
    }
    expect(KRYPTON_BOT_PRESETS.map((preset) => preset.id)).toEqual(
      KRYPTON_PRESETS.map((preset) => preset.id),
    );
    for (const preset of KRYPTON_MARKETPLACE_PRESETS) {
      expect(preset.name.message, preset.id).toBe(preset.source.name);
      expect(preset.description.message, preset.id).toBe(preset.source.description);
      // Members: "Developer {n}" with n, so every number shares one translation.
      for (const member of preset.members ?? []) {
        const { message, values } = member.name as { message: string; values?: { n: number } };
        expect(message.replace("{n}", String(values?.n)), member.id).toBe(member.source.name);
        expect(member.description.message, member.id).toBe(member.source.description);
      }
    }
  });

  it("lists the dev teams right after Chief; the New bot dialog keeps single bots", () => {
    expect(KRYPTON_MARKETPLACE_PRESETS.slice(0, 4).map((preset) => preset.id)).toEqual([
      "chief",
      "dev-team",
      "mid-dev-team",
      "big-dev-team",
    ]);
    expect(KRYPTON_MARKETPLACE_PRESETS).toHaveLength(KRYPTON_BOT_PRESETS.length + 3);
    expect(KRYPTON_BOT_PRESETS.some((preset) => preset.members)).toBe(false);
  });

  it("filters by category, New and search", () => {
    const label = (preset: (typeof KRYPTON_BOT_PRESETS)[number]) => preset.source.name;
    const fresh = filterPresets(KRYPTON_BOT_PRESETS, { query: "", category: "new" }, label);
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every((preset) => preset.isNew)).toBe(true);
    const engineering = filterPresets(
      KRYPTON_BOT_PRESETS,
      { query: "", category: "engineering" },
      label,
    );
    expect(engineering.every((preset) => preset.category === "engineering")).toBe(true);
    expect(
      filterPresets(KRYPTON_BOT_PRESETS, { query: "webapp-testing", category: null }, label).map(
        (preset) => preset.id,
      ),
    ).toEqual(["qa-tester", "website-builder"]);
  });

  it("searches every category: a leftover chip does not hide a match", () => {
    const label = (preset: (typeof KRYPTON_BOT_PRESETS)[number]) => preset.source.name;
    const found = filterPresets(
      KRYPTON_BOT_PRESETS,
      { query: "webapp-testing", category: "support" },
      label,
    );
    expect(found.map((preset) => preset.id)).toContain("qa-tester");
  });
});

describe("Bot Marketplace modal", () => {
  const chief = { id: "chief-1", name: "Chief", spawnKey: "onboarding:first" };

  beforeEach(() => {
    localStorage.clear();
    rpcMock.threads.send.mockReset().mockResolvedValue({ runId: "r", taskId: "t", seq: 1 });
    rpcMock.bots.create.mockReset();
    rpcMock.bots.list
      .mockReset()
      .mockResolvedValue([chief, { id: "b-2", name: "Dev", spawnKey: "krypton:preset:developer" }]);
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    Element.prototype.scrollIntoView ??= () => undefined;
  });

  const dialog = () =>
    document.querySelector<HTMLElement>('[data-testid="bot-marketplace-dialog"]');

  async function openFromPlusMenu() {
    await render(
      <>
        <Command>
          <CommandList>
            <KryptonMarketplaceCommandItem />
          </CommandList>
        </Command>
        <KryptonMarketplaceDialogHost />
      </>,
    );
    expect(dialog()).toBeNull();
    const row = host.querySelector<HTMLElement>('[data-testid="open-bot-marketplace"]')!;
    expect(row.textContent).toBe("Bot Marketplace");
    await act(async () => row.click());
    await act(async () => undefined);
    return dialog()!;
  }

  it("opens from the + menu row with search, chips and one scrolling row", async () => {
    const modal = await openFromPlusMenu();
    expect(modal).not.toBeNull();
    expect(modal.textContent).toContain("Bot Marketplace");
    expect(modal.querySelector('[data-testid="marketplace-search"]')).not.toBeNull();
    const row = modal.querySelector('[data-testid="preset-row"]')!;
    expect(row.querySelectorAll("li")).toHaveLength(KRYPTON_MARKETPLACE_PRESETS.length);
    expect(modal.querySelector('[data-testid="preset-developer-created"]')).not.toBeNull();
    expect(modal.querySelector('[data-testid="preset-chief-created"]')).not.toBeNull();
    expect(modal.querySelector('[data-testid="preset-qa-tester"]')?.textContent).toContain("New");
  });

  it("moves between cards with the arrow keys and expands into a grid", async () => {
    const modal = await openFromPlusMenu();
    const row = modal.querySelector<HTMLElement>('[data-testid="preset-row"]')!;
    const cards = row.querySelectorAll<HTMLButtonElement>("[data-preset-card]");
    cards[0]!.focus();
    await act(async () => {
      row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(document.activeElement).toBe(cards[1]);
    await act(async () => {
      row.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(document.activeElement).toBe(cards[cards.length - 1]);

    const showAll = modal.querySelector<HTMLButtonElement>('[data-testid="marketplace-show-all"]')!;
    expect(showAll.getAttribute("aria-expanded")).toBe("false");
    await act(async () => showAll.click());
    expect(modal.querySelector('[data-testid="preset-row"]')).toBeNull();
    expect(modal.querySelectorAll('[data-testid="preset-grid"] li')).toHaveLength(
      KRYPTON_MARKETPLACE_PRESETS.length,
    );
    expect(showAll.textContent).toBe("Show less");
  });

  it("shows details with skills, apps and the model note", async () => {
    const modal = await openFromPlusMenu();
    const card = modal.querySelector<HTMLButtonElement>(
      '[data-testid="preset-researcher"] [data-preset-card]',
    )!;
    await act(async () => card.click());
    const details = modal.querySelector('[data-testid="preset-details"]')!;
    expect(details.textContent).toContain("Researcher");
    expect(details.textContent).toContain("brainstorming");
    expect(details.textContent).toContain("Notion");
    expect(details.textContent).toContain("Chief will pick the best model");
  });

  it("opens a preset's details from krypton.bot's Hire link", async () => {
    await render(<KryptonMarketplace state={useStubPresets()} initialPresetId="website-builder" />);
    const details = host.querySelector('[data-testid="preset-details"]')!;
    expect(details.textContent).toContain("Website builder");
    expect(details.textContent).toContain("Netlify");
  });

  it("ignores an unknown Hire link id and shows every preset", async () => {
    await render(<KryptonMarketplace state={useStubPresets()} initialPresetId="nope" />);
    expect(host.querySelector('[data-testid="preset-details"]')).toBeNull();
    expect(host.querySelector('[data-testid="preset-website-builder"]')).not.toBeNull();
  });

  it("sends the preset to Chief, opens the Chief chat and closes", async () => {
    const modal = await openFromPlusMenu();
    const add = modal.querySelector<HTMLButtonElement>('button[aria-label="Add Researcher"]')!;
    await act(async () => add.click());
    expect(rpcMock.bots.create).not.toHaveBeenCalled();
    expect(rpcMock.threads.send).toHaveBeenCalledOnce();
    const sent = rpcMock.threads.send.mock.calls[0]![0] as { botId: string; text: string };
    expect(sent.botId).toBe("chief-1");
    expect(sent.text).toContain("krypton:preset:researcher");
    expect(sent.text).toContain("Choose both the best model and the reasoning effort");
    expect(currentPath).toBe("/app/chief-1");
    await act(async () => undefined);
    expect(dialog()).toBeNull();
  });

  it("the Development Team card opens its bot list, goes back, and one Add asks for the team", async () => {
    rpcMock.bots.list.mockResolvedValue([
      chief,
      { id: "b-2", name: "Developer 2", spawnKey: "krypton:preset:dev-team-dev-2" },
    ]);
    const modal = await openFromPlusMenu();
    const team = modal.querySelector('[data-testid="preset-dev-team"]')!;
    expect(team.textContent).toContain("Development Team");
    expect(team.textContent).toContain("4 developers and 4 QA testers");
    expect(team.querySelector('[data-testid="preset-dev-team-faces"]')).not.toBeNull();
    await act(async () => team.querySelector<HTMLButtonElement>("[data-preset-card]")!.click());
    const details = modal.querySelector('[data-testid="preset-details"]')!;
    const members = [...details.querySelectorAll('[data-testid^="team-member-"]')];
    expect(members.map((member) => member.getAttribute("data-testid"))).toEqual([
      "team-member-dev-team-dev-1",
      "team-member-dev-team-dev-2",
      "team-member-dev-team-dev-3",
      "team-member-dev-team-dev-4",
      "team-member-dev-team-qa-1",
      "team-member-dev-team-qa-2",
      "team-member-dev-team-qa-3",
      "team-member-dev-team-qa-4",
    ]);
    // The space already has Developer 2 of this team: it shows as created, the rest are to add.
    expect(members[0]!.textContent).toContain("Developer 1");
    expect(members[0]!.textContent).not.toContain("Created");
    expect(members[1]!.textContent).toContain("Created");
    expect(members[4]!.textContent).toContain("QA tester 1");
    expect(details.textContent).toContain("Bots in this team (8)");
    expect(details.textContent).toContain("create every bot in this team");

    const back = [...details.querySelectorAll("button")].find((b) => b.textContent === "All bots")!;
    await act(async () => back.click());
    expect(modal.querySelector('[data-testid="preset-details"]')).toBeNull();

    const add = modal.querySelector<HTMLButtonElement>(
      'button[aria-label="Add Development Team"]',
    )!;
    await act(async () => add.click());
    expect(rpcMock.threads.send).toHaveBeenCalledOnce();
    const sent = rpcMock.threads.send.mock.calls[0]![0] as {
      botId: string;
      clientNonce: string;
      text: string;
    };
    expect(sent.botId).toBe("chief-1");
    expect(sent.clientNonce).toMatch(/^krypton-preset:dev-team:/);
    expect(sent.text).toContain(
      "Create a team from the Bot Marketplace: Development Team (7 bots).",
    );
    for (const key of ["dev-1", "dev-3", "dev-4", "qa-1", "qa-4"]) {
      expect(sent.text).toContain(`Preset key: krypton:preset:dev-team-${key} (`);
    }
    // Translated member names, and the one the space has is not asked for again.
    expect(sent.text).toContain("Bot: Developer 3");
    expect(sent.text).not.toContain("krypton:preset:dev-team-dev-2");
    expect(sent.text).not.toContain("krypton:team:dev-team");
    expect(sent.text).toContain("Claude Opus 5.5 with medium effort");
    expect(sent.text).toContain('"Development Team" section');
    expect(currentPath).toBe("/app/chief-1");
  });

  it("a team Chief only partly made offers Add again, for the missing bots only", async () => {
    const first = await openFromPlusMenu();
    await act(async () =>
      first.querySelector<HTMLButtonElement>('button[aria-label="Add Mid Dev Team"]')!.click(),
    );
    expect(rpcMock.threads.send).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
    // Reopened at once: still Sent to Chief while Chief works through the bots.
    root = createRoot(host);
    const soon = await openFromPlusMenu();
    expect(soon.querySelector('button[aria-label="Add Mid Dev Team"]')).toBeNull();
    expect(soon.querySelector('[data-testid="preset-mid-dev-team-requested"]')).not.toBeNull();
    await act(async () => root.unmount());
    // Eleven minutes later Chief had made 19 of the 20 bots before a limit stopped it.
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 11 * 60 * 1000);
    const team = KRYPTON_MARKETPLACE_PRESETS.find((preset) => preset.id === "mid-dev-team")!;
    rpcMock.bots.list.mockResolvedValue([
      chief,
      ...(team.members ?? []).slice(1).map((member, index) => ({
        id: `m-${index}`,
        name: member.source.name,
        spawnKey: member.spawnKey,
      })),
    ]);
    root = createRoot(host);
    const again = await openFromPlusMenu();
    await act(async () =>
      again.querySelector<HTMLButtonElement>('button[aria-label="Add Mid Dev Team"]')!.click(),
    );
    expect(rpcMock.threads.send).toHaveBeenCalledTimes(2);
    const text = (rpcMock.threads.send.mock.calls[1]![0] as { text: string }).text;
    expect(text).toContain("Mid Dev Team (1 bot).");
    expect(text).toContain("Preset key: krypton:preset:mid-dev-team-dev-1 (");
    expect(text).not.toContain("mid-dev-team-dev-2");
    clock.mockRestore();
  });

  it("a team Add before the bot list loads reads the list first", async () => {
    let resolveList: (rows: unknown[]) => void = () => undefined;
    const existing = [
      chief,
      { id: "d1", name: "Developer 1", spawnKey: "krypton:preset:big-dev-team-dev-1" },
    ];
    rpcMock.bots.list
      .mockReturnValueOnce(new Promise((resolve) => (resolveList = resolve)))
      .mockResolvedValue(existing);
    function Harness() {
      return <KryptonMarketplace state={useKryptonPresets()} />;
    }
    await render(<Harness />);
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Add Big Dev Team"]')!.click(),
    );
    await act(async () => resolveList(existing));
    expect(rpcMock.bots.create).not.toHaveBeenCalled();
    const text = (rpcMock.threads.send.mock.calls[0]![0] as { text: string }).text;
    expect(text).toContain("Big Dev Team (34 bots).");
    expect(text).not.toContain("big-dev-team-dev-1 (");
  });

  it("the Development Team shows Created once every member bot exists", async () => {
    const team = KRYPTON_MARKETPLACE_PRESETS.find((preset) => preset.id === "dev-team")!;
    const bots = (team.members ?? []).map((member, index) => ({
      id: `m-${index}`,
      name: member.source.name,
      spawnKey: member.spawnKey,
    }));
    expect(presetCreated(team, bots)).toBe(true);
    expect(presetCreated(team, bots.slice(1))).toBe(false);
  });

  it("creates Chief first when missing, and pre-fills instead of sending when asked", async () => {
    rpcMock.bots.list.mockResolvedValue([]);
    rpcMock.bots.create.mockResolvedValue({
      id: "chief-new",
      name: "Chief",
      spawnKey: "onboarding:first",
    });
    const modal = await openFromPlusMenu();
    const toggle = modal.querySelector<HTMLElement>('[data-testid="marketplace-auto-send"]')!;
    await act(async () => toggle.click());
    expect(localStorage.getItem("krypton.marketplace.autoSend")).toBe("0");
    const add = modal.querySelector<HTMLButtonElement>('button[aria-label="Add Translator"]')!;
    await act(async () => add.click());
    expect(rpcMock.bots.create).toHaveBeenCalledWith(
      expect.objectContaining({ spawnKey: "onboarding:first", fleetManagement: true }),
    );
    expect(rpcMock.threads.send).not.toHaveBeenCalled();
    expect(localStorage.getItem("krypton.composerDraft.bot:chief-new")).toContain(
      "krypton:preset:translator",
    );
    expect(currentPath).toBe("/app/chief-new");
  });
});

describe("New bot dialog presets", () => {
  const chief = { id: "chief-1", name: "Chief", spawnKey: "onboarding:first" };

  beforeEach(() => {
    localStorage.clear();
    rpcMock.threads.send.mockReset().mockResolvedValue({ runId: "r", taskId: "t", seq: 1 });
    rpcMock.bots.create.mockReset();
    rpcMock.bots.list
      .mockReset()
      .mockResolvedValue([chief, { id: "b-2", name: "Dev", spawnKey: "krypton:preset:developer" }]);
    window.matchMedia ??= ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  });

  const dialog = () => document.querySelector<HTMLElement>('[data-testid="create-bot-dialog"]')!;
  const nameInput = () => dialog().querySelector<HTMLInputElement>('input[aria-label="Name"]')!;

  async function openDialog() {
    const onCreate = vi.fn(async () => undefined);
    const onCancel = vi.fn();
    // The dialog saves through useSave, which reads the query client from context.
    await render(
      <QueryClientProvider client={new QueryClient()}>
        <CreateBotDialog
          avatarSet="organic"
          spaces={[]}
          currentSpaceId={null}
          onCancel={onCancel}
          onCreate={onCreate}
        />
      </QueryClientProvider>,
    );
    await act(async () => undefined);
    return { onCreate, onCancel };
  }

  it("keeps Custom as the default and creates exactly as before", async () => {
    const { onCreate } = await openDialog();
    const slider = dialog().querySelector('[data-testid="create-preset-slider"]')!;
    expect(slider.textContent).toContain("Start from a preset");
    expect(slider.querySelector('button[aria-pressed="true"]')?.textContent).toContain("Custom");
    expect(dialog().querySelector('[data-testid="create-preset-preview"]')).toBeNull();
    expect(dialog().querySelector('[data-testid="preset-row"]')).toBeNull();
    await act(async () => {
      const input = nameInput();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "Scout",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => dialog().querySelector("form")!.requestSubmit());
    // onCreate now also receives the space's rpc client from useSave.
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Scout" }),
      expect.anything(),
    );
    expect(rpcMock.threads.send).not.toHaveBeenCalled();
  });

  it("prefills name and face from a preset, previews it and creates through Chief", async () => {
    const { onCreate, onCancel } = await openDialog();
    const option = dialog().querySelector<HTMLButtonElement>(
      '[data-testid="create-preset-recruiter"]',
    )!;
    expect(option.textContent).toContain("New");
    await act(async () => option.click());
    expect(option.getAttribute("aria-pressed")).toBe("true");
    expect(nameInput().value).toBe("Recruiter");
    const preview = dialog().querySelector('[data-testid="create-preset-preview"]')!;
    expect(preview.textContent).toContain("Sources candidates and runs hiring");
    expect(preview.textContent).toContain("Gmail");
    expect(preview.textContent).toContain("Chief will pick the best model");

    await act(async () => dialog().querySelector("form")!.requestSubmit());
    expect(onCreate).not.toHaveBeenCalled();
    const sent = rpcMock.threads.send.mock.calls[0]![0] as { botId: string; text: string };
    expect(sent.botId).toBe("chief-1");
    expect(sent.text).toContain("krypton:preset:recruiter");
    expect(sent.text).toContain("Name: Recruiter");
    expect(onCancel).toHaveBeenCalled();
    expect(currentPath).toBe("/app/chief-1");
  });

  it("disables presets that already have a bot", async () => {
    await openDialog();
    const developer = dialog().querySelector<HTMLButtonElement>(
      '[data-testid="create-preset-developer"]',
    )!;
    expect(developer.disabled).toBe(true);
  });
});

describe("what Chief gets (owner 2026-10-28)", () => {
  const included = () =>
    [...host.querySelectorAll('[data-testid="chief-includes"] [data-included]')].map(
      (chip) => `${chip.textContent}:${chip.getAttribute("data-included")}`,
    );

  it("shows its own computer, apps and memory on Chief's card only", async () => {
    await render(
      <PresetCard
        preset={CHIEF_PRESET}
        created={false}
        pending={false}
        onAdd={vi.fn()}
        onDetails={vi.fn()}
      />,
    );
    expect(included()).toEqual(["Own computer:true", "Apps:true", "Memory:true"]);
    const other = KRYPTON_BOT_PRESETS.find((p) => p.id !== CHIEF_PRESET.id)!;
    await render(
      <PresetCard
        preset={other}
        created={false}
        pending={false}
        onAdd={vi.fn()}
        onDetails={vi.fn()}
      />,
    );
    expect(host.querySelector('[data-testid="chief-includes"]')).toBeNull();
  });
});
