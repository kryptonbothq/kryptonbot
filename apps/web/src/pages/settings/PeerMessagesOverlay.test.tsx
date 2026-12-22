// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const threads = vi.hoisted(() => ({ peerMessages: vi.fn(), get: vi.fn() }));
vi.mock("../../lib/query/rpc", () => ({ rpc: { threads } }));
vi.mock("../../lib/query/query", () => ({
  useSpaceQueries: () => ({
    threads: {
      peerMessages: { queryKey: (input: unknown) => ["threads", "peerMessages", input] },
    },
  }),
}));
vi.mock("@krypton/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: string }) => <span>{children}</span>,
}));
vi.mock("../shell/chat/chat-context", () => ({
  TimeSeparator: ({ createdAt }: { createdAt: string }) => (
    <h3 data-testid="time-separator">{createdAt.slice(0, 10)}</h3>
  ),
}));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values);
  return {
    useLingui: () => ({ t, i18n: { locale: "en" } }),
    Trans: ({ children }: { children: ReactNode }) => children,
    Plural: ({ value, one, other }: { value: number; one: string; other: string }) =>
      (value === 1 ? one : other).replace("#", String(value)),
  };
});

vi.mock("../shell/chat/message-cards", () => ({
  ArtifactImage: () => null,
  ChartBlockView: ({ name }: { name: string }) => <div data-testid="peer-chart">{name}</div>,
}));
vi.mock("../shell/chat/products-block", () => ({
  ProductsBlockView: ({ items }: { items: { title: string }[] }) => (
    <div data-testid="peer-products">{items[0]?.title}</div>
  ),
}));
vi.mock("../../components/pages/PageBlockCard", () => ({
  PageBlockCard: ({
    block,
    updated,
    onOpen,
  }: {
    block: { title: string };
    updated: boolean;
    onOpen?: () => void;
  }) => (
    <button type="button" onClick={onOpen} data-testid="peer-page" data-updated={updated}>
      {block.title}
    </button>
  ),
}));

import { PeerMessagesOverlay } from "./PeerMessagesOverlay";

const HOUR = 3_600_000;
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

const seqOf = (id: string) => Number(id.replace(/\D/g, ""));

function sent(id: string, text: string, createdAt: string) {
  return {
    id,
    seq: seqOf(id),
    createdAt,
    blocks: [{ kind: "bot_message_sent", toBotId: "presales", toBotName: "Presales", text }],
  };
}
function received(id: string, text: string, createdAt: string) {
  return {
    id,
    seq: seqOf(id),
    createdAt,
    blocks: [
      { kind: "bot_message_received", fromBotId: "presales", fromBotName: "Presales", text },
    ],
  };
}

type Row = ReturnType<typeof sent> | ReturnType<typeof received>;

/** A fake threads.peerMessages over `rows`: newest 50 with a total, `before` pages, `after` polls. */
function serve(rows: Row[]) {
  threads.peerMessages.mockImplementation(
    async (input: { before?: number; after?: number; limit?: number }) => {
      const limit = input.limit ?? 50;
      if (input.after !== undefined) {
        const after = input.after;
        return { messages: rows.filter((row) => row.seq > after), olderCursor: null };
      }
      const older = rows.filter((row) => input.before === undefined || row.seq < input.before);
      const page = older.slice(-limit);
      return {
        messages: page,
        olderCursor: older.length > limit ? (page[0]?.seq ?? null) : null,
        ...(input.before === undefined ? { total: rows.length } : {}),
      };
    },
  );
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
const onClose = vi.fn();

function overlay(liveCursor?: number) {
  return (
    <QueryClientProvider client={client}>
      <PeerMessagesOverlay
        botId="chief"
        botName="Chief"
        botColor="#3B82F6"
        peerBotId="presales"
        peerBotName="Presales"
        peerBotColor="#10B981"
        liveCursor={liveCursor}
        onClose={onClose}
      />
    </QueryClientProvider>
  );
}

const transcript = () =>
  document.querySelector<HTMLElement>('[data-testid="peer-conversation-transcript"]');

beforeEach(() => {
  document.documentElement.dataset.theme = "light";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  );
  // jsdom has no layout: give every box a fixed size so scrolling is observable.
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  HTMLElement.prototype.scrollTo = vi.fn(function (this: HTMLElement, options?: ScrollToOptions) {
    this.scrollTop = options?.top ?? 0;
  }) as never;
  threads.get.mockResolvedValue({ activeRuns: [], run: null });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete document.documentElement.dataset.theme;
  client.clear();
  vi.restoreAllMocks();
  threads.peerMessages.mockReset();
  threads.get.mockReset();
  onClose.mockReset();
});

const history = [
  sent("m1", "Can you quote 20 seats?", iso(26 * HOUR)),
  received("m2", "Yes, sending the quote.", iso(25 * HOUR)),
  sent("m3", "Thanks, the client wants it today.", iso(5 * 60_000)),
];

it("opens on the newest message with timestamps, day separators and the latest marked", async () => {
  serve(history);
  await act(async () => root.render(overlay()));
  await vi.waitFor(() => expect(transcript()).not.toBeNull());

  const bubbles = [...document.querySelectorAll('[data-testid="peer-message"]')];
  expect(bubbles.map((bubble) => bubble.textContent)).toEqual([
    expect.stringContaining("Can you quote 20 seats?"),
    expect.stringContaining("Yes, sending the quote."),
    expect.stringContaining("Thanks, the client wants it today."),
  ]);
  expect(transcript()?.scrollTop).toBe(1000);
  expect(bubbles[2]?.getAttribute("data-latest")).toBe("true");
  expect(bubbles[2]?.textContent).toContain("Latest");
  expect(bubbles[0]?.getAttribute("data-latest")).toBeNull();

  const times = [...document.querySelectorAll('[data-testid="peer-message"] time')];
  expect(times).toHaveLength(3);
  expect(times[2]?.textContent).toBe("5m ago");
  expect(times[0]?.getAttribute("dateTime")).toBe(history[0]?.createdAt);
  expect(times[0]?.getAttribute("title")).toMatch(/\d/);
  // Like the chat: a separator per day and after a 15 minute pause.
  expect(document.querySelectorAll('[data-testid="time-separator"]')).toHaveLength(3);

  const summary = document.querySelector('[data-testid="peer-conversation-summary"]');
  expect(summary?.textContent).toContain("Live");
  expect(summary?.textContent).toContain("3 messages");
  expect(summary?.textContent).toContain("last message 5m ago");
});

it("appends live messages, following the end or showing a pill when scrolled up", async () => {
  serve(history);
  await act(async () => root.render(overlay(10)));
  await vi.waitFor(() => expect(transcript()).not.toBeNull());

  // Reader at the end: a new message follows without a pill.
  serve([...history, received("m4", "Quote sent.", iso(0))]);
  await act(async () => root.render(overlay(11)));
  await vi.waitFor(() => expect(container.ownerDocument.body.textContent).toContain("Quote sent."));
  expect(document.querySelector('[data-testid="peer-new-messages"]')).toBeNull();
  expect(transcript()?.scrollTop).toBe(1000);

  // Reader scrolled up: the view stays put and a pill counts what arrived.
  const element = transcript() as HTMLElement;
  await act(async () => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  serve([...history, received("m4", "Quote sent.", iso(0)), sent("m5", "Great.", iso(0))]);
  await act(async () => root.render(overlay(12)));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Great."));
  const pill = document.querySelector<HTMLButtonElement>('[data-testid="peer-new-messages"]');
  expect(pill?.textContent).toBe("1 new message ↓");
  expect(element.scrollTop).toBe(0);

  await act(async () => pill?.click());
  expect(element.scrollTop).toBe(1000);
  expect(document.querySelector('[data-testid="peer-new-messages"]')).toBeNull();
});

it("keeps live messages flowing when the typing check fails", async () => {
  serve(history);
  threads.get.mockRejectedValue(new Error("gone"));
  await act(async () => root.render(overlay(10)));
  await vi.waitFor(() => expect(transcript()).not.toBeNull());
  serve([...history, received("m4", "Quote sent.", iso(0))]);
  await act(async () => root.render(overlay(11)));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Quote sent."));
  expect(document.body.textContent).not.toContain("Reconnecting");
});

it("settles a burst of live events into one re-check", async () => {
  serve(history);
  await act(async () => root.render(overlay(10)));
  await vi.waitFor(() => expect(threads.get).toHaveBeenCalled());
  await act(async () => {});
  const before = threads.peerMessages.mock.calls.length;
  for (const cursor of [11, 12, 13, 14, 15]) await act(async () => root.render(overlay(cursor)));
  await vi.waitFor(() => expect(threads.peerMessages.mock.calls.length).toBe(before + 1));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 500)));
  expect(threads.peerMessages.mock.calls.length).toBe(before + 1);
});

it("shows how long the peer has worked on a reply to this bot and what waits", async () => {
  serve(history);
  threads.get.mockResolvedValue({
    run: null,
    activeRuns: [
      { id: "r1", trigger: "bot_message", status: "running", startedAt: iso(14 * 60_000 + 5_000) },
      { id: "r2", trigger: "bot_message", status: "queued", startedAt: null },
    ],
  });
  await act(async () => root.render(overlay()));
  const indicator = await vi.waitFor(() => {
    const found = document.querySelector('[data-testid="peer-typing-indicator"]');
    expect(found).not.toBeNull();
    return found;
  });
  expect(indicator?.getAttribute("role")).toBe("status");
  expect(indicator?.textContent).toContain("Presales is working on it · 14m");
  expect(indicator?.textContent).toContain("1 more message waiting");
  // The newest message went to Presales, so its thread is the one checked.
  expect(threads.get).toHaveBeenCalledWith({ botId: "presales" }, expect.anything());
});

it("hides the typing indicator for runs that are not a reply to a bot", async () => {
  serve(history);
  threads.get.mockResolvedValue({
    run: null,
    activeRuns: [{ id: "r1", trigger: "user", status: "running" }],
  });
  await act(async () => root.render(overlay()));
  await vi.waitFor(() => expect(threads.get).toHaveBeenCalled());
  await act(async () => {});
  expect(document.querySelector('[data-testid="peer-typing-indicator"]')).toBeNull();
});

it("is a modal dialog that keeps focus inside and closes on Escape", async () => {
  serve(history);
  await act(async () => root.render(overlay()));
  await vi.waitFor(() => expect(transcript()).not.toBeNull());
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  await vi.waitFor(() => expect(dialog?.contains(document.activeElement)).toBe(true));
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
});

it("shows the empty state when the bots have not talked yet", async () => {
  serve([]);
  await act(async () => root.render(overlay()));
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("No messages with Presales yet."),
  );
});

const many = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    index % 2
      ? received(`m${index + 1}`, `reply ${index + 1}`, iso((count - index) * 60_000))
      : sent(`m${index + 1}`, `ask ${index + 1}`, iso((count - index) * 60_000)),
  );

it("opens on the newest 50 of a long exchange with the whole count in the header", async () => {
  serve(many(500));
  await act(async () => root.render(overlay()));
  await vi.waitFor(() => expect(transcript()).not.toBeNull());
  const bubbles = document.querySelectorAll('[data-testid="peer-message"]');
  expect(bubbles).toHaveLength(50);
  expect(bubbles[0]?.textContent).toContain("ask 451");
  expect(bubbles[49]?.textContent).toContain("reply 500");
  expect(threads.peerMessages).toHaveBeenCalledWith(
    { botId: "chief", peerBotId: "presales" },
    expect.anything(),
  );
  expect(
    document.querySelector('[data-testid="peer-conversation-summary"]')?.textContent,
  ).toContain("500 messages");
  expect(document.querySelector('[data-testid="peer-older-status"]')).not.toBeNull();
  expect(document.querySelector('[data-testid="peer-conversation-start"]')).toBeNull();
});

it("loads older messages near the top and keeps the reader's place", async () => {
  serve(many(120));
  // 100 px per rendered message, so the height grows only once older rows render.
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(
    () => document.querySelectorAll('[data-testid="peer-message"]').length * 100,
  );
  await act(async () => root.render(overlay()));
  await vi.waitFor(() => expect(transcript()).not.toBeNull());
  const element = transcript() as HTMLElement;

  // 100 px from the top of 5000, so 4900 px from the end; the older page adds 5000 px above.
  await act(async () => {
    element.scrollTop = 100;
    element.dispatchEvent(new Event("scroll"));
  });
  await vi.waitFor(() =>
    expect(document.querySelectorAll('[data-testid="peer-message"]')).toHaveLength(100),
  );
  expect(threads.peerMessages).toHaveBeenCalledWith({
    botId: "chief",
    peerBotId: "presales",
    before: 71,
  });
  expect(element.scrollTop).toBe(10_000 - 4900);
  // Older rows are not new: no count on the pill.
  expect(document.querySelector('[data-testid="peer-new-messages"]')?.textContent).toBe(
    "Back to latest ↓",
  );

  await act(async () => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  await vi.waitFor(() =>
    expect(document.querySelector('[data-testid="peer-conversation-start"]')).not.toBeNull(),
  );
  expect(document.querySelectorAll('[data-testid="peer-message"]')).toHaveLength(120);
  expect(document.querySelector('[data-testid="peer-older-status"]')).toBeNull();
});

it("polls only for messages after the newest one shown", async () => {
  serve(history);
  await act(async () => root.render(overlay(10)));
  await vi.waitFor(() =>
    expect(threads.peerMessages).toHaveBeenCalledWith(
      { botId: "chief", peerBotId: "presales", after: 3 },
      expect.anything(),
    ),
  );
});

it("shows Back to latest whenever the reader is away from the end", async () => {
  serve(history);
  await act(async () => root.render(overlay()));
  await vi.waitFor(() => expect(transcript()).not.toBeNull());
  const element = transcript() as HTMLElement;
  expect(document.querySelector('[data-testid="peer-new-messages"]')).toBeNull();
  await act(async () => {
    element.scrollTop = 300;
    element.dispatchEvent(new Event("scroll"));
  });
  const pill = document.querySelector<HTMLButtonElement>('[data-testid="peer-new-messages"]');
  expect(pill?.textContent).toBe("Back to latest ↓");
  await act(async () => pill?.click());
  expect(element.scrollTop).toBe(1000);
  expect(document.querySelector('[data-testid="peer-new-messages"]')).toBeNull();
});

it("keeps Back to latest hidden while its smooth scroll is still on the way down", async () => {
  serve(history);
  await act(async () => root.render(overlay()));
  await vi.waitFor(() => expect(transcript()).not.toBeNull());
  const element = transcript() as HTMLElement;
  const scrollTo = async (top: number) =>
    act(async () => {
      element.scrollTop = top;
      element.dispatchEvent(new Event("scroll"));
    });
  const pill = () => document.querySelector<HTMLButtonElement>('[data-testid="peer-new-messages"]');
  await scrollTo(100);
  // A smooth scroll has not moved yet when the click returns.
  HTMLElement.prototype.scrollTo = vi.fn() as never;
  await act(async () => pill()?.click());
  await scrollTo(250);
  await scrollTo(450);
  expect(pill()).toBeNull();
  await scrollTo(200);
  expect(pill()?.textContent).toBe("Back to latest ↓");
});

it("shows chart-only, products-only and page-only replies and marks older page cards", async () => {
  const reply = (id: string, minutesAgo: number, blocks: unknown[]) => ({
    id,
    seq: seqOf(id),
    role: "bot",
    runId: "run",
    createdAt: iso(minutesAgo * 60_000),
    blocks,
  });
  serve([
    reply("m1", 4, [
      {
        kind: "bot_message_received",
        fromBotId: "presales",
        fromBotName: "Presales",
        text: "Please report",
      },
    ]),
    reply("m2", 3, [{ kind: "chart", name: "Daily chart", spec: {}, data: [] }]),
    reply("m3", 3, [
      {
        kind: "products",
        items: [{ title: "Kettle", images: ["https://images.example.test/photo.png"] }],
      },
    ]),
    reply("m4", 2, [{ kind: "page", pageId: "page", title: "Old page", version: 1 }]),
    reply("m5", 1, [
      { kind: "text", text: "Latest report" },
      { kind: "page", pageId: "page", title: "New page", version: 2 },
    ]),
  ] as unknown as Row[]);
  await act(async () => root.render(overlay()));
  // `transcript()?.querySelector` alone passes vacuously while the transcript is still loading.
  await vi.waitFor(() => expect(transcript()).not.toBeNull());
  await vi.waitFor(() =>
    expect(transcript()?.querySelector('[data-testid="peer-chart"]')).not.toBeNull(),
  );
  const view = transcript() as HTMLElement;
  act(() => view.querySelector<HTMLButtonElement>('[data-testid="peer-page"]')?.click());
  expect(onClose).toHaveBeenCalledOnce();
  expect(view.querySelector('[data-testid="peer-chart"]')?.textContent).toBe("Daily chart");
  expect(view.querySelector('[data-testid="peer-products"]')?.textContent).toBe("Kettle");
  expect(
    [...view.querySelectorAll('[data-testid="peer-page"]')].map((node) => [
      node.textContent,
      node.getAttribute("data-updated"),
    ]),
  ).toEqual([
    ["Old page", "true"],
    ["New page", "false"],
  ]);
  expect(view.textContent).toContain("Latest report");
});
