// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Modified for the Krypton fork, October 2026: Support and cloud-version account menu items; Discord support label.
// Modified for the Krypton fork, November 2026: Skills after Board.
// @vitest-environment jsdom
import type { DesktopUpdateState } from "@krypton/contracts";
import { Toaster } from "@krypton/ui-web";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopUpdatesProvider } from "../../../components/DesktopUpdates";
import { queryClient } from "../../../lib/query/query";
import { SidebarFooter, sidebarMarkCount } from "./sidebar-footer";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete window.kryptonDesktop;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  queryClient.clear();
});
async function render(
  name = "Demo User",
  image?: string,
  onIntegrations = vi.fn(),
  onBoard?: () => void,
  logos?: Array<{ name: string; logo?: string }>,
  connectedCount?: number,
) {
  const email = "account@krypton.test";
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <SidebarFooter
          logos={logos}
          connectedCount={connectedCount}
          name={name}
          initials={name
            .split(" ")
            .map((part) => part[0])
            .join("")
            .slice(0, 2)
            .toUpperCase()}
          image={image}
          email={email}
          open
          onOpenChange={() => {}}
          onIntegrations={onIntegrations}
          onSkills={vi.fn()}
          onBoard={onBoard}
          onArtifacts={() => {}}
          onSettings={() => {}}
          onUsage={() => {}}
          onLogOut={() => {}}
          signingOut={false}
          logOutError={null}
        />
        <Toaster />
      </DesktopUpdatesProvider>,
    ),
  );
}
function bridge(phase: DesktopUpdateState["phase"]) {
  const state: DesktopUpdateState = {
    phase,
    currentVersion: "0.1.0",
    availableVersion: "0.2.0",
    percent: null,
    message: null,
    checkedAt: null,
  };
  const install = vi.fn(async () => state);
  window.kryptonDesktop = {
    platform: "darwin",
    window: {
      close: async () => {},
      minimize: async () => {},
      toggleMaximize: async () => {},
      state: async () => ({ minimized: false, maximized: false, fullScreen: false }),
    },
    oauth: { onCallback: () => () => {} },
    update: {
      state: async () => state,
      install,
      download: async () => state,
      check: async () => state,
    },
  };
  return install;
}
it("hides update controls without a desktop bridge", async () => {
  await render();
  expect(document.querySelector('[aria-label="Install update"]')).toBeNull();
  expect(document.body.textContent).not.toContain("New update available");
});
it.each(["unsupported", "idle", "available", "downloading", "checking", "error"] as const)(
  "hides install controls in phase %s",
  async (phase) => {
    bridge(phase);
    await render();
    expect(document.querySelector('[aria-label="Install update"]')).toBeNull();
    expect(document.body.textContent).not.toContain("New update available");
  },
);
it("installs the ready update only through the footer button", async () => {
  const install = bridge("ready");
  await render("Ada Lovelace");
  const icon = document.querySelector<HTMLButtonElement>('[aria-label="Install update"]')!;
  expect(icon).not.toBeNull();
  expect(document.body.textContent).not.toContain("New update available");
  await act(async () => icon.click());
  expect(install).toHaveBeenCalledTimes(1);
  expect(
    [...document.querySelectorAll("button")].some((button) => button.textContent === "Install"),
  ).toBe(false);
});
it("shows the account image and falls back to the initial after a load error", async () => {
  await render("Ada Lovelace", "https://example.test/avatar.png");
  const trigger = host.querySelector('[data-testid="user-menu-trigger"]')!;
  const image = trigger.querySelector("img")!;
  expect(image.src).toBe("https://example.test/avatar.png");
  await act(async () => image.dispatchEvent(new Event("error")));
  expect(trigger.querySelector("img")).toBeNull();
  expect(trigger.textContent).toBe("AL");
});

it("opens integrations and keeps the existing account actions and links", async () => {
  const onIntegrations = vi.fn();
  await render("Demo User", undefined, onIntegrations, vi.fn());
  const connect = [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Connect apps"),
  )!;
  await act(async () => connect.click());
  expect(onIntegrations).toHaveBeenCalledOnce();
  const menu = document.querySelector('[data-slot="popover-content"]')!;
  expect([...menu.querySelectorAll("button, a")].map((row) => row.textContent)).toEqual([
    "Settings",
    "Artifacts",
    "Board",
    "Skills",
    "Usage",
    "Get the cloud version",
    "Build the apps from source",
    "Docs",
    "Log out",
  ]);
  expect(host.querySelector('[data-testid="user-menu-trigger"]')?.getAttribute("aria-label")).toBe(
    "Account menu for Demo User",
  );
});
// Krypton, owner 2026-10-28: "move that skills after Board."
it("orders Settings, Artifacts, Board, Skills in the account menu", async () => {
  await render("Demo User", undefined, undefined, vi.fn());
  const menu = document.querySelector('[data-slot="popover-content"]')!;
  const rows = [...menu.querySelectorAll("button, a")].map((row) => row.textContent);
  const start = rows.indexOf("Settings");
  expect(start).toBeGreaterThanOrEqual(0);
  expect(rows.slice(start, start + 4)).toEqual(["Settings", "Artifacts", "Board", "Skills"]);
});
it("omits Board when unavailable", async () => {
  await render();
  expect(document.querySelector('[data-slot="popover-content"]')?.textContent).not.toContain(
    "Board",
  );
});

it("points self-hosters to building the apps from source, not the store apps", async () => {
  await render();
  const apps = [...document.querySelectorAll("a")].find(
    (link) => link.textContent === "Build the apps from source",
  )!;
  expect(apps.href).toBe("https://github.com/kryptonbothq/kryptonbot#apps");
});

it("falls back when app artwork fails and accepts replacement artwork", async () => {
  await render("Demo User", undefined, undefined, undefined, [
    { name: "Slack", logo: "https://example.test/slack.svg" },
  ]);
  const pill = [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Connect apps"),
  )!;
  await act(async () => pill.querySelector("img")!.dispatchEvent(new Event("error")));
  expect(pill.querySelector("img")).toBeNull();
  expect(pill.textContent).toContain("S");
  await render("Demo User", undefined, undefined, undefined, [
    { name: "Slack", logo: "https://example.test/new-slack.svg" },
  ]);
  expect(pill.querySelector("img")?.src).toBe("https://example.test/new-slack.svg");
});
it.each(["throw", "state"] as const)(
  "reveals a %s install failure after Later",
  async (failure) => {
    const install = bridge("ready");
    if (failure === "throw") install.mockRejectedValueOnce(new Error("offline"));
    else
      install.mockResolvedValueOnce({
        ...(await window.kryptonDesktop!.update.state()),
        phase: "error",
        message: "Update could not be installed",
      });
    await render();
    // The notice is a toast, which mounts and leaves on the toaster's own timers.
    const notice = () => document.querySelector('[aria-label="Desktop update"]');
    const later = () =>
      [...notice()!.querySelectorAll("button")].find((button) => button.textContent === "Later")!;
    await vi.waitFor(() => expect(notice()).not.toBeNull());
    await act(async () => later().click());
    await vi.waitFor(() => expect(notice()).toBeNull());
    await act(async () =>
      document.querySelector<HTMLButtonElement>('[aria-label="Install update"]')!.click(),
    );
    await vi.waitFor(() =>
      expect(notice()?.querySelector('[role="status"]')?.textContent).toBe(
        failure === "throw"
          ? "Could not complete the update. Try again."
          : "Update could not be installed",
      ),
    );
    await act(async () => later().click());
    await vi.waitFor(() => expect(notice()).toBeNull());
  },
);

it.each([
  [-20, 0],
  [25, 0],
  [26, 1],
  [48, 2],
  [69, 2],
  [70, 3],
  [200, 3],
])("fits marks into %ipx without consuming label or padding space", (width, count) => {
  expect(sidebarMarkCount(width)).toBe(count);
});

it("keeps at most three marks with the same tile and a missing-logo fallback", async () => {
  await render("Demo User", undefined, undefined, undefined, [
    { name: "Gmail", logo: "https://example.test/gmail.svg" },
    { name: "Notion" },
    { name: "GitHub", logo: "https://example.test/github.svg" },
    { name: "Slack" },
  ]);
  const tiles = [...host.querySelectorAll('span[aria-hidden="true"] > span')];
  expect(tiles).toHaveLength(3);
  expect(new Set(tiles.map((tile) => tile.className)).size).toBe(1);
  expect(tiles[1]!.textContent).toBe("N");
});

// Krypton, 2026-10-28: Support opens KRYPTON_SUPPORT_URL in a new tab; a Discord invite is labelled as the community.
async function menuRowsWithSupport(supportUrl: string | null) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith("/api/v1/krypton/client-config")
        ? Response.json({ cloud: false, supportUrl, cloudUrl: "https://krypton.bot" })
        : new Response("not found", { status: 404 }),
    ),
  );
  await render();
  await act(async () => {
    await queryClient.refetchQueries();
  });
  const menu = document.querySelector('[data-slot="popover-content"]')!;
  return [...menu.querySelectorAll("button, a")].map((row) => row.textContent);
}

it("shows no Support row when no support link is configured", async () => {
  await menuRowsWithSupport(null);
  expect(document.querySelector('[data-testid="menu-support"]')).toBeNull();
});

it("opens a configured Discord invite in a new tab, labelled as the community", async () => {
  const rows = await menuRowsWithSupport("https://discord.gg/krypton");
  expect(rows).toContain("Discord (Community & Support)Opens in a new tab");
  expect(
    document.querySelector('[data-testid="menu-support"] [data-testid="opens-outside"]'),
  ).not.toBeNull();
  const link = document.querySelector<HTMLAnchorElement>('[data-testid="menu-support"]')!;
  expect(link.href).toBe("https://discord.gg/krypton");
  expect(link.target).toBe("_blank");
  expect(link.rel).toBe("noopener noreferrer");
});

it("keeps the plain Support label for a non-Discord support link", async () => {
  const rows = await menuRowsWithSupport("https://help.example.com/");
  expect(rows).toContain("SupportOpens in a new tab");
  expect(rows).not.toContain("Discord (Community & Support)Opens in a new tab");
});

// Krypton, owner 2026-10-28: "move that skills after Board."
it("orders Settings, Artifacts, Board, Skills in the account menu", async () => {
  await render("Demo User", undefined, undefined, vi.fn());
  const menu = document.querySelector('[data-slot="popover-content"]')!;
  const rows = [...menu.querySelectorAll("button, a")].map((row) => row.textContent);
  const start = rows.indexOf("Settings");
  expect(start).toBeGreaterThanOrEqual(0);
  expect(rows.slice(start, start + 4)).toEqual(["Settings", "Artifacts", "Board", "Skills"]);
});

// Krypton, 2026-11-02: a green count follows "Connect apps" while apps are connected.
it("shows the connected count after Connect apps and hides it at 0", async () => {
  await render("Demo User", undefined, undefined, undefined, undefined, 4);
  const pill = [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Connect apps"),
  )!;
  const badge = pill.querySelector('[data-testid="connected-count-badge"]')!;
  expect(badge.textContent).toBe("44 connected");
  expect(badge.querySelector("[aria-hidden]")?.textContent).toBe("4");
  expect(badge.className).toContain("var(--color-success)");
  await render("Demo User", undefined, undefined, undefined, undefined, 0);
  expect(host.querySelector('[data-testid="connected-count-badge"]')).toBeNull();
  await render();
  expect(host.querySelector('[data-testid="connected-count-badge"]')).toBeNull();
});

const personal = {
  id: "org-personal",
  name: "Personal",
  defaultSpaceId: "s1",
  spaceIds: ["s1"],
  canManage: true,
  role: "owner" as const,
  memberCount: 1,
};
const work = {
  id: "org-work",
  name: "Work",
  defaultSpaceId: "s2",
  spaceIds: ["s2"],
  canManage: true,
  role: "owner" as const,
  memberCount: 1,
};

async function renderOrganizations(
  organizations: (typeof personal)[],
  onSwitchOrganization = vi.fn(),
  onCreateOrganization = vi.fn(),
) {
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <SidebarFooter
          name="Demo User"
          initials="DU"
          email="account@krypton.test"
          open
          onOpenChange={() => {}}
          onIntegrations={() => {}}
          onSkills={() => {}}
          onArtifacts={() => {}}
          onSettings={() => {}}
          onUsage={() => {}}
          onLogOut={() => {}}
          signingOut={false}
          logOutError={null}
          organizations={organizations}
          activeOrganizationId="org-personal"
          onSwitchOrganization={onSwitchOrganization}
          onCreateOrganization={onCreateOrganization}
        />
      </DesktopUpdatesProvider>,
    ),
  );
  return [...document.querySelector('[data-slot="popover-content"]')!.querySelectorAll("button")];
}

async function openOrganizations() {
  await act(async () =>
    (document.querySelector('[data-testid="organization-menu-trigger"]') as HTMLElement).click(),
  );
  const menus = document.querySelectorAll('[data-slot="popover-content"]');
  return [...menus[menus.length - 1]!.querySelectorAll("button")];
}

it("shows no organization row with one organization", async () => {
  const rows = await renderOrganizations([personal]);
  // Krypton fork: the plan rows lead the menu, never an organization row.
  expect(rows.some((row) => row.textContent === "Personal")).toBe(false);
});

it("lists organizations in a submenu with the active one checked, then New organization", async () => {
  const onSwitch = vi.fn();
  const onCreate = vi.fn();
  const rows = await renderOrganizations([personal, work], onSwitch, onCreate);
  expect(rows.map((row) => row.textContent).slice(0, 2)).toEqual(["Personal", "Settings"]);
  const items = await openOrganizations();
  expect(items.map((item) => item.textContent)).toEqual(["Personal", "Work", "New organization"]);
  expect(items[0]!.getAttribute("aria-current")).toBe("true");
  expect(items[0]!.querySelector("svg")).not.toBeNull();
  expect(items[1]!.hasAttribute("aria-current")).toBe(false);
  expect(items[1]!.querySelector("svg")).toBeNull();
  await act(async () => items[1]!.click());
  expect(onSwitch).toHaveBeenCalledWith(work);
  await act(async () => items[2]!.click());
  expect(onCreate).toHaveBeenCalled();
});

it("switches to another signed-in account or adds one from the account row", async () => {
  const other = { id: "user-other", name: "Other", email: "other@krypton.test", image: null };
  const onSwitchAccount = vi.fn();
  const onAddAccount = vi.fn();
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <SidebarFooter
          name="Demo User"
          initials="DU"
          email="account@krypton.test"
          open
          onOpenChange={() => {}}
          onIntegrations={() => {}}
          onSkills={() => {}}
          onArtifacts={() => {}}
          onSettings={() => {}}
          onLogOut={() => {}}
          signingOut={false}
          logOutError={null}
          accounts={[other]}
          onSwitchAccount={onSwitchAccount}
          onAddAccount={onAddAccount}
          onUsage={() => {}}
        />
      </DesktopUpdatesProvider>,
    ),
  );
  expect(document.body.textContent).toContain("Log out of all accounts");
  await act(async () =>
    (document.querySelector('[data-testid="account-menu-header"]') as HTMLElement).click(),
  );
  const menus = document.querySelectorAll('[data-slot="popover-content"]');
  const items = [...menus[menus.length - 1]!.querySelectorAll("button")];
  expect(items.map((item) => item.textContent)).toEqual([
    "Demo Useraccount@krypton.test",
    "Otherother@krypton.test",
    "Add another account",
  ]);
  expect(items[0]!.getAttribute("aria-current")).toBe("true");
  await act(async () => items[1]!.click());
  expect(onSwitchAccount).toHaveBeenCalledWith(other);
  await act(async () => items[2]!.click());
  expect(onAddAccount).toHaveBeenCalled();
});

it("lists the desktop app's other servers even where accounts cannot be switched", async () => {
  const onSwitchServer = vi.fn();
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <SidebarFooter
          name="Demo User"
          initials="DU"
          email="account@krypton.test"
          open
          onOpenChange={() => {}}
          onIntegrations={() => {}}
          onSkills={() => {}}
          onArtifacts={() => {}}
          onSettings={() => {}}
          onLogOut={() => {}}
          signingOut={false}
          logOutError={null}
          servers={["https://krypton.example.test"]}
          onSwitchServer={onSwitchServer}
          onUsage={() => {}}
        />
      </DesktopUpdatesProvider>,
    ),
  );
  await act(async () =>
    (document.querySelector('[data-testid="account-menu-header"]') as HTMLElement).click(),
  );
  const menus = document.querySelectorAll('[data-slot="popover-content"]');
  const items = [...menus[menus.length - 1]!.querySelectorAll("button")];
  expect(items.map((item) => item.textContent)).toEqual([
    "Demo Useraccount@krypton.test",
    "krypton.example.test",
  ]);
  await act(async () => items[1]!.click());
  expect(onSwitchServer).toHaveBeenCalledWith("https://krypton.example.test");
});
