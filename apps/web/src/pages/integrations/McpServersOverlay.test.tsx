// Modified for the Krypton fork, October 2026: application identity and runtime namespace; servers table with a side sheet.
// @vitest-environment jsdom

import type { McpServer } from "@krypton/contracts";
import { MCP_OAUTH_CLIENT_REQUIRED } from "@krypton/contracts";
import { deferred } from "@krypton/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { connectMcpOauth } from "../../lib/integrations/mcp-connect";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { McpServersOverlay } from "./McpServersOverlay";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  spaceAccess: vi.fn().mockResolvedValue({ servers: [], spaces: [] }),
  create: vi.fn(),
  createForBots: vi.fn(),
  createInSpaces: vi.fn(),
  createForOrganization: vi.fn(),
  test: vi.fn(),
  tools: vi.fn(),
  organizationTools: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  agents: vi.fn(),
  addAccount: vi.fn(),
}));
const access = vi.hoisted(() => ({ all: vi.fn(), bots: vi.fn() }));
const api = vi.hoisted(() => ({
  mcp: { servers: mocks, assignments: { all: access.all }, oauth: { disconnect: vi.fn() } },
  bots: { list: access.bots },
  me: vi.fn(),
  spaces: { list: vi.fn() },
}));
// Krypton: the real space pickers render (they show nothing for a single space).


// One toggle button per bot stands in for the popover (BotMultiSelect has its own test).
vi.mock("../../components/BotMultiSelect", async () => {
  const { createElement } = await import("react");
  return {
    BotMultiSelect: ({
      bots,
      value,
      onChange,
      disabled,
    }: {
      bots: Array<{ id: string; name: string }>;
      value: string[];
      onChange: (next: string[]) => void;
      disabled: boolean;
    }) =>
      createElement(
        "div",
        null,
        bots.map((bot) =>
          createElement(
            "button",
            {
              key: bot.id,
              disabled,
              onClick: () =>
                onChange(
                  value.includes(bot.id) ? value.filter((id) => id !== bot.id) : [...value, bot.id],
                ),
            },
            bot.name,
          ),
        ),
      ),
  };
});

vi.mock("@krypton/chat-ui/web", () => ({
  useLinkFavicon: () => ({ icon: null, unusable: () => undefined }),
}));

const organizations = vi.hoisted(() => ({
  current: {
    organizations: [] as Array<{
      id: string;
      name: string;
      role: string;
      memberCount: number;
      spaceIds?: string[];
    }>,
    activeOrganizationId: null as string | null,
  },
}));
vi.mock("../../lib/spaces/organizations", () => ({
  useOrganizations: () => organizations.current,
}));

vi.mock("../../lib/query/rpc", () => ({
  rpc: api,
  rpcForSpace: () => api,
  createSpaceRpc: () => api,
  selectedSpaceId: () => null,
}));
vi.mock("../../lib/integrations/mcp-connect", () => ({
  MCP_OAUTH_CHANNEL: "test",
  mcpOAuthRedirectUri: () => "https://app.example.test/mcp/oauth/callback",
  connectMcpOauth: vi.fn(),
  subscribeMcpSignIn: () => () => undefined,
  mcpSignInWaiting: () => null,
}));
vi.mock("../../lib/copy-text", () => ({
  useCopyText: () => [false, vi.fn()] as const,
}));
vi.mock("@krypton/ui-web", async () => {
  const { createElement } = await import("react");
  const container = ({ children }: { children: ReactNode }) => createElement("div", null, children);
  return Object.fromEntries([
    ["BotAvatar", () => null],
    ["cn", (...classes: unknown[]) => classes.filter(Boolean).join(" ")],
    ...[
      "AlertDialog",
      "AlertDialogContent",
      "AlertDialogDescription",
      "AlertDialogFooter",
      "AlertDialogHeader",
      "AlertDialogTitle",
      "AlertDialogCancel",
      "Badge",
      "Dialog",
      "DialogClose",
      "DialogContent",
      "DialogDescription",
      "DialogHeader",
      "DialogTitle",
      "Field",
      "FieldError",
      "FieldDescription",
      "FieldGroup",
      "FieldLabel",
      "FieldTitle",
      "FormActions",
      "SectionHeading",
      "Spinner",
      "Tabs",
      "TabsList",
      "TabsTrigger",
      "Toggle",
      // The overflow menu renders its items inline, as if always open.
      "DropdownMenu",
      "DropdownMenuContent",
      "DropdownMenuSeparator",
      "DropdownMenuTrigger",
      "Sheet",
      "SheetContent",
      "SheetDescription",
      "SheetHeader",
      "SheetTitle",
    ].map((name) => [name, container]),
    ...["Button", "AlertDialogAction", "DropdownMenuItem"].map((name) => [
      name,
      ({
        children,
        onClick,
        disabled,
        "aria-label": label,
      }: {
        children: ReactNode;
        onClick: () => void;
        disabled?: boolean;
        "aria-label"?: string;
      }) => createElement("button", { onClick, disabled, "aria-label": label }, children),
    ]),
    [
      "DropdownMenuCheckboxItem",
      ({
        children,
        checked,
        onCheckedChange,
      }: {
        children: ReactNode;
        checked: boolean;
        onCheckedChange: (checked: boolean) => void;
      }) =>
        createElement(
          "button",
          { "aria-checked": checked, onClick: () => onCheckedChange(!checked) },
          children,
        ),
    ],
    [
      "Input",
      ({
        id,
        value,
        placeholder,
        onChange,
        "aria-label": label,
      }: {
        id?: string;
        value?: string;
        placeholder?: string;
        onChange?: () => void;
        "aria-label"?: string;
      }) =>
        createElement("input", {
          id,
          value,
          placeholder,
          onChange,
          readOnly: !onChange,
          "aria-label": label,
        }),
    ],
    ["Textarea", () => null],
    [
      "OptionSelect",
      ({
        options,
        onValueChange,
      }: {
        options: Array<{ value: string; label: string }>;
        onValueChange: (value: string) => void;
      }) =>
        createElement(
          "div",
          null,
          options.map((option) =>
            createElement(
              "button",
              { key: option.value, onClick: () => onValueChange(option.value) },
              option.label,
            ),
          ),
        ),
    ],
    [
      "Checkbox",
      ({
        id,
        checked,
        onCheckedChange,
      }: {
        id?: string;
        checked?: boolean;
        onCheckedChange?: (checked: boolean) => void;
      }) =>
        createElement("button", {
          id,
          type: "button",
          "aria-pressed": String(checked === true),
          onClick: () => onCheckedChange?.(!checked),
        }),
    ],
    ["toast", { success: vi.fn(), error: vi.fn() }],
  ]);
});

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  access.all.mockReset().mockResolvedValue([]);
  mocks.agents.mockReset();
  access.bots.mockReset().mockResolvedValue([]);
  organizations.current = { organizations: [], activeOrganizationId: null };
  api.spaces.list.mockReset().mockResolvedValue({ spaces: [] });
  api.me.mockReset().mockResolvedValue({ spaceId: "space_1" });
});

function overlay(editServerId?: string, stdioEnabled = true, onBack?: () => void) {
  return (
    <QueryClientProvider client={client}>
      <McpServersOverlay
        editServerId={editServerId}
        stdioEnabled={stdioEnabled}
        onClose={() => {}}
        onBack={onBack}
      />
    </QueryClientProvider>
  );
}

function server(id: string, status = "unknown") {
  return {
    id,
    name: id,
    transport: "stdio",
    oauthStatus: "none",
    health: { status },
    enabled: true,
  } as McpServer;
}

function oauthServer(id: string) {
  return {
    id,
    name: id,
    spaceId: "space_1",
    transport: "streamable_http",
    endpoint: "https://provider.example.com/mcp",
    oauthStatus: "connected",
    health: { status: "ok" },
    enabled: true,
    headerKeys: [],
    envKeys: [],
    fileKeys: [],
  } as unknown as McpServer;
}

async function clickToolButton(host: HTMLElement, label: string) {
  const button = await vi.waitFor(() => {
    const found = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
    expect(found).toBeDefined();
    return found!;
  });
  await act(async () => button.click());
}

// Krypton: a row opens its side sheet, which lists the tools on request.
async function openTools(host: HTMLElement) {
  const open = await vi.waitFor(() => {
    const found = host.querySelector<HTMLButtonElement>('[aria-label="Open tracker"]');
    expect(found).not.toBeNull();
    return found!;
  });
  await act(async () => open.click());
  await clickToolButton(host, "Show tools");
}

it("keeps newly listed tools off when editing organization access", async () => {
  mocks.list.mockReset().mockResolvedValue([
    {
      ...oauthServer("tracker"),
      slug: "tracker",
      organization: true,
      manageable: true,
      organizationTools: ["resume"],
      revision: 3,
      health: { status: "ok", toolCount: 2 },
    },
  ]);
  mocks.tools.mockResolvedValue([
    { name: "resume", description: "Resume" },
    { name: "new_action", description: "New action", approvalKey: "mcp__tracker__new_action" },
  ]);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay()));
    await openTools(host);
    await clickToolButton(host, "Edit organization access");
    expect(host.querySelector("#organization-tool-1")?.getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelector("#organization-tool-0")?.getAttribute("aria-pressed")).toBe("true");
  } finally {
    await act(async () => root.unmount());
  }
});

it("refreshes a stale revision and can deny every tool while the shared server is offline", async () => {
  const shared = {
    ...oauthServer("tracker"),
    slug: "tracker",
    organization: true,
    manageable: true,
    organizationTools: null,
    revision: 3,
    health: { status: "error", toolCount: null },
  };
  mocks.list
    .mockReset()
    .mockResolvedValueOnce([shared])
    .mockResolvedValue([{ ...shared, revision: 4 }]);
  mocks.tools.mockClear();
  mocks.organizationTools
    .mockReset()
    .mockRejectedValueOnce(Object.assign(new Error("Changed"), { code: "CONFLICT" }))
    .mockResolvedValue({ ok: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay()));
    await openTools(host);
    for (const retry of [false, true]) {
      if (retry) {
        await vi.waitFor(() => expect(host.querySelector('[role="status"]')).not.toBeNull());
        expect(host.querySelector("#organization-all-tools")?.getAttribute("aria-pressed")).toBe(
          "false",
        );
        await clickToolButton(host, "Save organization access");
        expect(mocks.organizationTools).toHaveBeenCalledOnce();
        await clickToolButton(host, "Cancel");
      }
      await clickToolButton(host, "Edit organization access");
      await act(async () =>
        host.querySelector<HTMLButtonElement>("#organization-all-tools")!.click(),
      );
      await clickToolButton(host, "Save organization access");
    }
    await vi.waitFor(() => expect(host.querySelector("#organization-all-tools")).toBeNull());
    expect(mocks.tools).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});

it("disconnecting also empties the server's own sign-in browser", async () => {
  const clear = vi.fn().mockResolvedValue(undefined);
  window.kryptonDesktop = {
    platform: "darwin",
    mcpBrowser: { clear, onOAuthCallback: () => () => {} },
  } as unknown as NonNullable<Window["kryptonDesktop"]>;
  mocks.list.mockReset().mockResolvedValue([oauthServer("Mobbin")]);
  api.mcp.oauth.disconnect.mockReset().mockResolvedValue({ ok: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay()));
    await vi.waitFor(() => expect(host.textContent).toContain("Disconnect"));
    const item = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Disconnect",
    );
    await act(async () => item?.click());
    await vi.waitFor(() => expect(clear).toHaveBeenCalledWith("Mobbin"));
    expect(api.mcp.oauth.disconnect).toHaveBeenCalledWith({ serverId: "Mobbin" });
  } finally {
    await act(async () => root.unmount());
    delete window.kryptonDesktop;
  }
});

it("offers stdio only where the deployment runs it, and still shows existing stdio servers", async () => {
  mocks.list
    .mockReset()
    .mockResolvedValue([
      { ...server("files"), hasArgs: false, envKeys: [], fileKeys: [], headerKeys: [] },
    ]);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay(undefined, false)));
    await vi.waitFor(() => expect(host.textContent).toContain("files"));
    expect(host.textContent).not.toContain("STDIO");

    // Editing an existing stdio server keeps its tab until the edit ends.
    await act(async () => root.render(overlay("files", false)));
    await vi.waitFor(() => expect(host.textContent).toContain("STDIO"));
    const button = (label: string) =>
      Array.from(host.querySelectorAll("button")).find((item) => item.textContent === label);
    await act(async () => button("Cancel")?.click());
    expect(host.textContent).not.toContain("STDIO");

    // The list leads; Add server opens the form in a side sheet.
    await act(async () => root.render(overlay()));
    await act(async () => button("Add server")?.click());
    expect(host.textContent).toContain("STDIO");
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps each concurrent connection test busy until its own request finishes", async () => {
  const servers = ["one", "two"].map(
    (id) =>
      ({
        id,
        name: id,
        transport: "stdio",
        oauthStatus: "none",
        health: { status: "unknown" },
        enabled: true,
      }) as McpServer,
  );
  mocks.list.mockResolvedValue(servers);
  const finish = new Map<string, (server: McpServer) => void>();
  mocks.test.mockImplementation(
    ({ id }: { id: string }) => new Promise((resolve) => finish.set(id, resolve)),
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay()));
    await vi.waitFor(() => expect(host.textContent).toContain("Test"));
    const buttons = Array.from(host.querySelectorAll("button")).filter(
      (button) => button.textContent === "Test",
    );
    expect(buttons).toHaveLength(2);
    await act(async () => {
      buttons[0]?.click();
      buttons[1]?.click();
    });
    expect(buttons.every((button) => button.disabled)).toBe(true);
    await act(async () => finish.get("two")?.(servers[1] as McpServer));
    expect(buttons[0]?.disabled).toBe(true);
    expect(buttons[1]?.disabled).toBe(false);
    await act(async () => finish.get("one")?.(servers[0] as McpServer));
    expect(buttons.every((button) => !button.disabled)).toBe(true);
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([
  [403, 2],
  [404, 2],
  [503, 5],
])("after a %i install poll, list requests total %i", async (status, requests) => {
  vi.useFakeTimers();
  const installing = {
    id: "one",
    name: "one",
    transport: "stdio",
    oauthStatus: "none",
    health: { status: "installing" },
    enabled: true,
  } as McpServer;
  mocks.list
    .mockReset()
    .mockResolvedValueOnce([installing])
    .mockRejectedValueOnce(Object.assign(new Error("Refused"), { status }))
    .mockResolvedValue([installing]);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay()));
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.list).toHaveBeenCalledTimes(requests);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("opens a server's form and saves it in place, sending blank values to keep what is stored", async () => {
  const server = {
    id: "srv_1",
    slug: "docs",
    name: "docs",
    description: "",
    transport: "streamable_http",
    endpoint: "https://mcp.example.test/mcp",
    command: null,
    hasArgs: false,
    envKeys: [],
    fileKeys: [],
    headerKeys: ["Authorization", "X-Team"],
    oauthStatus: "none",
    oauthClientId: null,
    hasSecret: false,
    health: { status: "unknown" },
    enabled: true,
  } as unknown as McpServer;
  mocks.list.mockReset().mockResolvedValue([server]);
  mocks.update.mockReset().mockResolvedValue(server);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay("srv_1")));
    const save = await vi.waitFor(() => {
      const button = Array.from(host.querySelectorAll("button")).find(
        (item) => item.textContent === "Save",
      );
      expect(button).toBeDefined();
      return button;
    });
    await act(async () => save?.click());
    expect(mocks.update).toHaveBeenCalledWith({
      id: "srv_1",
      config: expect.objectContaining({
        slug: "docs",
        transport: "streamable_http",
        endpoint: "https://mcp.example.test/mcp",
        headers: { Authorization: "", "X-Team": "" },
      }),
    });
  } finally {
    await act(async () => root.unmount());
  }
});

it("saves a server that must keep tool results whole", async () => {
  const server = {
    id: "srv_1",
    slug: "docs",
    name: "docs",
    description: "",
    transport: "streamable_http",
    endpoint: "https://mcp.example.test/mcp",
    command: null,
    hasArgs: false,
    envKeys: [],
    fileKeys: [],
    headerKeys: [],
    oauthStatus: "none",
    oauthClientId: null,
    hasSecret: false,
    health: { status: "unknown" },
    enabled: true,
  } as unknown as McpServer;
  mocks.list.mockReset().mockResolvedValue([server]);
  mocks.update.mockReset().mockResolvedValue(server);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay("srv_1")));
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLInputElement>("#mcp-name")?.value).toBe("docs"),
    );
    const box = host.querySelector<HTMLButtonElement>("#mcp-verbatim-results");
    expect(box?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => box?.click());
    await vi.waitFor(() =>
      expect(host.querySelector("#mcp-verbatim-results")?.getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
    const save = Array.from(host.querySelectorAll("button")).find(
      (item) => item.textContent === "Save",
    );
    await act(async () => save?.click());
    expect(mocks.update).toHaveBeenCalledWith({
      id: "srv_1",
      config: expect.objectContaining({ verbatimResults: true }),
    });
  } finally {
    await act(async () => root.unmount());
  }
});

it("points a server that cannot register a client at the client ID fields", async () => {
  const remote = {
    id: "srv_1",
    slug: "docs",
    name: "docs",
    description: "",
    transport: "streamable_http",
    endpoint: "https://mcp.example.test/mcp",
    command: null,
    hasArgs: false,
    envKeys: [],
    fileKeys: [],
    headerKeys: [],
    oauthStatus: "none",
    oauthClientId: null,
    hasSecret: false,
    health: { status: "unknown" },
    enabled: true,
  } as unknown as McpServer;
  const needsClient = {
    ...remote,
    health: { status: "error", code: MCP_OAUTH_CLIENT_REQUIRED },
  } as unknown as McpServer;
  mocks.list.mockReset().mockResolvedValueOnce([remote]).mockResolvedValue([needsClient]);
  vi.mocked(connectMcpOauth).mockRejectedValueOnce(
    Object.assign(new Error("Incompatible auth server"), { code: MCP_OAUTH_CLIENT_REQUIRED }),
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((item) => item.textContent === label);
  const advancedOpen = () =>
    host.querySelector('[data-slot="disclosure"]')?.hasAttribute("data-open") ?? false;
  try {
    await act(async () => root.render(overlay()));
    await vi.waitFor(() => expect(button("Sign in")).toBeDefined());
    expect(advancedOpen()).toBe(false);

    await act(async () => button("Sign in")?.click());
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Needs an OAuth client ID");
    expect(button("Save")).toBeDefined();
    expect(advancedOpen()).toBe(true);

    // The server now says why, and a sign-in that cannot work is no longer offered.
    await vi.waitFor(() =>
      expect(host.querySelector('[data-testid="mcp-health"]')?.textContent).toContain(
        "Needs an OAuth client ID",
      ),
    );
    expect(button("Sign in")).toBeUndefined();
    await act(async () => button("Cancel")?.click());
    expect(advancedOpen()).toBe(false);
    // Back on the list, the row says why instead of offering a sign-in that cannot work.
    expect(host.textContent).toContain("Needs an OAuth client ID");
    expect(button("Sign in")).toBeUndefined();
    await act(async () => button("Edit")?.click());
    expect(advancedOpen()).toBe(true);
  } finally {
    await act(async () => root.unmount());
  }
});

it("never shows stored stdio arguments and sends none back when they were not edited", async () => {
  const server = {
    id: "srv_2",
    slug: "files",
    name: "files",
    description: "",
    transport: "stdio",
    endpoint: null,
    command: "npx",
    hasArgs: true,
    envKeys: [],
    fileKeys: [],
    headerKeys: [],
    oauthStatus: "none",
    oauthClientId: null,
    hasSecret: false,
    health: { status: "unknown" },
    enabled: true,
  } as unknown as McpServer;
  mocks.list.mockReset().mockResolvedValue([server]);
  mocks.update.mockReset().mockResolvedValue(server);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay("srv_2")));
    const save = await vi.waitFor(() => {
      const button = Array.from(host.querySelectorAll("button")).find(
        (item) => item.textContent === "Save",
      );
      expect(button).toBeDefined();
      return button;
    });
    const args = host.querySelector<HTMLInputElement>("#mcp-args");
    expect(args?.value).toBe("");
    expect(args?.placeholder).toBe("Stored encrypted");
    await act(async () => save?.click());
    expect(mocks.update).toHaveBeenCalledWith({
      id: "srv_2",
      config: expect.objectContaining({ args: [] }),
    });
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps a stored OAuth client it shows when the edit leaves it alone", async () => {
  const server = {
    id: "srv_3",
    slug: "mail",
    name: "mail",
    description: "",
    transport: "stdio",
    endpoint: null,
    command: "npx",
    hasArgs: false,
    envKeys: ["TOKEN"],
    fileKeys: [],
    headerKeys: [],
    oauthStatus: "connected",
    oauthClientId: "client-placeholder",
    oauthAuthorizationServer: "https://issuer.example.test/",
    hasSecret: true,
    health: { status: "unknown" },
    enabled: true,
  } as unknown as McpServer;
  mocks.list.mockReset().mockResolvedValue([server]);
  mocks.update.mockReset().mockResolvedValue(server);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay("srv_3")));
    const advanced = await vi.waitFor(() => {
      const button = Array.from(host.querySelectorAll("button")).find(
        (item) => item.textContent === "Advanced",
      );
      expect(button).toBeDefined();
      return button;
    });
    await act(async () => advanced?.click());
    expect(host.querySelector<HTMLInputElement>("#mcp-oauth-client-id")?.value).toBe(
      "client-placeholder",
    );
    const save = Array.from(host.querySelectorAll("button")).find(
      (item) => item.textContent === "Save",
    );
    await act(async () => save?.click());
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0]?.[0].config.oauthClient).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
  }
});

it("asks for a stdio client's authorization server instead of sending it blank", async () => {
  const server = {
    id: "srv_4",
    slug: "mail",
    name: "mail",
    description: "",
    transport: "stdio",
    endpoint: null,
    command: "npx",
    hasArgs: false,
    envKeys: [],
    fileKeys: [],
    headerKeys: [],
    oauthStatus: "connected",
    oauthClientId: "client-placeholder",
    oauthAuthorizationServer: "https://issuer.example.test/",
    hasSecret: true,
    health: { status: "unknown" },
    enabled: true,
  } as unknown as McpServer;
  mocks.list.mockReset().mockResolvedValue([server]);
  mocks.update.mockReset().mockResolvedValue(server);
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((item) => item.textContent === label);
  try {
    await act(async () => root.render(overlay("srv_4")));
    await vi.waitFor(() => expect(button("Advanced")).toBeDefined());
    await act(async () => button("Advanced")?.click());
    await act(async () => {
      const input = host.querySelector<HTMLInputElement>("#mcp-oauth-authorization-server")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Save")?.click());
    expect(mocks.update).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Add the OAuth client's authorization server.");
  } finally {
    await act(async () => root.unmount());
  }
});

it("reopens with cached servers and refreshes them in the background", async () => {
  mocks.list.mockReset().mockResolvedValue([server("cached")]);
  const host = document.createElement("div");
  const first = createRoot(host);
  await act(async () => first.render(overlay()));
  await vi.waitFor(() => expect(host.textContent).toContain("cached"));
  await act(async () => first.unmount());
  await client.invalidateQueries();

  const finish = deferred<McpServer[]>();
  mocks.list.mockImplementationOnce(() => finish.promise);
  const second = createRoot(host);
  try {
    await act(async () => second.render(overlay()));
    // Painted from the cache while the refresh is still out.
    expect(host.textContent).toContain("cached");
    expect(mocks.list).toHaveBeenCalledTimes(2);
    await act(async () => finish.resolve([server("cached"), server("added")]));
    await vi.waitFor(() => expect(host.textContent).toContain("added"));
  } finally {
    await act(async () => second.unmount());
  }
});

it("keeps a test result when an older list read lands after it", async () => {
  mocks.list.mockReset().mockResolvedValue([server("one")]);
  const host = document.createElement("div");
  const first = createRoot(host);
  await act(async () => first.render(overlay()));
  await act(async () => first.unmount());
  await client.invalidateQueries();

  const finishRead = deferred<McpServer[]>();
  mocks.list.mockImplementationOnce(() => finishRead.promise);
  mocks.test.mockReset().mockResolvedValue(server("one", "ok"));
  const second = createRoot(host);
  try {
    await act(async () => second.render(overlay()));
    const testButton = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Test",
    );
    await act(async () => testButton?.click());
    // The read started before the test and must not bring back its older health.
    await act(async () => finishRead.resolve([server("one")]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    const cached = client
      .getQueryCache()
      .findAll({ predicate: (query) => JSON.stringify(query.queryKey).includes('"servers"') })
      .map((query) => query.state.data as McpServer[] | undefined);
    expect(cached[0]?.[0]?.health.status).toBe("ok");
  } finally {
    await act(async () => second.unmount());
  }
});

it.each([
  ["still loading", () => new Promise(() => undefined)],
  ["failed", () => Promise.reject(new Error("offline"))],
])("keeps agent access unchangeable while assignments are %s", async (state, read) => {
  mocks.list.mockReset().mockResolvedValue([server("docs")]);
  access.bots.mockResolvedValue([{ id: "bot_1", name: "Ada" }]);
  access.all.mockImplementation(read);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay()));
    const agentButtons = () =>
      Array.from(host.querySelectorAll("button")).filter((button) => button.textContent === "Ada");
    // The server's row; the add form is a separate step.
    await vi.waitFor(() => expect(agentButtons()).toHaveLength(1));
    for (const button of agentButtons()) {
      expect(button.disabled).toBe(true);
      await act(async () => button.click());
    }
    expect(mocks.agents).not.toHaveBeenCalled();
    if (state === "failed") {
      await vi.waitFor(() => expect(host.textContent).toContain("Could not load MCP servers"));
    }
  } finally {
    await act(async () => root.unmount());
  }
});

it("waits for one bot access change before taking the next", async () => {
  // Each change sends the whole list, so a second one built on the old list would undo the first.
  mocks.list.mockReset().mockResolvedValue([server("docs")]);
  mocks.agents.mockReturnValue(deferred().promise);
  access.bots.mockResolvedValue([
    { id: "bot_1", name: "Ada", color: "#F97316" },
    { id: "bot_2", name: "Grace", color: "#6366F1" },
  ]);
  access.all.mockResolvedValue(
    ["bot_1", "bot_2"].map((botId) => ({
      botId,
      serverId: "docs",
      allowAllTools: true,
      allowedTools: [],
    })),
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay()));
    // The row's agents picker is mocked as one toggle per bot.
    const option = (name: string) =>
      Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
        (item) => item.textContent === name,
      );
    await vi.waitFor(() => expect(option("Ada")?.disabled).toBe(false));
    await act(async () => option("Ada")!.click());
    await act(async () => option("Grace")!.click());
    expect(mocks.agents.mock.calls).toEqual([[{ id: "docs", allBots: false, botIds: ["bot_2"] }]]);
  } finally {
    await act(async () => root.unmount());
  }
});

it("says that a bot access change failed and takes another", async () => {
  mocks.list.mockReset().mockResolvedValue([{ ...server("docs"), allBots: true }]);
  mocks.agents.mockRejectedValue(new Error("offline"));
  access.bots.mockResolvedValue([
    { id: "bot_1", name: "Ada", color: "#F97316" },
    { id: "bot_2", name: "Grace", color: "#6366F1" },
  ]);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay()));
    const option = () =>
      Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
        (item) => item.textContent === "Ada",
      );
    await vi.waitFor(() => expect(option()?.disabled).toBe(false));
    await act(async () => option()!.click());
    await vi.waitFor(() => expect(host.textContent).toContain("offline"));
    await act(async () => option()!.click());
    expect(mocks.agents).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
  }
});

it("narrows a server shared with every agent to the ones left selected", async () => {
  const shared = { ...server("docs"), allBots: true };
  mocks.list.mockReset().mockResolvedValue([shared]);
  mocks.agents.mockResolvedValue({ server: { ...shared, allBots: false }, assignments: [] });
  access.bots.mockResolvedValue([
    { id: "bot_1", name: "Ada", color: "#F97316" },
    { id: "bot_2", name: "Grace", color: "#6366F1" },
  ]);
  access.all.mockResolvedValue([
    { botId: "bot_1", serverId: "other", allowAllTools: true, allowedTools: [] },
  ]);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay()));
    // The row's agents picker (mocked as one toggle per bot) starts with every bot checked.
    const cardButton = (name: string) =>
      Array.from(host.querySelectorAll("button")).find((button) => button.textContent === name);
    await vi.waitFor(() => expect(cardButton("Ada")?.disabled).toBe(false));
    mocks.agents.mockResolvedValue({
      server: { ...shared, allBots: false },
      assignments: [{ botId: "bot_2", serverId: "docs", allowAllTools: true, allowedTools: [] }],
    });
    await act(async () => cardButton("Ada")!.click());
    expect(mocks.agents).toHaveBeenCalledWith({ id: "docs", allBots: false, botIds: ["bot_2"] });
    // Krypton fork: the saved access reaches the table on the query cache's next tick.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    // Picking every bot again shares it with all of them, new ones too.
    mocks.agents.mockResolvedValue({
      server: shared,
      assignments: [
        { botId: "bot_1", serverId: "docs", allowAllTools: true, allowedTools: [] },
        { botId: "bot_2", serverId: "docs", allowAllTools: true, allowedTools: [] },
      ],
    });
    await act(async () => cardButton("Ada")!.click());
    expect(mocks.agents).toHaveBeenLastCalledWith({
      id: "docs",
      allBots: true,
      botIds: ["bot_2", "bot_1"],
    });
  } finally {
    await act(async () => root.unmount());
  }
});

it("says when reopening could not refresh, while still showing the cached servers", async () => {
  mocks.list.mockReset().mockResolvedValue([server("cached")]);
  const host = document.createElement("div");
  const first = createRoot(host);
  await act(async () => first.render(overlay()));
  await vi.waitFor(() => expect(host.textContent).toContain("cached"));
  await act(async () => first.unmount());
  await client.invalidateQueries();

  mocks.list.mockRejectedValue(new Error("offline"));
  const second = createRoot(host);
  try {
    await act(async () => second.render(overlay()));
    await vi.waitFor(() => expect(host.textContent).toContain("Could not load MCP servers"));
    expect(host.textContent).toContain("cached");
  } finally {
    await act(async () => second.unmount());
  }
});

function remoteServer(patch: Partial<McpServer> = {}) {
  return {
    id: "srv_r",
    slug: "public",
    name: "public",
    description: "",
    transport: "streamable_http",
    endpoint: "https://mcp.example.test/mcp",
    command: null,
    args: [],
    envKeys: [],
    fileKeys: [],
    headerKeys: [],
    oauthStatus: "none",
    oauthClientId: null,
    hasSecret: false,
    health: { status: "unknown" },
    enabled: true,
    ...patch,
  } as unknown as McpServer;
}

async function renderList(servers: McpServer[], editServerId?: string) {
  mocks.list.mockReset().mockResolvedValue(servers);
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(overlay(editServerId)));
  await vi.waitFor(() => expect(host.textContent).toContain(servers[0]?.name));
  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((item) => item.textContent === label);
  const status = () =>
    host.querySelector('[data-testid="mcp-status"]')?.getAttribute("data-status");
  return { host, root, button, status };
}

it("labels a public server whose check failed Not working, not Needs sign-in", async () => {
  const view = await renderList([remoteServer({ health: { status: "error" } as never })]);
  try {
    expect(view.status()).toBe("not_working");
    expect(view.host.textContent).not.toContain("Sign in to public");
  } finally {
    await act(async () => view.root.unmount());
  }
});

it("turns an imported server that arrived off on with one button", async () => {
  const off = remoteServer({ enabled: false, hasSecret: true });
  mocks.update.mockReset().mockResolvedValue({ ...off, enabled: true });
  const view = await renderList([off]);
  try {
    expect(view.status()).toBe("off");
    // Signing in is refused while it is off, so only the switch is offered.
    expect(view.button("Connect OAuth")).toBeUndefined();
    await act(async () => view.button("Turn on")?.click());
    expect(mocks.update).toHaveBeenCalledWith({ id: "srv_r", enabled: true });
    await vi.waitFor(() => expect(view.button("Turn off")).toBeDefined());
    expect(view.button("Turn on")).toBeUndefined();
  } finally {
    await act(async () => view.root.unmount());
  }
});

it("offers no edit or switch for a catalog row, and points at Integrations instead", async () => {
  const managed = remoteServer({ managed: true, hasSecret: true, name: "Google Ads" });
  const view = await renderList([managed], managed.id);
  try {
    expect(view.host.textContent).toContain("Managed in Integrations");
    expect(view.button("Edit")).toBeUndefined();
    expect(view.button("Turn off")).toBeUndefined();
    // Opening the dialog for it (Manage in Integrations) does not open a form it cannot save.
    expect(view.button("Save")).toBeUndefined();
  } finally {
    await act(async () => view.root.unmount());
  }
});

it("goes back to the catalog, and removes a server only after the confirmation dialog", async () => {
  mocks.list.mockReset().mockResolvedValue([server("docs")]);
  mocks.remove.mockReset().mockResolvedValue(undefined);
  const onBack = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((item) => item.textContent === label);
  try {
    await act(async () => root.render(overlay(undefined, true, onBack)));
    await vi.waitFor(() => expect(button("Remove")).toBeDefined());

    await act(async () => button("Remove")?.click());
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Delete docs?");
    await act(async () => button("Delete")?.click());
    expect(mocks.remove).toHaveBeenCalledWith({ id: "docs" });
    expect(host.textContent).not.toContain("Delete docs?");

    await act(async () => button("Back")?.click());
    expect(onBack).toHaveBeenCalledTimes(1);

    // Add server opens the form; Cancel closes it again.
    await act(async () => button("Add server")?.click());
    expect(button("Cancel")).toBeDefined();
    await act(async () => button("Cancel")?.click());
    expect(button("Cancel")).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
  }
});

it("opens a row's detail with its tools count, last check and settings", async () => {
  const view = await renderList([
    remoteServer({
      health: { status: "ok", toolCount: 12, checkedAt: new Date().toISOString() } as never,
    }),
  ]);
  try {
    expect(view.host.querySelector('[data-testid="mcp-tools"]')?.textContent).toBe("12");
    const open = view.host.querySelector<HTMLButtonElement>('button[aria-label="Open public"]');
    await act(async () => open?.click());
    expect(view.button("Save")).toBeDefined();
    expect(view.button("Test connection")).toBeDefined();
  } finally {
    await act(async () => view.root.unmount());
  }
});

it("links callback mismatches in MCP settings to the shared recovery guide", async () => {
  mocks.list.mockReset().mockResolvedValue([
    {
      ...server("remote"),
      transport: "streamable_http",
      endpoint: "https://mcp.example.test/mcp",
      hasArgs: false,
      envKeys: [],
      fileKeys: [],
      headerKeys: [],
      oauthClientId: null,
      hasSecret: false,
    } as McpServer,
  ]);
  vi.mocked(connectMcpOauth).mockRejectedValueOnce(
    Object.assign(new Error("Sign-in configuration mismatch"), {
      code: "MCP_OAUTH_REDIRECT_MISMATCH",
    }),
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  const connectButton = () =>
    Array.from(host.querySelectorAll("button")).find((item) => item.textContent === "Sign in");
  try {
    await act(async () => root.render(overlay()));
    await vi.waitFor(() => expect(connectButton()).toBeDefined());
    await act(async () => connectButton()?.click());
    expect(host.querySelector('[role="alert"] a')?.getAttribute("href")).toBe(
      "https://krypton.bot/support",
    );
    expect(connectButton()?.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps Save off while a stored header is renamed without a new value", async () => {
  const server = {
    id: "srv_1",
    slug: "docs",
    name: "docs",
    description: "",
    transport: "streamable_http",
    endpoint: "https://mcp.example.test/mcp",
    command: null,
    hasArgs: false,
    envKeys: [],
    fileKeys: [],
    headerKeys: ["X-Api-Key"],
    oauthStatus: "none",
    oauthClientId: null,
    hasSecret: false,
    health: { status: "unknown" },
    enabled: true,
  } as unknown as McpServer;
  mocks.list.mockReset().mockResolvedValue([server]);
  const host = document.createElement("div");
  const root = createRoot(host);
  const type = (label: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const saveButton = () =>
    Array.from(host.querySelectorAll("button")).find((item) => item.textContent === "Save");
  try {
    await act(async () => root.render(overlay("srv_1")));
    const advanced = await vi.waitFor(() => {
      const button = Array.from(host.querySelectorAll("button")).find(
        (item) => item.textContent === "Advanced",
      );
      expect(button).toBeDefined();
      return button;
    });
    await act(async () => advanced?.click());
    await vi.waitFor(() =>
      expect(host.querySelector('input[aria-label="Header name"]')).not.toBeNull(),
    );
    await act(async () => type("Header name", "X-Key"));
    expect(saveButton()?.disabled).toBe(true);
    await act(async () => type("Header value", "new"));
    expect(saveButton()?.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});

it("opens a directory result for the active bot and saves its space selection atomically", async () => {
  const created = server("catalog");
  mocks.list.mockReset().mockResolvedValue([server("existing")]);
  mocks.createInSpaces.mockReset().mockResolvedValue(created);
  mocks.test.mockReset().mockResolvedValue(created);
  access.bots.mockResolvedValue([{ id: "bot_1", name: "Ada", color: "#F97316" }]);
  api.spaces.list.mockResolvedValue({
    spaces: [
      { id: "space_1", name: "Work" },
      { id: "space_2", name: "Home" },
    ],
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (text: string) =>
    Array.from(host.querySelectorAll("button")).find((item) => item.textContent === text);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <McpServersOverlay
            onClose={() => {}}
            stdioEnabled={false}
            startAdding={{
              botId: "bot_1",
              onBack: () => {},
              catalog: { name: "Tracker", source: "https://tracker.example.test/mcp", auth: null },
            }}
          />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => expect(button("Home")).toBeDefined());
    await act(async () => button("Home")!.click());
    // The sheet's submit comes after the header's button of the same name.
    await act(async () =>
      Array.from(host.querySelectorAll("button"))
        .filter((item) => item.textContent === "Add server")
        .at(-1)!
        .click(),
    );
    expect(mocks.createInSpaces).toHaveBeenCalledWith({
      config: expect.objectContaining({
        name: "Tracker",
        endpoint: "https://tracker.example.test/mcp",
      }),
      access: { allBots: false, botIds: ["bot_1"] },
      spaceIds: ["space_1"],
    });
  } finally {
    await act(async () => root.unmount());
  }
});

it("adds a server for chosen bots in one call that an older API refuses", async () => {
  const created = { ...server("docs"), allBots: false } as McpServer;
  mocks.list.mockReset().mockResolvedValue([]);
  mocks.list.mockResolvedValueOnce([]).mockResolvedValue([created]);
  mocks.create.mockReset();
  mocks.createForBots.mockReset().mockResolvedValue(created);
  mocks.agents.mockReset();
  mocks.test.mockReset().mockResolvedValue(created);
  access.bots.mockResolvedValue([
    { id: "bot_1", name: "Ada", color: "#F97316" },
    { id: "bot_2", name: "Grace", color: "#6366F1" },
  ]);
  access.all.mockResolvedValue([]);
  const host = document.createElement("div");
  const root = createRoot(host);
  const type = (selector: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  // Krypton fork: the agents picker is mocked as one plain button per bot.
  const option = (name: string) =>
    Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (item) => item.textContent === name,
    );
  try {
    await act(async () => root.render(overlay()));
    // Krypton fork: the list leads, and Add server opens the form in a side sheet.
    const openForm = await vi.waitFor(() => {
      const button = Array.from(host.querySelectorAll("button")).find(
        (item) => item.textContent === "Add server",
      );
      expect(button).toBeDefined();
      return button;
    });
    await act(async () => openForm?.click());
    await vi.waitFor(() => expect(host.querySelector("#mcp-name")).not.toBeNull());
    await vi.waitFor(() => expect(option("Ada")?.disabled).toBe(false));
    await act(async () => {
      type("#mcp-name", "docs");
      type("#mcp-endpoint", "https://mcp.example.test/mcp");
    });
    await act(async () => option("Ada")!.click());
    // The form's submit follows the list header's button of the same name.
    const addServer = Array.from(host.querySelectorAll("button"))
      .filter((item) => item.textContent === "Add server")
      .at(-1);
    await act(async () => addServer?.click());
    await vi.waitFor(() =>
      expect(mocks.createForBots).toHaveBeenCalledWith(
        expect.objectContaining({ botIds: ["bot_2"] }),
      ),
    );
    // The form closes once the save has finished, with no error.
    await vi.waitFor(() => expect(host.querySelector("#mcp-name")).toBeNull());
    expect(host.textContent).not.toContain("Could not add MCP server");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.agents).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});

it("shows an organization server the member cannot manage without its actions", async () => {
  mocks.list
    .mockReset()
    .mockResolvedValue([
      { ...oauthServer("Shared"), organization: true, manageable: false, oauthStatus: "reconnect" },
    ]);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay("Shared")));
    await vi.waitFor(() => expect(host.textContent).toContain("Organization"));
    expect(host.textContent).toContain("https://provider.example.com/mcp");
    expect(host.querySelector("#mcp-name")).toBeNull();
    expect(host.querySelector('button[aria-label="Actions for Shared"]')).toBeNull();
    expect(host.textContent).not.toContain("Reconnect OAuth");
  } finally {
    await act(async () => root.unmount());
  }
});

it("offers an organization admin only the organization's Spaces for its server", async () => {
  api.me.mockReset().mockResolvedValue({ spaceId: "space_1" });
  organizations.current = {
    organizations: [
      {
        id: "org_1",
        name: "Acme",
        role: "admin",
        memberCount: 3,
        spaceIds: ["space_1"],
      },
      { id: "org_2", name: "Globex", role: "admin", memberCount: 3, spaceIds: ["space_2"] },
    ],
    activeOrganizationId: "org_1",
  };
  const shared = { ...oauthServer("Shared"), organization: true, manageable: true };
  mocks.list.mockReset().mockResolvedValue([shared, oauthServer("Mine")]);
  const spaces = [
    { id: "space_1", name: "Team" },
    { id: "space_3", name: "Support" },
  ];
  mocks.spaceAccess.mockResolvedValueOnce({
    spaces,
    servers: [
      { ...shared, availability: { allSpaces: true, spaceIds: [] } },
      { id: "hidden", name: "Orders", availability: { allSpaces: false, spaceIds: ["space_3"] } },
    ],
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(<SpaceRpcProvider spaceId="space_1">{overlay()}</SpaceRpcProvider>),
    );
    await vi.waitFor(() => expect(host.textContent).toContain("Orders"));
    expect(host.textContent).toContain("Support");
    expect(host.textContent).toContain("Team");
    expect(host.textContent).toContain("All spaces");
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([
  ["its shell's Space", "space_1"],
  ["the Space a shell without a saved one acts in", null],
])("lets an organization admin add a server for the organization of %s", async (_, bound) => {
  // Another tab selected a Space in Globex; this overlay saves to space_1, in Acme.
  api.me.mockReset().mockResolvedValue({ spaceId: "space_1" });
  organizations.current = {
    organizations: [
      { id: "org_1", name: "Acme", role: "admin", memberCount: 3, spaceIds: ["space_1"] },
      { id: "org_2", name: "Globex", role: "admin", memberCount: 3, spaceIds: ["space_2"] },
    ],
    activeOrganizationId: "org_2",
  };
  const created = { ...server("docs"), organization: true } as McpServer;
  mocks.list.mockReset().mockResolvedValueOnce([]).mockResolvedValue([created]);
  mocks.create.mockReset();
  mocks.createForOrganization.mockReset().mockResolvedValue(created);
  mocks.test.mockReset().mockResolvedValue(created);
  access.bots.mockResolvedValue([
    { id: "bot_1", name: "Ada", color: "#F97316" },
    { id: "bot_2", name: "Grace", color: "#6366F1" },
  ]);
  const host = document.createElement("div");
  const root = createRoot(host);
  const type = (selector: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((item) => item.textContent === label);
  try {
    await act(async () =>
      root.render(<SpaceRpcProvider spaceId={bound}>{overlay()}</SpaceRpcProvider>),
    );
    // Krypton fork: the form opens in the side sheet from Add server.
    await vi.waitFor(() => expect(button("Add server")).toBeDefined());
    await act(async () => button("Add server")?.click());
    await vi.waitFor(() => expect(button("Ada")).toBeDefined());
    await vi.waitFor(() => expect(button("Acme")).toBeDefined());
    expect(button("Globex")).toBeUndefined();
    await act(async () => {
      type("#mcp-name", "docs");
      type("#mcp-endpoint", "https://mcp.example.test/mcp");
    });
    await act(async () => button("Acme")?.click());
    // Every agent can use an organization server, so there is no agent choice.
    expect(button("Ada")).toBeUndefined();
    // The sheet's submit button comes after the header's.
    await act(async () =>
      Array.from(host.querySelectorAll("button"))
        .filter((item) => item.textContent === "Add server")
        .at(-1)
        ?.click(),
    );
    await vi.waitFor(() =>
      expect(mocks.createForOrganization).toHaveBeenCalledWith(
        expect.objectContaining({ name: "docs", endpoint: "https://mcp.example.test/mcp" }),
      ),
    );
    expect(mocks.create).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});

it("shows the Redirect URI inside Advanced before a client ID is typed and links known issuers", async () => {
  const srv = {
    ...server("gmail"),
    envKeys: [],
    fileKeys: [],
    headerKeys: [],
    oauthClientId: null,
    oauthAuthorizationServer: "https://accounts.google.com",
    oauthRedirectUri: "https://deploy.example.test/mcp/oauth/callback",
  } as McpServer;
  mocks.list.mockReset().mockResolvedValue([srv]);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(overlay(srv.id)));
    const advanced = await vi.waitFor(() => {
      const button = Array.from(host.querySelectorAll("button")).find(
        (item) => item.textContent === "Advanced",
      );
      expect(button).toBeDefined();
      return button;
    });
    await act(async () => advanced?.click());
    expect(host.querySelector<HTMLInputElement>("#mcp-oauth-client-id")?.value).toBe("");
    expect(host.querySelector<HTMLInputElement>("#mcp-oauth-redirect-uri")?.value).toBe(
      "https://deploy.example.test/mcp/oauth/callback",
    );
    const link = host.querySelector("a");
    expect(link?.textContent).toContain("Create Google OAuth client");
  } finally {
    await act(async () => root.unmount());
  }
});

it("lists a server's accounts under it and adds one with its own header and OAuth client", async () => {
  const personal = { ...oauthServer("gmail"), name: "Gmail", headerKeys: ["X-Api-Key"] };
  const home = { ...oauthServer("gmail-home"), name: "Gmail (Home)", accountOfId: "gmail" };
  mocks.list
    .mockReset()
    .mockResolvedValue([home, personal, { ...oauthServer("docs"), name: "Docs" }]);
  mocks.addAccount.mockReset().mockResolvedValue({ ...home, id: "gmail-work" });
  const host = document.createElement("div");
  const root = createRoot(host);
  const buttons = (label: string) =>
    Array.from(host.querySelectorAll("button")).filter((item) => item.textContent === label);
  const button = (label: string) => buttons(label)[0];
  try {
    await act(async () => root.render(overlay()));
    await vi.waitFor(() => expect(host.textContent).toContain("Gmail (Home)"));
    const names = Array.from(host.querySelectorAll('[data-testid^="mcp-server-"]')).map(
      (row) => row.querySelector("button .truncate")?.textContent,
    );
    expect(names).toEqual(["Gmail", "Gmail (Home)", "Docs"]);

    await act(async () => button("Add account")?.click());
    const type = async (input: HTMLInputElement, value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await type(host.querySelector<HTMLInputElement>("#mcp-account-name")!, "Work");
    // The header name follows the server's; the value is the account's own.
    await type(host.querySelector<HTMLInputElement>('[aria-label="Header value"]')!, "work-key");
    await type(host.querySelector<HTMLInputElement>("#mcp-oauth-client-id")!, "cid-work");
    // The sheet's submit comes after the row menu's item of the same name.
    await act(async () => buttons("Add account").at(-1)?.click());
    await vi.waitFor(() =>
      expect(mocks.addAccount).toHaveBeenCalledWith({
        id: "gmail",
        name: "Work",
        headers: { "X-Api-Key": "work-key" },
        oauthClient: {
          clientId: "cid-work",
          clientSecret: undefined,
          scope: undefined,
          authorizationParams: undefined,
        },
        expectedEndpoint: "https://provider.example.com/mcp",
        expectedTransport: "streamable_http",
      }),
    );
  } finally {
    await act(async () => root.unmount());
  }
});

it("adds an account to a remote server with a remote form after editing a stdio server", async () => {
  const local = {
    id: "local",
    slug: "local",
    name: "Local",
    transport: "stdio",
    endpoint: null,
    command: "npx",
    hasArgs: false,
    envKeys: [],
    fileKeys: [],
    headerKeys: [],
    oauthStatus: "none",
    oauthClientId: null,
    health: { status: "ok" },
    enabled: true,
  } as unknown as McpServer;
  mocks.list.mockReset().mockResolvedValue([local, { ...oauthServer("gmail"), name: "Gmail" }]);
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find(
      (item) => item.textContent === label || item.getAttribute("aria-label") === label,
    );
  try {
    await act(async () => root.render(overlay("local")));
    // Krypton: the list stays behind the side sheet, so its Add account action is already there.
    await vi.waitFor(() => expect(button("Add account")).toBeDefined());
    await act(async () => button("Add account")?.click());
    await act(async () => {
      const input = host.querySelector<HTMLInputElement>("#mcp-oauth-client-id")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "work-client",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector("#mcp-oauth-client-id")).not.toBeNull();
    // The authorization server is asked for a stdio client only; a remote one discovers it.
    expect(host.querySelector("#mcp-oauth-authorization-server")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});
