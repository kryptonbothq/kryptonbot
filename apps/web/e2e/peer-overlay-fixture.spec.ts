import type { Page, Route } from "@playwright/test";
import { expect, test } from "@playwright/test";

const SHOTS = process.env.PEER_SHOTS_DIR;
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const exchange = [
  ["sent", "Presales, the Acme lead wants a quote for **20 seats** on the Pro plan.", 26 * 60],
  ["received", "On it. Do they need annual billing or monthly?", 26 * 60 - 3],
  ["sent", "Annual. They also asked about SSO.", 26 * 60 - 5],
  [
    "received",
    "Annual Pro for 20 seats is $3,840/yr. SSO is included on Pro.\n\n- 14-day trial\n- Onboarding call included",
    26 * 60 - 9,
  ],
  ["sent", "Great. The client wants it today, can you send the PDF quote?", 12],
  ["received", "Drafting the PDF now, I will send it in a minute.", 8],
  ["sent", "Thanks. Also cc their CFO, dana@acme.example.", 2],
] as const;

function message(index: number, direction: "sent" | "received", text: string, minutes: number) {
  return {
    id: `m${index}`,
    seq: index + 1,
    createdAt: minutesAgo(minutes),
    role: direction === "sent" ? "bot" : "user",
    blocks: [
      direction === "sent"
        ? { kind: "bot_message_sent", toBotId: "bot-presales", toBotName: "Presales", text }
        : {
            kind: "bot_message_received",
            fromBotId: "bot-presales",
            fromBotName: "Presales",
            text,
          },
    ],
  };
}

async function mockRpc(page: Page, typing: { value: boolean }, extra: { value: unknown[] }) {
  const messages = exchange.map(([direction, text, minutes], index) =>
    message(index, direction, text, minutes),
  );
  await page.route("**/rpc/threads/**", async (route: Route) => {
    const url = route.request().url();
    const all = [...messages, ...(extra.value as typeof messages)];
    const json = url.includes("/threads/peerMessages")
      ? { threadId: "t1", messages: all, olderCursor: null, total: all.length }
      : {
          threadId: "t2",
          cursor: 1,
          messages: [],
          olderCursor: null,
          run: null,
          activeRuns: typing.value
            ? [
                {
                  id: "r1",
                  botId: "bot-presales",
                  threadId: "t2",
                  taskId: "k1",
                  status: "running",
                  trigger: "bot_message",
                  routineId: null,
                  modelProvider: null,
                  modelId: null,
                  error: null,
                  startedAt: null,
                  completedAt: null,
                  createdAt: minutesAgo(1),
                },
              ]
            : [],
        };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ json }) });
  });
}

for (const [label, size] of [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
] as const) {
  test(`peer overlay proof ${label}`, async ({ page }) => {
    test.skip(!SHOTS, "set PEER_SHOTS_DIR to capture proof screenshots");
    const typing = { value: true };
    const extra = { value: [] as unknown[] };
    await page.setViewportSize(size);
    await mockRpc(page, typing, extra);
    await page.goto("/e2e/fixtures/peer-overlay.html");
    const view = page.getByTestId("peer-conversation-view");
    const transcript = view.getByTestId("peer-conversation-transcript");
    await expect(view.getByText("Presales is working on it")).toBeVisible({ timeout: 15_000 });
    expect(
      await transcript.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2),
    ).toBe(true);
    await page.screenshot({ path: `${SHOTS}/peer-overlay-${label}-open-typing.png` });

    // Scrolled up while the reply lands: the view stays put and a pill appears.
    await transcript.evaluate((el) => {
      el.scrollTop = 0;
    });
    typing.value = false;
    extra.value = [message(99, "received", "Sent the PDF quote to Acme and cc'd Dana.", 0)];
    await expect(view.getByTestId("peer-new-messages")).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: `${SHOTS}/peer-overlay-${label}-new-messages-pill.png` });
    await view.getByTestId("peer-new-messages").click();
    await expect(view.getByText("Sent the PDF quote to Acme and cc'd Dana.")).toBeInViewport();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}/peer-overlay-${label}-latest.png` });
  });
}
