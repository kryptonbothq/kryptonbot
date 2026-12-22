// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Modified for the Krypton fork, October 2026: Usage opens at the top; Providers tab before Models, Usage before Billing.
// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("@krypton/ui-web", async (importOriginal) => {
  const { useEffect, useState } = await import("react");
  return {
    ...(await importOriginal<typeof import("@krypton/ui-web")>()),
    Button: ({ children, ...props }: React.ComponentProps<"button">) => (
      <button type="button" {...props}>
        {children}
      </button>
    ),
    Dialog: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    DialogClose: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    DialogContent: ({
      children,
      showCloseButton: _showCloseButton,
      initialFocus: _initialFocus,
      ...props
    }: { children?: ReactNode; showCloseButton?: boolean; initialFocus?: unknown } & Omit<
      React.ComponentProps<"div">,
      "children"
    >) => {
      // Like the real portal, the content mounts after the dialog's first commit.
      const [mounted, setMounted] = useState(false);
      useEffect(() => setMounted(true), []);
      return <div {...props}>{mounted ? children : null}</div>;
    },
    DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
    DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
    buttonVariants: () => "",
  };
});

vi.mock("./AccountSettingsOverlay", () => ({
  ComputerSettingsPanel: ({ children }: { children?: ReactNode }) => <>{children}</>,
  GeneralSettingsPanels: () => null,
}));

vi.mock("./UsageSettingsPanel", () => ({
  UsageSettingsPanel: ({ panelRef }: { panelRef?: React.Ref<HTMLDivElement> }) => (
    <div ref={panelRef} tabIndex={-1} data-testid="usage-panel" />
  ),
}));
const { providerConfig, updaterStatus } = vi.hoisted(() => ({
  providerConfig: vi.fn(async (_spaceId: string | null): Promise<unknown> => null),
  updaterStatus: vi.fn(async (): Promise<unknown> => ({ installKind: "compose" })),
}));
vi.mock("../../lib/query/rpc", () => ({
  rpc: { updater: { status: updaterStatus } },
  createSpaceRpc: (spaceId: string | null) => ({
    memory: { providerConfig: () => providerConfig(spaceId) },
  }),
  selectedSpaceId: () => null,
  rpcForSpace: (spaceId: string) => ({
    memory: { providerConfig: () => providerConfig(spaceId) },
  }),
}));
vi.mock("./BillingSettingsPanel", () => ({ BillingSettingsPanel: () => null }));
// Usage shows upstream's plan cards above the panel; they read billing and usage queries of their own.
vi.mock("../../components/billing/PlanUsage", () => ({ PlanUsage: () => null }));
vi.mock("../KryptonBotAlerts", () => ({
  KryptonBotAlertsPanel: () => <div data-testid="bot-alerts-panel" />,
}));
vi.mock("./PaymentWalletSettingsPanel", () => ({ PaymentWalletSettingsPanel: () => null }));
vi.mock("./MemorySettingsOverlay", async () => {
  const { useSpaceRpc } = await import("../../lib/query/space-rpc");
  return {
    MemorySettingsOverlay: () => {
      void useSpaceRpc().memory.providerConfig();
      return null;
    },
  };
});
vi.mock("../../components/spaces/SpaceMembersSettings", () => ({
  SpaceMembersSettings: ({ space }: { space: { id: string } }) => (
    <div data-testid="space-members">{space.id}</div>
  ),
}));
vi.mock("./SpaceSettingOverrides", () => ({ SpaceSettingOverrides: () => null }));
vi.mock("./SpaceSettingsPanel", () => ({
  SpaceSettingsPanel: ({
    space,
    onDelete,
  }: {
    space: { name: string };
    onDelete: () => Promise<void>;
  }) => (
    <button type="button" data-testid="space-settings" onClick={() => void onDelete()}>
      {space.name}
    </button>
  ),
}));
const { scopes, recordScope } = vi.hoisted(() => {
  const scopes: string[] = [];
  return {
    scopes,
    recordScope:
      (name: string) =>
      ({ scope }: { scope: string }) => {
        scopes.push(`${name}:${scope}`);
        return null;
      },
  };
});
vi.mock("../model-settings/ModelSettingsOverlay", () => ({
  ModelSettingsOverlay: (props: { scope: string; view?: string }) =>
    recordScope(props.view === "providers" ? "providers" : "models")(props),
}));
vi.mock("./VoiceSettingsOverlay", () => ({ VoiceSettingsOverlay: recordScope("voice") }));
vi.mock("../../components/settings/ApprovalRulesSettings", () => ({
  ApprovalRulesSettings: recordScope("confirmations"),
}));
vi.mock("../../components/vault/VaultSettings", () => ({ VaultSettings: recordScope("vault") }));
vi.mock("./OrganizationSettingsPanel", () => ({
  OrganizationOptionsMenu: ({ onActivityLog }: { onActivityLog: () => void }) => (
    <button type="button" aria-label="Organization options" onClick={onActivityLog} />
  ),
  OrganizationSettingsPanel: ({
    page,
    onPageChange,
  }: {
    page: string;
    onPageChange: (page: "main" | "members" | "log") => void;
  }) => (
    <div data-testid="organization-page" data-page={page}>
      <button type="button" onClick={() => onPageChange("members")}>
        Members
      </button>
    </div>
  ),
}));
const { cloudComputerSize, pairedPhones } = vi.hoisted(() => ({
  cloudComputerSize: { current: false },
  pairedPhones: { current: [] as { deviceId: string; name: string }[] },
}));
vi.mock("../../components/computers/CloudComputerSizes", () => ({
  CloudComputerSizes: () => <div data-testid="cloud-computers" />,
  useCloudComputers: () => ({
    data: cloudComputerSize.current ? { savedSize: "standard" } : null,
    isError: false,
  }),
}));
vi.mock("../../components/computers/ComputerDeviceSettings", () => ({
  ComputerDeviceSettings: () => <div data-testid="computer-devices" />,
  useThisComputer: () => ({ thisComputer: null, plainHttp: false }),
  userDevicesQuery: () => ({
    queryKey: ["user:", "userDevices"],
    queryFn: async () => ({ devices: [], phones: pairedPhones.current }),
  }),
}));
vi.mock("../../components/computers/ComputersUnavailableHint", () => ({
  computersAreUnavailable: () => false,
}));

import { SettingsOverlay } from "./SettingsOverlay";

const acme = { id: "space-a", name: "Acme" };
const spaces = [acme, { id: "space-b", name: "Beta" }];

async function render(props: Partial<React.ComponentProps<typeof SettingsOverlay>>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rerender = async (next: Partial<React.ComponentProps<typeof SettingsOverlay>>) => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <SettingsOverlay
            name="Jamie"
            timezone={null}
            onTimezoneChange={async () => undefined}
            labs={[]}
            labsAvailable={["board"]}
            onLabToggle={async () => undefined}
            onClose={() => undefined}
            section="general"
            onSectionChange={() => undefined}
            shellRpc={{} as never}
            {...next}
          />
        </QueryClientProvider>,
      );
    });
  };
  await rerender(props);
  return {
    container,
    rerender,
    cleanup: async () => {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    },
  };
}

function button(container: HTMLElement, label: string) {
  const match = [...container.querySelectorAll("button")].find(
    (item) => item.getAttribute("aria-label") === label,
  );
  if (!match) throw new Error(`Missing ${label}`);
  return match;
}

it("lists the spaces under Spaces and opens the one picked", async () => {
  const onOpenSpace = vi.fn();
  const { container, cleanup } = await render({ spaces, onOpenSpace, section: "spaces" });
  try {
    const list = container.querySelector('[data-testid="settings-spaces"]');
    expect(list?.textContent).toContain("Acme");
    expect(list?.textContent).toContain("Beta");
    await act(async () => button(container, "Manage Beta").click());
    expect(onOpenSpace).toHaveBeenCalledWith("space-b");
  } finally {
    await cleanup();
  }
});

it("lists a lone space by name and opens its own page", async () => {
  const onOpenSpace = vi.fn();
  const { container, cleanup } = await render({
    space: acme,
    spaces: [acme],
    onOpenSpace,
    section: "spaces",
  });
  try {
    expect(container.querySelector('[data-testid="settings-spaces"]')?.textContent).toContain(
      "Acme",
    );
    expect(container.querySelector('[data-testid="space-members"]')).toBeNull();
    await act(async () => button(container, "Manage Acme").click());
    expect(onOpenSpace).toHaveBeenCalledWith("space-a");
  } finally {
    await cleanup();
  }
});

it("titles a space's page with its name and leads back to Spaces", async () => {
  const onDeleteSpace = vi.fn(async () => undefined);
  const onSectionChange = vi.fn();
  const { container, cleanup } = await render({
    space: { ...acme, canDelete: true },
    spaces,
    onDeleteSpace,
    onSectionChange,
    section: "space",
  });
  try {
    expect(container.querySelector("h2")?.textContent).toBe("Acme");
    expect(
      container.querySelector('[data-testid="settings-nav-spaces"]')?.getAttribute("aria-current"),
    ).toBe("page");
    const panel = container.querySelector<HTMLButtonElement>('[data-testid="space-settings"]');
    await act(async () => panel?.click());
    expect(onDeleteSpace).toHaveBeenCalledWith("space-a");
    await act(async () => button(container, "Back").click());
    expect(onSectionChange).toHaveBeenCalledWith("spaces");
  } finally {
    await cleanup();
  }
});

it("scrolls the tab strip to the open section once the dialog mounts, without moving the page", async () => {
  const scrollIntoView = vi.fn();
  const proto = HTMLElement.prototype as HTMLElement & { scrollIntoView: unknown };
  const originalScrollIntoView = proto.scrollIntoView;
  proto.scrollIntoView = scrollIntoView;
  // A narrow (mobile) strip: the tabs overflow it.
  const scrollWidth = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(900);
  const clientWidth = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320);
  const { container, rerender, cleanup } = await render({ section: "usage" });
  try {
    const usage = container.querySelector('[data-testid="settings-nav-usage"]');
    expect(scrollIntoView.mock.contexts).toContain(usage);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest", inline: "nearest" });
    await rerender({ section: "vault" });
    const vault = container.querySelector('[data-testid="settings-nav-vault"]');
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(vault);
  } finally {
    await cleanup();
    proto.scrollIntoView = originalScrollIntoView;
    scrollWidth.mockRestore();
    clientWidth.mockRestore();
  }
});

it("reports a section picked in the nav so the shell can keep it in the URL", async () => {
  const onSectionChange = vi.fn();
  const { container, cleanup } = await render({ onSectionChange });
  try {
    const usage = container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-usage"]');
    if (!usage) throw new Error("Missing Usage nav item");
    await act(async () => usage.click());
    expect(onSectionChange).toHaveBeenCalledWith("usage");
  } finally {
    await cleanup();
  }
});

it("opens Usage at the top: focuses its panel without scrolling to it", async () => {
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  const { container, rerender, cleanup } = await render({ section: "general" });
  try {
    const generalScroll = container.querySelector('[data-testid="settings-scroll"]');
    await rerender({ section: "usage" });
    const panel = container.querySelector<HTMLElement>('[data-testid="usage-panel"]');
    const call = focus.mock.contexts.indexOf(panel as HTMLElement);
    expect(call).toBeGreaterThanOrEqual(0);
    expect(focus.mock.calls[call]?.[0]).toEqual({ preventScroll: true });
    // A fresh scroll box per section, so Usage never inherits General's scroll position.
    expect(container.querySelector('[data-testid="settings-scroll"]')).not.toBe(generalScroll);
  } finally {
    focus.mockRestore();
    await cleanup();
  }
});

it("opens a linked billing section once billing turns out to be on", async () => {
  const { container, rerender, cleanup } = await render({
    section: "billing",
    billingEnabled: false,
  });
  const shown = () =>
    container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section");
  try {
    expect(shown()).toBe("general");
    await rerender({ section: "billing", billingEnabled: true });
    expect(shown()).toBe("billing");
  } finally {
    await cleanup();
  }
});

// Krypton fork: the bot alert switches apply to every account, so Notifications is always there.
it("opens Notifications with the bot alerts for an account without Krypton Cloud", async () => {
  const { container, cleanup } = await render({ section: "notifications" });
  try {
    expect(
      container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section"),
    ).toBe("notifications");
    expect(container.querySelector('[data-testid="bot-alerts-panel"]')).not.toBeNull();
  } finally {
    await cleanup();
  }
});

it("orders Providers before Models, Usage and Logs right before Billing, and Export & import last", async () => {
  scopes.length = 0;
  const { container, cleanup } = await render({ section: "providers", billingEnabled: true });
  try {
    const ids = [...container.querySelectorAll("nav button")].map((item) =>
      item.getAttribute("data-testid")?.replace("settings-nav-", ""),
    );
    expect(ids.indexOf("providers")).toBe(ids.indexOf("models") - 1);
    expect(ids.indexOf("usage")).toBe(ids.indexOf("billing") - 2);
    expect(ids.indexOf("logs")).toBe(ids.indexOf("billing") - 1);
    expect(ids.at(-1)).toBe("data");
    expect(scopes).toContain("providers:account");
  } finally {
    await cleanup();
  }
});

it("edits the account's models, voice, confirmations, and vault", async () => {
  scopes.length = 0;
  const props = { space: acme, spaces };
  const { container, rerender, cleanup } = await render({ ...props, section: "models" });
  try {
    for (const section of ["models", "voice", "confirmations", "vault"] as const) {
      await rerender({ ...props, section });
    }
    const vaultNav = container.querySelector('[data-testid="settings-nav-vault"]');
    expect(vaultNav?.textContent).toBe("Vault");
    expect(vaultNav?.getAttribute("aria-current")).toBe("page");
    expect(container.querySelector("h2")?.textContent).toBe("Vault");
    expect(new Set(scopes)).toEqual(
      new Set(["models:account", "voice:account", "confirmations:account", "vault:account"]),
    );
  } finally {
    await cleanup();
  }
});

it("reads account settings without naming the Space the app is showing", async () => {
  providerConfig.mockReset();
  const { cleanup } = await render({ space: spaces[1], spaces, section: "memory" });
  try {
    expect(providerConfig).toHaveBeenCalledWith(null);
    expect(providerConfig).not.toHaveBeenCalledWith(spaces[1]!.id);
  } finally {
    await cleanup();
  }
});

const updatesNav = (container: HTMLElement) =>
  container.querySelector('[data-testid="settings-nav-updates"]');

it("hides server updates and never requests server authority", async () => {
  const { container, cleanup } = await render({});
  try {
    expect(updatesNav(container)).toBeNull();
    expect(updaterStatus).not.toHaveBeenCalled();
  } finally {
    await cleanup();
  }
});

it("shows Updates in the desktop app", async () => {
  vi.stubGlobal("kryptonDesktop", { update: {} });
  const { container, cleanup } = await render({});
  try {
    expect(updatesNav(container)).not.toBeNull();
  } finally {
    await cleanup();
  }
});

it("offers Wallet only when the deployment has a wallet provider", async () => {
  const { container, rerender, cleanup } = await render({ section: "wallet" });
  const shown = () =>
    container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section");
  try {
    expect(container.querySelector('[data-testid="settings-nav-wallet"]')).toBeNull();
    expect(shown()).toBe("general");
    await rerender({ section: "wallet", paymentWalletProvider: { id: "link", name: "Link" } });
    expect(container.querySelector('[data-testid="settings-nav-wallet"]')).not.toBeNull();
    expect(shown()).toBe("wallet");
  } finally {
    await cleanup();
  }
});

it("hides Labs when the deployment turns every feature on", async () => {
  const { container, rerender, cleanup } = await render({ section: "labs", labsAvailable: [] });
  const shown = () =>
    container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section");
  try {
    expect(container.querySelector('[data-testid="settings-nav-labs"]')).toBeNull();
    expect(shown()).toBe("general");
    await rerender({ section: "labs", labsAvailable: ["board"] });
    expect(container.querySelector('[data-testid="settings-nav-labs"]')).not.toBeNull();
    expect(shown()).toBe("labs");
  } finally {
    await cleanup();
  }
});

it("says what a page is for only where its name does not", async () => {
  const general = await render({ section: "general" });
  try {
    expect(general.container.querySelector("h2 + p")).toBeNull();
  } finally {
    await general.cleanup();
  }
  const voice = await render({ section: "voice" });
  try {
    expect(voice.container.querySelector("h2 + p")?.textContent).toBe(
      "Calls, dictation, and replies read aloud.",
    );
  } finally {
    await voice.cleanup();
  }
});

it("offers Computers once the account has a cloud computer, with its size and paired computers", async () => {
  const none = await render({ section: "computer" });
  try {
    expect(none.container.querySelector('[data-testid="settings-nav-computer"]')).toBeNull();
    expect(none.container.querySelector('[data-testid="cloud-computers"]')).toBeNull();
  } finally {
    await none.cleanup();
  }
  cloudComputerSize.current = true;
  const some = await render({ section: "computer" });
  try {
    expect(some.container.querySelector('[data-testid="settings-nav-computer"]')?.textContent).toBe(
      "Computers",
    );
    expect(some.container.querySelector('[data-testid="cloud-computers"]')).not.toBeNull();
    expect(some.container.querySelector('[data-testid="computer-devices"]')).not.toBeNull();
  } finally {
    cloudComputerSize.current = false;
    await some.cleanup();
  }
});

it("offers Computers to an account whose only paired device is a phone", async () => {
  pairedPhones.current = [{ deviceId: "phone-1", name: "Pixel 9" }];
  const shown = await render({ section: "computer" });
  try {
    await vi.waitFor(() =>
      expect(shown.container.querySelector('[data-testid="computer-devices"]')).not.toBeNull(),
    );
  } finally {
    pairedPhones.current = [];
    await shown.cleanup();
  }
});

it("keeps the organization options in the page header, on the main Organization page only", async () => {
  const { container, rerender, cleanup } = await render({ section: "organization" });
  const header = () => container.querySelector('[data-testid="settings-header"]')!;
  const options = () => header().querySelector('button[aria-label="Organization options"]');
  const page = () =>
    container.querySelector('[data-testid="organization-page"]')?.getAttribute("data-page");
  try {
    expect(options()).not.toBeNull();

    await act(async () =>
      header()
        .querySelector<HTMLButtonElement>("button[aria-label='Organization options']")!
        .click(),
    );
    expect(page()).toBe("log");
    expect(options()).toBeNull();

    // Leaving the section resets the page, so coming back shows the main page and its menu.
    await rerender({ section: "general" });
    expect(options()).toBeNull();
    await rerender({ section: "organization" });
    expect(page()).toBe("main");
    expect(options()).not.toBeNull();

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-testid="organization-page"] button')!
        .click(),
    );
    expect(page()).toBe("members");
    expect(options()).toBeNull();
  } finally {
    await cleanup();
  }
});

it("finds a desktop shortcut from a different section and clears search on selection", async () => {
  vi.stubGlobal("kryptonDesktop", { pointAskSettings: {} });
  const onSectionChange = vi.fn();
  const { container, cleanup } = await render({ section: "spaces", onSectionChange });
  try {
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    const nav = container.querySelector("nav")!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const search = (query: string) =>
      act(async () => {
        set.call(input, query);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await search("no-such-setting");
    expect(nav.querySelector("button")).toBeNull();
    await search("SHORTCUT");
    expect(nav.querySelectorAll("button")).toHaveLength(1);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onSectionChange).toHaveBeenCalledWith("live");
    expect(input.value).toBe("");
    expect(nav.querySelectorAll("button").length).toBeGreaterThan(1);
  } finally {
    await cleanup();
  }
});

it("moves focus to the matching setting after its page mounts", async () => {
  const onSectionChange = vi.fn();
  const { container, rerender, cleanup } = await render({ section: "general", onSectionChange });
  try {
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "kanban",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector<HTMLButtonElement>("nav button")!.click());
    expect(onSectionChange).toHaveBeenCalledWith("labs");
    await rerender({ section: "labs" });
    const toggle = container.querySelector('[data-testid="lab-board-toggle"]');
    expect(toggle).not.toBeNull();
    expect(document.activeElement).toBe(toggle);
  } finally {
    await cleanup();
  }
});
