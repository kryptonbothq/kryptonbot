// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelCredential } from "../../lib/models/model-auth";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
    i18n: { locale: "en" },
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@lingui/core/macro", () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
}));
const reorder = vi.hoisted(() => vi.fn());
const setEnabled = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
vi.mock("../../lib/query/space-rpc", () => {
  const client = {
    models: { reorder, setEnabled, subscriptionUsage: vi.fn() },
  };
  return { useSpaceRpc: () => client, useBoundSpaceId: () => null };
});

import { spaceQueries } from "../../lib/query/query";
import {
  isPrimaryConnection,
  makePrimaryOrder,
  moveConnection,
  ProvidersSection,
} from "./providers-section";

const connection = (id: string, provider = "anthropic"): ModelCredential => ({
  id,
  provider,
  label: id,
  hasKey: true,
  isDefault: false,
  authKind: "api_key",
});

describe("connection order helpers", () => {
  const list = [
    connection("openai", "openai"),
    connection("work"),
    connection("work2"),
    connection("work3"),
  ];

  it("moves one connection and leaves an out-of-range move alone", () => {
    expect(moveConnection(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveConnection(["a", "b", "c"], 0, 5)).toEqual(["a", "b", "c"]);
  });

  it("makes a connection its provider's primary without passing another provider", () => {
    expect(makePrimaryOrder(list, 3)).toEqual(["openai", "work3", "work", "work2"]);
    expect(isPrimaryConnection(list, 1)).toBe(true);
    expect(isPrimaryConnection(list, 2)).toBe(false);
    expect(isPrimaryConnection(list, 0)).toBe(true);
  });

  it("gives a provider one primary across its sign-ins and API keys, the one runs start on", () => {
    const mixed = [
      { ...connection("sub1"), authKind: "oauth" as const },
      connection("key1"),
      connection("key2"),
      { ...connection("sub2"), authKind: "oauth" as const },
    ];
    expect(mixed.map((_, index) => isPrimaryConnection(mixed, index))).toEqual([
      true,
      false,
      false,
      false,
    ]);
    // Making an API key primary puts it ahead of the sign-in, so runs start on it.
    expect(makePrimaryOrder(mixed, 2)).toEqual(["key2", "sub1", "key1", "sub2"]);
  });

  it("calls the first connection that is on the primary, since runs skip one that is off", () => {
    const withOff = [{ ...connection("first"), enabled: false }, connection("second")];
    expect(withOff.map((_, index) => isPrimaryConnection(withOff, index))).toEqual([false, true]);
  });
});

const numbers = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-testid="provider-priority"] [aria-hidden]')].map(
    (node) => node.textContent,
  );
const rowOrder = (container: HTMLElement) =>
  [...container.querySelectorAll("li[data-sort-id]")].map((node) =>
    (node.getAttribute("data-testid") ?? "").replace("model-provider-", ""),
  );

const handleOf = (container: HTMLElement, id: string) =>
  container
    .querySelector(
      id === "krypton"
        ? '[data-testid="krypton-ai-connection"]'
        : `[data-testid="model-provider-${id}"]`,
    )
    ?.querySelector("[data-sort-handle]") as HTMLElement;
/** Presses keys on a row's drag handle, the keyboard way to sort. */
const keys = async (target: HTMLElement, ...pressed: string[]) => {
  for (const key of pressed)
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
};

describe("ProvidersSection order", () => {
  let unmount: (() => void) | undefined;
  afterEach(() => {
    unmount?.();
    unmount = undefined;
    reorder.mockReset();
    setEnabled.mockClear();
  });

  it("shows an off connection muted with Off, and turns it back on from its switch", async () => {
    const { container, client, key } = await render([
      { ...connection("off"), enabled: false },
      connection("on"),
    ]);
    const row = container.querySelector('[data-testid="model-provider-off"]');
    expect(row?.querySelector('[data-slot="connection-status"]')?.getAttribute("data-state")).toBe(
      "off",
    );
    expect(row?.querySelector('[data-testid="connection-locked"]')).not.toBeNull();
    const muted = (element: Element | null | undefined) =>
      element?.className.split(/\s+/).includes("opacity-60");
    expect(muted(row?.querySelector("[data-row-target]"))).toBe(true);
    const onRow = container.querySelector('[data-testid="model-provider-on"]');
    expect(muted(onRow?.querySelector("[data-row-target]"))).toBe(false);
    const toggle = row?.querySelector('[data-testid="provider-switch-off"]') as HTMLElement;
    expect(toggle.getAttribute("aria-label")).toBe("Use off");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await act(async () => toggle.click());
    expect(setEnabled).toHaveBeenCalledWith({ credentialId: "off", enabled: true });
    expect((client.getQueryData(key) as ModelCredential[])[0]?.enabled).toBe(true);
  });

  it("switches a connection off without touching the order", async () => {
    const { container } = await render([connection("a"), connection("b")]);
    const toggle = container.querySelector('[data-testid="provider-switch-b"]') as HTMLElement;
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await act(async () => toggle.click());
    expect(setEnabled).toHaveBeenCalledWith({ credentialId: "b", enabled: false });
    expect(reorder).not.toHaveBeenCalled();
  });

  it("puts the switch back when the save fails", async () => {
    setEnabled.mockRejectedValueOnce(new Error("nope"));
    const { container, client, key } = await render([connection("a")]);
    const toggle = container.querySelector('[data-testid="provider-switch-a"]') as HTMLElement;
    await act(async () => toggle.click());
    expect((client.getQueryData(key) as ModelCredential[])[0]?.enabled).toBeUndefined();
    expect(container.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  });

  async function render(credentials: ModelCredential[]) {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
    });
    const key = spaceQueries(null, null).models.credentials.queryKey();
    client.setQueryData(key, credentials);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const Section = () => (
      <ProvidersSection
        credentials={(client.getQueryData(key) as ModelCredential[]) ?? credentials}
        providers={[]}
        name={(credential) => credential.label}
        onAdd={() => undefined}
        onOpen={() => undefined}
      />
    );
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Section />
        </QueryClientProvider>,
      ),
    );
    unmount = () => {
      act(() => root.unmount());
      container.remove();
    };
    return { container, client, key };
  }

  it("scrolls to and highlights the focused connection", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const client = new QueryClient();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ProvidersSection
            credentials={[connection("work"), connection("work2")]}
            providers={[]}
            name={(credential) => credential.label}
            focusId="work2"
            onAdd={() => undefined}
            onOpen={() => undefined}
          />
        </QueryClientProvider>,
      ),
    );
    const row = (id: string) => container.querySelector(`[data-testid="model-provider-${id}"]`);
    expect(row("work2")?.getAttribute("data-focus")).toBe("true");
    expect(row("work")?.getAttribute("data-focus")).toBeNull();
    expect(scroll).toHaveBeenCalledOnce();
    expect(scroll.mock.contexts[0]).toBe(row("work2"));
    act(() => root.unmount());
    container.remove();
  });

  it("lays rows out for a phone, RTL included: shrinkable target, wrapping name, grip", async () => {
    document.documentElement.dir = "rtl";
    const long = "a-very-long-connection-name";
    const { container } = await render([connection(long), connection("b")]);
    const row = container.querySelector(`[data-testid="model-provider-${long}"]`);
    const target = row?.querySelector("[data-row-target]");
    expect(target?.className).toMatch(/w-full min-w-0 flex-1/);
    expect(row?.querySelector("span[aria-hidden].size-8")?.className).toMatch(/hidden .*sm:grid/);
    expect(target?.className).toMatch(/min-h-11/);
    const name = row?.querySelector('[data-slot="connection-name"]');
    expect(name?.className).toMatch(/line-clamp-2/);
    expect(name?.getAttribute("title")).toBe(long);
    // The handle shows on every size, with a finger-sized hit area on touch screens.
    const handle = row?.querySelector("[data-sort-handle]");
    expect(handle?.getAttribute("aria-label")).toBe(`Drag to reorder ${long}`);
    expect(handle?.className).not.toMatch(/(^| )hidden( |$)|sm:block/);
    expect(handle?.className).toMatch(/pointer-coarse:h-10 pointer-coarse:w-10/);
    expect(handle?.className).toMatch(/touch-none/);
    document.documentElement.dir = "";
  });

  it("marks the first connection of a provider connected twice as primary", async () => {
    const { container } = await render([connection("work"), connection("work2")]);
    const detail = (id: string) =>
      container.querySelector(
        `[data-testid="model-provider-${id}"] [data-slot="connection-detail"]`,
      )?.textContent;
    expect(detail("work")).toBe("API key · Primary");
    expect(detail("work2")).toBe("API key");
    expect(container.querySelector('[aria-label="Refresh"]')).not.toBeNull();
    // The visible "Updated" text is not live, so the automatic refresh every minute is quiet.
    expect(
      container.querySelector('[data-testid="model-providers-updated"]')?.getAttribute("aria-live"),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="model-providers-announcement"]')?.textContent,
    ).toBe("");
    // How the order works, in the words the executor follows.
    expect(
      container.querySelector('[data-testid="model-providers-order-help"]')?.textContent,
    ).toMatch(
      /first connection in this list.*next connection below it that can run its model.*Drag to change the order/s,
    );
    // Every row has its place in the order, 1 first.
    expect(numbers(container)).toEqual(["1", "2"]);
  });

  it("puts the old order back when saving a new one fails", async () => {
    reorder.mockRejectedValue(new Error("offline"));
    const { container, client, key } = await render([connection("work"), connection("work2")]);
    await keys(handleOf(container, "work2"), "Enter", "ArrowUp", " ");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(reorder).toHaveBeenCalledWith({ credentialIds: ["work2", "work"] });
    expect((client.getQueryData(key) as ModelCredential[]).map((entry) => entry.id)).toEqual([
      "work",
      "work2",
    ]);
    expect(container.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  });

  it("numbers the rows and drags one with the numbers following live, then saves", async () => {
    reorder.mockResolvedValue({ ok: true });
    const { container } = await render([
      connection("work"),
      connection("work2"),
      connection("work3"),
    ]);
    expect(numbers(container)).toEqual(["1", "2", "3"]);
    expect(container.querySelector('[aria-label="work options"]')).not.toBeNull();
    await keys(handleOf(container, "work"), "Enter", "ArrowDown", "ArrowDown");
    // Mid-drag, work already shows third; the rows move by transform only.
    expect(numbers(container)).toEqual(["3", "1", "2"]);
    expect(reorder).not.toHaveBeenCalled();
    await keys(handleOf(container, "work"), " ");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(reorder).toHaveBeenCalledWith({ credentialIds: ["work2", "work3", "work"] });
  });

  it("puts the rows back when a drag ends without a drop", async () => {
    const { container } = await render([connection("work"), connection("work2")]);
    await keys(handleOf(container, "work"), "Enter", "ArrowDown");
    expect(numbers(container)).toEqual(["2", "1"]);
    await keys(handleOf(container, "work"), "Escape");
    expect(numbers(container)).toEqual(["1", "2"]);
    expect(rowOrder(container)).toEqual(["work", "work2"]);
    expect(reorder).not.toHaveBeenCalled();
  });
});
