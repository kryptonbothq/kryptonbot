// @vitest-environment jsdom

import type { Bot } from "@krypton/contracts";
import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { spaceQueries } from "../../../lib/query/query";
import { ChatHeader } from "./chat-header";

it("puts the phone's context ring in the header's end group", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <ChatHeader
          inGroup={false}
          active={undefined}
          activeGroup={undefined}
          activeSnapshot={null}
          panelOpen={false}
          computerOpen={false}
          onOpenNavigation={() => {}}
          onTogglePanel={() => {}}
          onToggleComputer={() => {}}
          trailing={<button type="button" data-testid="ring" />}
        />
      </MemoryRouter>,
    ),
  );
  const columns = host.firstElementChild?.children ?? [];
  expect(columns).toHaveLength(3);
  // The last grid column is the end edge: right in left-to-right, left in right-to-left.
  expect(columns[2]?.querySelector("[data-testid=ring]")).not.toBeNull();
  await act(async () => root.unmount());
});

const NullRing = () => null;

const bot = {
  id: "b1",
  name: "Scout",
  avatarSet: "default",
  color: "blue",
  status: "idle",
} as unknown as Bot;

async function renderHeader(props: {
  inGroup?: boolean;
  computerOpen?: boolean;
  onToggleComputer?: (bot: Bot) => void;
  noRing?: boolean;
  trailing?: ReactNode;
}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <ChatHeader
          inGroup={props.inGroup ?? false}
          active={bot}
          activeGroup={undefined}
          activeSnapshot={null}
          panelOpen={false}
          computerOpen={props.computerOpen ?? false}
          onOpenNavigation={() => {}}
          onTogglePanel={() => {}}
          onToggleComputer={props.onToggleComputer ?? (() => {})}
          trailing={
            props.noRing
              ? undefined
              : (props.trailing ?? <button type="button" data-testid="ring" />)
          }
        />
      </MemoryRouter>,
    ),
  );
  return { host, unmount: () => act(async () => root.unmount()) };
}

// Krypton fork hook: the floating Agent computer button upstream removed.
it("shows the Agent computer button before the ring, pressed while the Computer tab is open", async () => {
  const onToggleComputer = vi.fn();
  const { host, unmount } = await renderHeader({ computerOpen: true, onToggleComputer });
  const end = host.firstElementChild?.children[2];
  const order = [...(end?.children ?? [])]
    .map(
      (el) => el.getAttribute("data-testid") ?? el.firstElementChild?.getAttribute("data-testid"),
    )
    .filter(Boolean);
  expect(order).toEqual(["computer-button", "header-end-pill"]);
  const button = host.querySelector<HTMLButtonElement>("[data-testid=computer-button]")!;
  expect(button.getAttribute("aria-label")).toBe("Agent computer");
  expect(button.getAttribute("aria-pressed")).toBe("true");
  await act(async () => button.click());
  expect(onToggleComputer).toHaveBeenCalledWith(bot);
  expect(end?.className).toContain("md:gap-1");
  await unmount();
});

it("has no Agent computer button in a group chat", async () => {
  const { host, unmount } = await renderHeader({ inGroup: true });
  expect(host.querySelector("[data-testid=computer-button]")).toBeNull();
  await unmount();
});

it("clears the macOS traffic lights beside Open navigation on a narrow desktop window", async () => {
  window.kryptonDesktop = { platform: "darwin" } as never;
  try {
    const { host, unmount } = await renderHeader({});
    expect(host.querySelector('[aria-label="Open navigation"]')!.className).toContain("md:hidden");
    const spacer = host.querySelector<HTMLElement>('[aria-hidden="true"].app-drag');
    expect(spacer?.className).toContain("md:hidden");
    expect(spacer?.style.width).toBe("72px");
    await unmount();
  } finally {
    delete window.kryptonDesktop;
  }
  const { host, unmount } = await renderHeader({});
  expect(host.querySelector(".app-drag")).toBeNull();
  await unmount();
});

it("on phones wraps ring | divider | computer in one end pill, same action", async () => {
  const onToggleComputer = vi.fn();
  const { host, unmount } = await renderHeader({ computerOpen: true, onToggleComputer });
  const pill = host.querySelector("[data-testid=header-end-pill]")!;
  const inline = pill.querySelector<HTMLButtonElement>("[data-testid=computer-button-inline]")!;
  expect([...pill.children].map((el) => el.getAttribute("data-testid") ?? el.tagName)).toEqual([
    "ring",
    "SPAN",
    "computer-button-inline",
  ]);
  expect(pill.children[1]?.className).toContain("w-px");
  expect(inline.getAttribute("aria-label")).toBe("Agent computer");
  expect(inline.getAttribute("aria-pressed")).toBe("true");
  expect(inline.className).toContain("aria-pressed:bg-accent/60");
  expect(inline.className).toContain("md:hidden");
  // The name pill is back to a single button with no inline icon.
  expect(host.querySelector("[data-testid=bot-settings-trigger] button")).toBeNull();
  // The separate floating one is hidden below md so only one shows.
  expect(host.querySelector("[data-testid=computer-button]")?.className).toContain("max-md:hidden");
  await act(async () => inline.click());
  expect(onToggleComputer).toHaveBeenCalledWith(bot);
  await unmount();
});

it("in a group chat the end pill holds only the ring, no divider or computer button", async () => {
  const { host, unmount } = await renderHeader({ inGroup: true });
  const pill = host.querySelector("[data-testid=header-end-pill]")!;
  expect(pill.children).toHaveLength(1);
  expect(pill.querySelector("[data-testid=ring]")).not.toBeNull();
  expect(host.querySelector("[data-testid=computer-button-inline]")).toBeNull();
  await unmount();
});

it("without a ring the computer button is a normal floating button on phones too", async () => {
  const { host, unmount } = await renderHeader({ noRing: true });
  expect(host.querySelector("[data-testid=header-end-pill]")).toBeNull();
  expect(host.querySelector("[data-testid=computer-button-inline]")).toBeNull();
  const button = host.querySelector("[data-testid=computer-button]")!;
  expect(button.className).not.toContain("max-md:hidden");
  await unmount();
});

it("hides the end pill when the ring renders nothing (group chat while usage loads)", async () => {
  const { host, unmount } = await renderHeader({ inGroup: true, trailing: <NullRing /> });
  const pill = host.querySelector("[data-testid=header-end-pill]")!;
  expect(pill.childNodes).toHaveLength(0);
  expect(pill.className).toContain("max-md:empty:hidden");
  await unmount();
});

it("keeps visible circles inside the pill with a 40px hit area", async () => {
  const { host, unmount } = await renderHeader({});
  const pill = host.querySelector("[data-testid=header-end-pill]")!;
  expect(pill.className).toContain("[&>:first-child]:max-md:size-8");
  expect(pill.className).toContain("[&>:first-child]:max-md:after:-inset-1");
  const inline = host.querySelector("[data-testid=computer-button-inline]")!;
  expect(inline.className).toContain("size-8");
  expect(inline.className).toContain("after:-inset-1");
  await unmount();
});

it.each([false, true])(
  "opens the calendar on Back with Meetings already open: %s",
  async (alreadyOpen) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    document.body.replaceChildren();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    i18n.load("en", {});
    i18n.activate("en");
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
    const queries = spaceQueries(null, null);
    const input = { botId: "bot-1" };
    client.setQueryData(queries.meetings.list.queryKey({ input }) as readonly unknown[], {
      enabled: true,
      meetings: [],
    });
    client.setQueryData(queries.meetingCalendar.status.queryKey({ input }) as readonly unknown[], {
      available: true,
    });
    let navigate!: ReturnType<typeof useNavigate>;
    function Chat() {
      navigate = useNavigate();
      return (
        <ChatHeader
          inGroup={false}
          active={{ id: input.botId, name: "Helper", color: "blue" } as Bot}
          activeGroup={undefined}
          activeSnapshot={null}
          panelOpen={false}
          onOpenNavigation={() => undefined}
          onTogglePanel={() => undefined}
          computerOpen={false}
          onToggleComputer={() => undefined}
        />
      );
    }
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/app/bot-1?meeting-calendar=1", "/app/bot-1"]}>
            <Routes>
              <Route path="/app/:botId" element={<Chat />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      ),
    );
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    if (alreadyOpen) {
      await act(async () =>
        document.body.querySelector<HTMLButtonElement>('button[aria-label="Meetings"]')!.click(),
      );
      await act(() => vi.dynamicImportSettled());
      expect(
        document.body.querySelector('[role="dialog"] button[aria-expanded="false"]'),
      ).toBeTruthy();
    }
    await act(async () => navigate(-1));
    await act(() => vi.dynamicImportSettled());
    expect(
      document.body.querySelector('[role="dialog"] button[aria-expanded="true"]'),
    ).toBeTruthy();
    await act(async () => root.unmount());
  },
);
