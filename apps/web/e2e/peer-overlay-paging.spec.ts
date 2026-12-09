import type { Page, Route } from "@playwright/test";
import { expect, test } from "@playwright/test";

const SHOTS = process.env.PEER_SHOTS_DIR;
/** Simulated round trip per request, so timings reflect request count. */
const LATENCY_MS = Number(process.env.PEER_LATENCY_MS ?? 120);
const THREAD_ROWS = 2_000;
const PAGE = 100;

/**
 * A Chief-like thread: 2,000 rows, of which every 4th is a peer message with Presales (500),
 * the rest human chat. Old clients paged threads.messages over all of it; new ones ask
 * threads.peerMessages for the newest page of the exchange only.
 */
function thread() {
  return Array.from({ length: THREAD_ROWS }, (_, index) => {
    const seq = index + 1;
    const createdAt = new Date(Date.now() - (THREAD_ROWS - index) * 60_000).toISOString();
    const peer = seq % 4 === 0;
    const sent = seq % 8 === 0;
    const text = `${sent ? "Chief" : "Presales"} note ${seq / 4}: quote status for the Acme lead.`;
    return {
      id: `m${seq}`,
      threadId: "t1",
      seq,
      role: "bot",
      createdAt,
      blocks: peer
        ? [
            sent
              ? { kind: "bot_message_sent", toBotId: "bot-presales", toBotName: "Presales", text }
              : {
                  kind: "bot_message_received",
                  fromBotId: "bot-presales",
                  fromBotName: "Presales",
                  text,
                },
          ]
        : [{ kind: "text", text: `human chat ${seq}` }],
    };
  });
}

async function mockRpc(page: Page) {
  const rows = thread();
  const exchange = rows.filter((row) => row.seq % 4 === 0);
  const log: { path: string; at: number }[] = [];
  await page.route("**/rpc/threads/**", async (route: Route) => {
    const url = route.request().url();
    const input = (route.request().postDataJSON()?.json ?? {}) as {
      before?: number;
      after?: number;
      limit?: number;
    };
    log.push({ path: url.replace(/.*\/rpc\//, ""), at: Date.now() });
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
    let json: unknown;
    if (url.includes("/threads/peerMessages")) {
      const limit = input.limit ?? 50;
      if (input.after !== undefined) {
        const after = input.after;
        json = {
          threadId: "t1",
          messages: exchange.filter((r) => r.seq > after),
          olderCursor: null,
        };
      } else {
        const older = exchange.filter((r) => input.before === undefined || r.seq < input.before);
        const page = older.slice(-limit);
        json = {
          threadId: "t1",
          messages: page,
          olderCursor: older.length > limit ? (page[0]?.seq ?? null) : null,
          ...(input.before === undefined ? { total: exchange.length } : {}),
        };
      }
    } else if (url.includes("/threads/messages")) {
      const older = rows.filter((r) => input.before === undefined || r.seq < input.before);
      const page = older.slice(-PAGE);
      json = {
        threadId: "t1",
        messages: page,
        olderCursor: older.length > PAGE ? (page[0]?.seq ?? null) : null,
      };
    } else {
      json = {
        threadId: "t2",
        cursor: 1,
        messages: [],
        olderCursor: null,
        run: null,
        activeRuns: [],
      };
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ json }) });
  });
  return log;
}

for (const [label, size] of [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
] as const) {
  test(`peer overlay paging ${label}`, async ({ page }) => {
    test.skip(!SHOTS, "set PEER_SHOTS_DIR to capture proof screenshots and timings");
    await page.setViewportSize(size);
    const log = await mockRpc(page);
    const started = Date.now();
    await page.goto("/e2e/fixtures/peer-overlay.html");
    const view = page.getByTestId("peer-conversation-view");
    await expect(view.getByTestId("peer-message").last()).toBeVisible({ timeout: 60_000 });
    const paintedAt = Date.now();
    const firstPaintMs = paintedAt - started;
    // Message reads issued before the newest message painted; typing checks are not counted.
    const reads = log.filter(
      (entry) => !entry.path.startsWith("threads/get") && entry.at < paintedAt,
    );
    const requests = reads.length;
    const dataMs = paintedAt - (reads[0]?.at ?? started);
    const variant = process.env.PEER_VARIANT ?? "after";
    console.log(
      `PEER_TIMING ${variant} ${label} requests=${requests} firstPaintMs=${firstPaintMs} firstRequestToPaintMs=${dataMs} rendered=${await view.getByTestId("peer-message").count()}`,
    );
    await page.screenshot({ path: `${SHOTS}/${variant}-${label}-open.png` });
    if (variant !== "after") return;

    const transcript = view.getByTestId("peer-conversation-transcript");
    await expect(view.getByTestId("peer-message")).toHaveCount(50);
    await expect(view.getByTestId("peer-conversation-summary")).toContainText("500 messages");
    expect(
      await transcript.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2),
    ).toBe(true);

    // Scroll to the top: the page before loads and the reader stays on the same message.
    const anchor = view.getByTestId("peer-message").first();
    const anchorNote = (await anchor.textContent())?.match(/note \d+:/)?.[0] ?? "";
    await transcript.evaluate((el) => {
      el.scrollTop = 0;
    });
    await expect(view.getByTestId("peer-message")).toHaveCount(100, { timeout: 15_000 });
    await expect(view.getByText(anchorNote, { exact: false })).toBeInViewport();
    await expect(view.getByTestId("peer-new-messages")).toHaveText("Back to latest ↓");
    await page.screenshot({ path: `${SHOTS}/after-${label}-older-loaded.png` });

    // All the way up: the start of the conversation.
    for (let attempt = 0; attempt < 12; attempt += 1) {
      if (await view.getByTestId("peer-conversation-start").isVisible()) break;
      await transcript.evaluate((el) => {
        el.scrollTop = 0;
      });
      await page.waitForTimeout(LATENCY_MS * 3);
    }
    await expect(view.getByTestId("peer-conversation-start")).toBeVisible();
    await expect(view.getByTestId("peer-message")).toHaveCount(500);
    await transcript.evaluate((el) => {
      el.scrollTop = 0;
    });
    await expect(view.getByTestId("peer-conversation-start")).toBeInViewport();
    await page.screenshot({ path: `${SHOTS}/after-${label}-start-of-conversation.png` });

    await view.getByTestId("peer-new-messages").click();
    await expect(view.getByTestId("peer-new-messages")).toBeHidden({ timeout: 5_000 });
    await expect(view.getByTestId("peer-message").last()).toBeInViewport();
    await page.screenshot({ path: `${SHOTS}/after-${label}-back-to-latest.png` });
  });
}
