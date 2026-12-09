// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const connect = vi.hoisted(() => vi.fn());
const list = vi.hoisted(() => vi.fn());
const remove = vi.hoisted(() => vi.fn());
const oauthStart = vi.hoisted(() => vi.fn());
const oauthComplete = vi.hoisted(() => vi.fn());
const clientConfig = vi.hoisted(() => ({
  githubSignIn: false,
  cloudUrl: "https://krypton.bot",
  cloud: false,
}));

vi.mock("../lib/query/rpc", () => ({
  rpc: { mcp: { github: { connect, oauthStart, oauthComplete }, servers: { remove } } },
  selectedSpaceId: () => "space-1",
}));
vi.mock("../lib/query/query", () => ({
  useSpaceQueries: () => ({
    mcp: { servers: { list: { queryOptions: () => ({ queryKey: ["servers"], queryFn: list }) } } },
  }),
}));
vi.mock("@lingui/core/macro", () => ({
  msg: (parts: TemplateStringsArray) => ({ message: parts.join("") }),
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce((text, part, index) => `${text}${part}${values[index] ?? ""}`, ""),
    i18n: { _: (descriptor: { message: string }) => descriptor.message },
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@krypton/ui-web", () => ({
  Button: ({
    variant: _v,
    size: _s,
    ...props
  }: ComponentProps<"button"> & Record<string, unknown>) => <button {...props} />,
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("./integrations/plugin-marketplace", () => ({ PluginLogo: () => null, ROW_HOVER: "" }));
vi.mock("../lib/krypton-features", () => ({
  useKryptonClientConfig: () => ({ ...clientConfig, loaded: true }),
  useIsKryptonCloud: () => clientConfig.cloud,
}));

import { MemoryRouter, useLocation } from "react-router-dom";
import { GitHubForm, GitHubSection, readGitHubOAuthReturn } from "./github-connect";

const TOKEN = "github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz0123456789";
const row = (over: Record<string, unknown> = {}) => ({
  id: "row-1",
  endpoint: "https://api.githubcopilot.com/mcp/x/all",
  enabled: true,
  health: { status: "ok", toolCount: 41 },
  ...over,
});
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  list.mockResolvedValue([]);
  connect.mockReset();
  remove.mockReset();
  oauthStart.mockReset();
  oauthComplete.mockReset();
  Object.assign(clientConfig, { githubSignIn: false, cloud: false });
  sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

let seenSearch = "";
function SeeSearch() {
  seenSearch = useLocation().search;
  return null;
}
const provide = (children: ReactNode, entry = "/app?integrations") => (
  <MemoryRouter initialEntries={[entry]}>
    <SeeSearch />
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  </MemoryRouter>
);

async function renderForm(props: Partial<ComponentProps<typeof GitHubForm>> = {}) {
  await act(async () => {
    root.render(
      provide(<GitHubForm onDone={() => undefined} onCancel={() => undefined} {...props} />),
    );
  });
}

function token(value: string) {
  const input = container.querySelector<HTMLInputElement>('input[name="github-token"]')!;
  input.value = value;
  return input;
}

/** Lets the servers query answer and the component render its rows. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

const button = (text: string) =>
  [...container.querySelectorAll("button")].find((entry) => entry.textContent === text);

async function submit() {
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

it("links to token creation, lists the permissions, and keeps the token masked", async () => {
  await renderForm();
  expect(container.querySelector<HTMLInputElement>('input[name="github-token"]')?.type).toBe(
    "password",
  );
  const hrefs = [...container.querySelectorAll("a")].map((link) => link.getAttribute("href"));
  expect(hrefs).toContain("https://github.com/settings/personal-access-tokens/new");
  expect(
    hrefs.some((href) => href?.startsWith("https://github.com/settings/tokens/new?scopes=repo")),
  ).toBe(true);
  expect(container.textContent).toContain("Pull requests");
  expect(container.textContent).toContain("Read-only");
});

it("sends the token and the read-only choice, then clears the token", async () => {
  connect.mockResolvedValue({ id: "row-1" });
  await renderForm();
  const field = token(` ${TOKEN} `);
  container.querySelector<HTMLInputElement>('input[name="github-read-only"]')!.checked = true;
  await submit();
  expect(connect).toHaveBeenCalledWith({ token: TOKEN, readOnly: true });
  expect(field.value).toBe("");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("sends read-only false by default", async () => {
  connect.mockResolvedValue({ id: "row-1" });
  await renderForm();
  token(TOKEN);
  await submit();
  expect(connect).toHaveBeenCalledWith({ token: TOKEN, readOnly: false });
});

it("does not send something that is not a token", async () => {
  await renderForm();
  token("hello");
  await submit();
  expect(connect).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toMatch(
    /doesn't look like a GitHub personal access token/,
  );
});

it.each([
  ["auth", /did not accept this token/],
  ["forbidden", /refused this token.*organisation/],
  ["unreachable", /did not answer/],
  ["rate_limited", /Too many tries/],
  ["plan", /isn't available on this account/],
  ["token", /doesn't look like a GitHub personal access token/],
])(
  "explains the %s reason from the server, never its raw text, and clears the token",
  async (reason, message) => {
    await renderForm();
    const field = token(TOKEN);
    connect.mockRejectedValueOnce({ data: { reason }, message: "raw server text" });
    await submit();
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(message);
    expect(container.textContent).not.toContain("raw server text");
    expect(field.value).toBe("");
    expect(field.disabled).toBe(false);
    expect(document.activeElement).toBe(field);
  },
);

it("shows the connection with its tool count, Replace token and Disconnect once connected", async () => {
  list.mockResolvedValue([row()]);
  await renderForm();
  await settle();
  expect(container.querySelector('[data-testid="github-form"]')).toBeNull();
  expect(container.querySelector('[data-testid="github-status"]')?.textContent).toContain(
    "Connected, 41 tools",
  );
  // Connected before the account was kept: a quiet fallback, never a broken name.
  expect(container.querySelector('[data-testid="github-login"]')?.textContent).toBe(
    "GitHub account",
  );
  expect(container.textContent).toContain("Replace token");
  const disconnect = () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Disconnect GitHub account"]')!;
  await act(async () => disconnect().click());
  // Asks first; Keep leaves it.
  expect(remove).not.toHaveBeenCalled();
  await act(async () => button("Keep")!.click());
  expect(container.querySelector('[data-testid="github-confirm-disconnect"]')).toBeNull();
  await act(async () => disconnect().click());
  await act(async () => {
    container
      .querySelector<HTMLButtonElement>('button[aria-label="Yes, disconnect GitHub account"]')!
      .click();
  });
  expect(remove).toHaveBeenCalledWith({ id: "row-1" });
});

const signedIn = (over: Record<string, unknown> = {}) =>
  row({ description: "Account: @octo-cat (sign-in)", ...over });

it("shows where GitHub is signed in: login, avatar, access, tools and where to manage it", async () => {
  list.mockResolvedValue([
    signedIn(),
    row({
      id: "row-2",
      description: "Account: @octo-work (token)",
      endpoint: "https://api.githubcopilot.com/mcp/x/all/readonly",
      health: { status: "ok", toolCount: 20 },
    }),
  ]);
  await renderForm({ signIn: true });
  await settle();
  const accounts = [...container.querySelectorAll('[data-testid="github-account"]')];
  expect(accounts).toHaveLength(2);
  const [first, second] = accounts as [Element, Element];
  expect(first.querySelector('[data-testid="github-login"]')?.textContent).toBe("@octo-cat");
  expect(first.querySelector("img")?.getAttribute("src")).toBe(
    "https://github.com/octo-cat.png?size=80",
  );
  expect(first.querySelector('[data-testid="github-access"]')?.textContent).toBe("Full access");
  expect(first.textContent).toContain("Connected, 41 tools");
  expect(first.textContent).toContain("Signed in with GitHub");
  expect(first.querySelector('[data-testid="github-manage-access"]')?.getAttribute("href")).toBe(
    "https://github.com/settings/applications",
  );
  expect(second.querySelector('[data-testid="github-access"]')?.textContent).toBe("Read-only");
  expect(second.textContent).toContain("Personal access token");
  expect(second.querySelector('[data-testid="github-manage-access"]')?.getAttribute("href")).toBe(
    "https://github.com/settings/tokens",
  );
  // The sign-in uses the browser's GitHub session: say how to add a different one.
  expect(container.textContent).toContain("sign out of GitHub in this browser first");
  expect(button("Add another account")).toBeDefined();
});

it("closes the form into the connected account after a token connect, saying so once", async () => {
  const saved = signedIn({ description: "Account: @octo-cat (token)" });
  connect.mockResolvedValue(saved);
  await renderForm();
  await settle();
  list.mockResolvedValue([saved]);
  token(TOKEN);
  await submit();
  await settle();
  expect(container.querySelector('[data-testid="github-form"]')).toBeNull();
  expect(container.querySelector('[data-testid="github-connected"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="github-success"]')?.textContent).toBe(
    "Connected as @octo-cat.",
  );
  expect(document.activeElement?.textContent).toBe("Done");
  // Opening the form again clears the notice.
  await act(async () => button("Add another account")!.click());
  expect(container.querySelector('[data-testid="github-success"]')).toBeNull();
});

it("replaces a token account with a new token even where Sign in with GitHub is offered", async () => {
  list.mockResolvedValue([
    signedIn(),
    row({ id: "row-2", description: "Account: @octo-work (token)" }),
  ]);
  connect.mockResolvedValue(row({ id: "row-3", description: "Account: @octo-work (token)" }));
  await renderForm({ signIn: true });
  await settle();
  const replace = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Replace token for @octo-work"]',
  );
  expect(replace).not.toBeNull();
  expect(container.querySelector('button[aria-label="Sign in again as @octo-cat"]')).not.toBeNull();
  await act(async () => replace!.click());
  expect(container.textContent).toContain("Replace token for @octo-work");
  token(TOKEN);
  await submit();
  expect(connect).toHaveBeenCalledWith({ token: TOKEN, readOnly: false, replaceId: "row-2" });
  expect(oauthStart).not.toHaveBeenCalled();
});

it("adds another account without replacing the first, and Cancel goes back", async () => {
  list.mockResolvedValue([signedIn()]);
  connect.mockResolvedValue(row({ id: "row-2", description: "Account: @octo-work (token)" }));
  await renderForm();
  await settle();
  await act(async () => button("Add another account")!.click());
  expect(container.textContent).toContain("Add another GitHub account");
  await act(async () => button("Cancel")!.click());
  expect(container.querySelector('[data-testid="github-connected"]')).not.toBeNull();
  await act(async () => button("Add another account")!.click());
  token(TOKEN);
  await submit();
  expect(connect).toHaveBeenCalledWith({ token: TOKEN, readOnly: false });
});

it("replaces the chosen account's token", async () => {
  list.mockResolvedValue([signedIn()]);
  connect.mockResolvedValue(signedIn());
  await renderForm();
  await settle();
  await act(async () => {
    container
      .querySelector<HTMLButtonElement>('button[aria-label="Replace token for @octo-cat"]')!
      .click();
  });
  expect(container.textContent).toContain("Replace token for @octo-cat");
  token(TOKEN);
  container.querySelector<HTMLInputElement>('input[name="github-read-only"]')!.checked = true;
  await submit();
  expect(connect).toHaveBeenCalledWith({ token: TOKEN, readOnly: true, replaceId: "row-1" });
});

it("signs in again for the chosen account across GitHub's page", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  oauthStart.mockResolvedValue({ url: "https://github.com/login/oauth/authorize?state=s" });
  list.mockResolvedValue([signedIn()]);
  await renderForm({ signIn: true });
  await settle();
  await act(async () => {
    container
      .querySelector<HTMLButtonElement>('button[aria-label="Sign in again as @octo-cat"]')!
      .click();
  });
  await submit();
  expect(assign).toHaveBeenCalled();
  expect(sessionStorage.getItem("krypton.github.replace")).toBe("row-1");

  act(() => root.unmount());
  root = createRoot(container);
  oauthComplete.mockResolvedValue(signedIn());
  await renderForm({ signIn: true, oauthReturn: { code: "c", state: "state-again" } });
  await settle();
  expect(oauthComplete).toHaveBeenCalledWith({
    code: "c",
    state: "state-again",
    replaceId: "row-1",
  });
  expect(sessionStorage.getItem("krypton.github.replace")).toBeNull();
  expect(container.querySelector('[data-testid="github-success"]')?.textContent).toBe(
    "Connected as @octo-cat.",
  );
});

it("says when the saved connection stopped working", async () => {
  list.mockResolvedValue([row({ health: { status: "error", toolCount: null } })]);
  await renderForm();
  await settle();
  expect(container.querySelector('[data-testid="github-status"]')?.textContent).toMatch(
    /Not working/,
  );
});

it("the row reads Connect, then Connected with Manage, and opens the form", async () => {
  await act(async () => {
    root.render(provide(<GitHubSection query="" category={null} />));
  });
  await settle();
  expect(container.textContent).not.toContain("Connected");
  expect(container.querySelector('button[aria-label="Connect GitHub"]')).not.toBeNull();

  act(() => root.unmount());
  root = createRoot(container);
  list.mockResolvedValue([row()]);
  await act(async () => {
    root.render(provide(<GitHubSection query="" category={null} />));
  });
  await settle();
  expect(container.textContent).toContain("Connected");
  expect(container.querySelector('[data-testid="github-card-account"]')).toBeNull();
  expect(container.querySelector('[data-testid="github-form"]')).toBeNull();
  await act(async () => {
    container.querySelector<HTMLButtonElement>('button[aria-label="Manage GitHub"]')!.click();
  });
  // Connected: Manage opens the accounts it signed in as, not the empty form.
  expect(container.querySelector('[data-testid="github-connected"]')).not.toBeNull();

  // With the account kept, the card says which one (and how many more).
  act(() => root.unmount());
  root = createRoot(container);
  list.mockResolvedValue([signedIn(), row({ id: "row-2" })]);
  await act(async () => {
    root.render(provide(<GitHubSection query="" category={null} />));
  });
  await settle();
  expect(container.querySelector('[data-testid="github-card-account"]')?.textContent).toBe(
    "@octo-cat +1",
  );
});

it("lists only for a matching search or the Code category", async () => {
  for (const [query, category, shown] of [
    ["", null, true],
    ["git", null, true],
    ["", "code", true],
    ["shop", null, false],
    ["", "sales", false],
  ] as const) {
    await act(async () => {
      root.render(provide(<GitHubSection query={query} category={category} />));
    });
    expect(container.querySelector('[data-testid="github-section"]') !== null).toBe(shown);
  }
});

it("offers Sign in with GitHub first when the server can, with the token as the fallback", async () => {
  await renderForm({ signIn: true });
  expect(button("Sign in with GitHub")?.getAttribute("type")).toBe("submit");
  expect(container.querySelector('input[name="github-token"]')).toBeNull();
  expect(container.querySelector('[data-testid="github-cloud-upsell"]')).toBeNull();
  await act(async () => button("Use a token instead")!.click());
  expect(container.querySelector('input[name="github-token"]')).not.toBeNull();
  expect(button("Sign in with GitHub instead")).toBeDefined();
});

it("switches to Sign in with GitHub when client-config answers after the form opened", async () => {
  await renderForm({ signIn: false });
  expect(container.querySelector('input[name="github-token"]')).not.toBeNull();
  await renderForm({ signIn: true });
  expect(button("Sign in with GitHub")).toBeDefined();
  expect(container.querySelector('input[name="github-token"]')).toBeNull();
});

it("starts the sign-in with the read-only choice and hands the page to GitHub", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  oauthStart.mockResolvedValue({ url: "https://github.com/login/oauth/authorize?state=s" });
  await renderForm({ signIn: true });
  container.querySelector<HTMLInputElement>('input[name="github-read-only"]')!.checked = true;
  await submit();
  expect(oauthStart).toHaveBeenCalledWith({ readOnly: true });
  expect(assign).toHaveBeenCalledWith("https://github.com/login/oauth/authorize?state=s");
  expect(connect).not.toHaveBeenCalled();
});

it("explains a refused sign-in start and lets the user try again", async () => {
  oauthStart.mockRejectedValueOnce({ data: { reason: "unavailable" }, message: "raw" });
  await renderForm({ signIn: true });
  await submit();
  expect(container.querySelector('[role="alert"]')?.textContent).toMatch(
    /isn't set up on this server/,
  );
  expect(button("Sign in with GitHub")?.disabled).toBe(false);
});

it("shows the Krypton Cloud note only without the sign-in and off the cloud", async () => {
  await renderForm({ signIn: false, upsellUrl: "https://krypton.bot" });
  const note = container.querySelector('[data-testid="github-cloud-upsell"] a');
  expect(note?.textContent).toBe("Get one-click sign-in with Krypton Cloud");
  expect(note?.getAttribute("href")).toBe("https://krypton.bot");
  expect(container.querySelector('input[name="github-token"]')).not.toBeNull();
  expect(button("Use a token instead")).toBeUndefined();

  act(() => root.unmount());
  root = createRoot(container);
  await renderForm({ signIn: false, upsellUrl: null });
  expect(container.querySelector('[data-testid="github-cloud-upsell"]')).toBeNull();
  act(() => root.unmount());
  root = createRoot(container);
  await renderForm({ signIn: true, upsellUrl: "https://krypton.bot" });
  expect(container.querySelector('[data-testid="github-cloud-upsell"]')).toBeNull();
});

it("finishes a returned sign-in once and says GitHub is connected", async () => {
  oauthComplete.mockResolvedValue({ id: "row-1" });
  const back = { code: "abc", state: "state-once" };
  await renderForm({ signIn: true, oauthReturn: back });
  await settle();
  expect(oauthComplete).toHaveBeenCalledTimes(1);
  expect(oauthComplete).toHaveBeenCalledWith(back);
  expect(container.querySelector('[data-testid="github-success"]')?.textContent).toBe(
    "GitHub connected.",
  );
  act(() => root.unmount());
  root = createRoot(container);
  await renderForm({ signIn: true, oauthReturn: back });
  await settle();
  expect(oauthComplete).toHaveBeenCalledTimes(1);
});

it.each([
  ["expired", /expired or was started by another account or workspace/],
  ["oauth", /did not finish the sign-in/],
  ["forbidden", /refused this token/],
])("explains a returned sign-in refused for %s", async (reason, message) => {
  oauthComplete.mockRejectedValueOnce({ data: { reason }, message: "raw server text" });
  await renderForm({ signIn: true, oauthReturn: { code: "c", state: `state-${reason}` } });
  await settle();
  expect(container.querySelector('[role="alert"]')?.textContent).toMatch(message);
  expect(container.textContent).not.toContain("raw server text");
  expect(container.querySelector('[data-testid="github-success"]')).toBeNull();
});

it("says a cancelled sign-in was cancelled, without calling the server", async () => {
  await renderForm({ signIn: true, oauthReturn: { error: "cancelled" } });
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "The GitHub sign-in was cancelled.",
  );
  expect(oauthComplete).not.toHaveBeenCalled();
});

it("reads the sign-in result from the address bar", () => {
  expect(
    readGitHubOAuthReturn(new URLSearchParams("integrations&github_code=a&github_state=s")),
  ).toEqual({ code: "a", state: "s" });
  expect(readGitHubOAuthReturn(new URLSearchParams("github_error=cancelled"))).toEqual({
    error: "cancelled",
  });
  expect(readGitHubOAuthReturn(new URLSearchParams("github_code=a"))).toBeNull();
  expect(readGitHubOAuthReturn(new URLSearchParams("integrations"))).toBeNull();
});

it("the section opens on a returned sign-in, finishes it, and clears the code from the address", async () => {
  clientConfig.githubSignIn = true;
  oauthComplete.mockResolvedValue({ id: "row-1" });
  await act(async () => {
    root.render(
      provide(
        <GitHubSection query="" category={null} />,
        "/app?integrations&github_code=code1&github_state=state-section",
      ),
    );
  });
  await settle();
  expect(container.querySelector('[data-testid="github-form"]')).not.toBeNull();
  expect(oauthComplete).toHaveBeenCalledWith({ code: "code1", state: "state-section" });
  expect(seenSearch).not.toContain("github_");
  expect(seenSearch).toContain("integrations");
});

it("the section shows the Krypton Cloud note on a self-host without its own OAuth App only", async () => {
  await act(async () => {
    root.render(provide(<GitHubSection query="" category={null} />));
  });
  await settle();
  await act(async () => button("Connect")!.click());
  expect(
    container.querySelector('[data-testid="github-cloud-upsell"] a')?.getAttribute("href"),
  ).toBe("https://krypton.bot");
  act(() => root.unmount());
  root = createRoot(container);
  clientConfig.githubSignIn = true;
  await act(async () => {
    root.render(provide(<GitHubSection query="" category={null} />));
  });
  await settle();
  await act(async () => button("Connect")!.click());
  expect(container.querySelector('[data-testid="github-cloud-upsell"]')).toBeNull();
  expect(button("Sign in with GitHub")).toBeDefined();
});
