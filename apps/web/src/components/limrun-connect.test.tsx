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

vi.mock("../lib/query/rpc", () => ({
  rpc: { mcp: { limrun: { connect }, servers: { remove } } },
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

import { LimrunForm, LimrunSection, limrunListed } from "./limrun-connect";

const KEY = "lim_testkeyabcdefghijklmnopqrstuvwxyz0123";
const row = (over: Record<string, unknown> = {}) => ({
  id: "row-1",
  endpoint: "https://mcp.limrun.com/mcp",
  enabled: true,
  health: { status: "ok", toolCount: 15 },
  ...over,
});
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  list.mockResolvedValue([]);
  connect.mockReset();
  remove.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const provide = (children: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

async function renderForm() {
  await act(async () => {
    root.render(provide(<LimrunForm onDone={() => undefined} onCancel={() => undefined} />));
  });
}

function key(value: string) {
  const input = container.querySelector<HTMLInputElement>('input[name="limrun-api-key"]')!;
  input.value = value;
  return input;
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

async function submit() {
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

it("links to the Limrun console as a vendor link, says who pays, and keeps the key masked", async () => {
  await renderForm();
  expect(container.querySelector<HTMLInputElement>('input[name="limrun-api-key"]')?.type).toBe(
    "password",
  );
  const consoleLink = [...container.querySelectorAll("a")].find(
    (link) => link.getAttribute("href") === "https://console.limrun.com",
  );
  expect(consoleLink?.getAttribute("rel")).toBe("nofollow noopener noreferrer");
  expect(consoleLink?.getAttribute("target")).toBe("_blank");
  expect(container.textContent).toContain("API Keys");
  expect(container.textContent).toContain("Limrun credits");
});

it("sends the trimmed key, then clears it", async () => {
  connect.mockResolvedValue({ id: "row-1" });
  await renderForm();
  const field = key(` ${KEY} `);
  await submit();
  expect(connect).toHaveBeenCalledWith({ apiKey: KEY });
  expect(field.value).toBe("");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("does not send something that is not a key", async () => {
  await renderForm();
  key("hello");
  await submit();
  expect(connect).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toMatch(
    /doesn't look like a Limrun API key/,
  );
});

it.each([
  ["auth", /did not accept this API key/],
  ["unreachable", /did not answer/],
  ["rate_limited", /Too many tries/],
  ["plan", /isn't available on this account/],
  ["key", /doesn't look like a Limrun API key/],
])(
  "explains the %s reason from the server, never its raw text, and clears the key",
  async (reason, message) => {
    await renderForm();
    const field = key(KEY);
    connect.mockRejectedValueOnce({ data: { reason }, message: "raw server text" });
    await submit();
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(message);
    expect(container.textContent).not.toContain("raw server text");
    expect(field.value).toBe("");
    expect(field.disabled).toBe(false);
    expect(document.activeElement).toBe(field);
  },
);

it("shows the connection with its tool count, Replace key and Disconnect once connected", async () => {
  list.mockResolvedValue([row()]);
  await renderForm();
  await settle();
  expect(container.querySelector('[data-testid="limrun-status"]')?.textContent).toContain(
    "Connected, 15 tools",
  );
  expect(container.textContent).toContain("Replace key");
  await act(async () => {
    container.querySelector<HTMLButtonElement>('button[aria-label="Disconnect Limrun"]')!.click();
  });
  expect(remove).toHaveBeenCalledWith({ id: "row-1" });
});

it("says when the saved connection stopped working", async () => {
  list.mockResolvedValue([row({ health: { status: "error", toolCount: null } })]);
  await renderForm();
  await settle();
  expect(container.querySelector('[data-testid="limrun-status"]')?.textContent).toMatch(
    /Not working/,
  );
});

it("the row reads Connect, then Connected with Manage, and Manage opens the form", async () => {
  await act(async () => {
    root.render(provide(<LimrunSection query="" category={null} />));
  });
  await settle();
  expect(container.querySelector('button[aria-label="Connect Limrun"]')).not.toBeNull();

  act(() => root.unmount());
  root = createRoot(container);
  list.mockResolvedValue([row()]);
  await act(async () => {
    root.render(provide(<LimrunSection query="" category={null} />));
  });
  await settle();
  expect(container.textContent).toContain("Connected");
  expect(container.querySelector('[data-testid="limrun-form"]')).toBeNull();
  await act(async () => {
    container.querySelector<HTMLButtonElement>('button[aria-label="Manage Limrun"]')!.click();
  });
  expect(container.querySelector('[data-testid="limrun-form"]')).not.toBeNull();
});

it("lists only for a matching search or the Code category", () => {
  expect(limrunListed("", null)).toBe(true);
  expect(limrunListed("emul", null)).toBe(true);
  expect(limrunListed("android", null)).toBe(true);
  expect(limrunListed("", "code")).toBe(true);
  expect(limrunListed("shop", null)).toBe(false);
  expect(limrunListed("", "sales")).toBe(false);
});
