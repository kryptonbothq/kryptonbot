// Krypton fork: reorderable lists sort with a finger, a mouse and the keyboard.
import type { Locator, Page, TestInfo } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { rpc, signup } from "./helpers/helpers";

const LABELS = ["Work", "Home", "Team"];

async function shot(page: Page, testInfo: TestInfo, name: string) {
  const dir = process.env.DRAG_SHOT_DIR;
  const path = dir ? `${dir}/${name}.png` : testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, caret: "hide" });
  await testInfo.attach(name, { contentType: "image/png", path });
}

/** The order the page last saved, as the mocked server holds it. */
let saved: string[] = [];
/** How many times the page saved an order: one per drop. */
let saves = 0;

async function setUp(page: Page, options: { locale?: string; appearance?: "light" | "dark" } = {}) {
  await page.addInitScript(({ appearance }) => {
    if (appearance) localStorage.setItem("krypton.uiAppearance", appearance);
  }, options);
  // Real accounts, but the connections are served here: provider sign-ins need the network.
  saved = [...LABELS];
  saves = 0;
  const credential = (label: string) => ({
    id: `cred-${label}`,
    provider: "anthropic",
    label: `Claude (${label})`,
    hasKey: false,
    isDefault: label === saved[0],
    authKind: "oauth",
  });
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { json: Record<string, unknown> };
    await route.fulfill({ response, json: { json: { ...body.json, needsModel: false } } });
  });
  await page.route("**/rpc/integrationSetup/get", (route) =>
    route.fulfill({
      json: { json: { canConfigure: false, needsSetup: false, providers: [], webUrl: "" } },
    }),
  );
  await page.route("**/rpc/models/credentials", (route) =>
    route.fulfill({ json: { json: saved.map(credential) } }),
  );
  await page.route("**/rpc/models/reorder", async (route) => {
    const body = route.request().postDataJSON() as { json: { credentialIds: string[] } };
    saved = body.json.credentialIds.map((id) => id.replace("cred-", ""));
    saves += 1;
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await signup(page, `drag-${Date.now()}-${Math.random()}@krypton.test`, "password12", "Drag QA");
  // This deployment opens a setup wizard first; skipping it lands in the app.
  const skip = page.getByText("Skip setup", { exact: true });
  const chief = page.getByText("Chief").first();
  await skip.or(chief).first().waitFor({ timeout: 30_000 });
  if (await skip.isVisible()) await skip.click();
  await page.waitForURL(/\/app/, { timeout: 30_000 });
  if (options.locale) {
    // The language is switched once setup is done, as a member would in Settings.
    await page.evaluate(
      (locale) => localStorage.setItem("krypton.uiLocale", locale),
      options.locale,
    );
    await page.reload();
  }
}

async function openProviders(page: Page) {
  // The settings overlay lives in the URL, which works on a phone too (its menu sits in a drawer).
  const url = new URL(page.url());
  url.searchParams.set("settings", "providers");
  await page.goto(url.toString());
  const list = page.getByTestId("model-providers");
  await expect(list.locator("li[data-sort-id]")).toHaveCount(LABELS.length);
  return list;
}

async function savedOrder(_page: Page) {
  return saved;
}

/** The scroll offset of the nearest scrolling container around a list. */
function scrollTopAround(list: Locator) {
  return list.evaluate((element) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
      const { overflowY } = getComputedStyle(node);
      if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight)
        return node.scrollTop;
    }
    return document.scrollingElement?.scrollTop ?? 0;
  });
}

async function center(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("not visible");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A real finger drag through the browser's touch input. */
async function touchDrag(page: Page, from: Locator, to: Locator, onHold?: () => Promise<void>) {
  const cdp = await page.context().newCDPSession(page);
  const start = await center(from);
  // Aim at the target row's top edge: the lifted row's middle then passes the target's middle.
  const box = await to.boundingBox();
  const end = { x: start.x, y: (box?.y ?? 0) + 4 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
  const steps = 12;
  for (let step = 1; step <= steps; step += 1)
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        {
          x: start.x + ((end.x - start.x) * step) / steps,
          y: start.y + ((end.y - start.y) * step) / steps,
        },
      ],
    });
  await onHold?.();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test.describe("phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("drags a provider by its handle with a finger and saves the order", async ({
    page,
  }, testInfo) => {
    await setUp(page, { locale: "he", appearance: "dark" });
    const list = await openProviders(page);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const handles = list.locator("[data-sort-handle]");
    await expect(handles).toHaveCount(3);
    for (const handle of await handles.all()) await expect(handle).toBeVisible();
    // The handle sits on the leading side: the right in Hebrew.
    const row = list.locator("li[data-sort-id]").first();
    const rowBox = await row.boundingBox();
    const handleBox = await handles.first().boundingBox();
    expect((handleBox?.x ?? 0) + (handleBox?.width ?? 0) / 2).toBeGreaterThan(
      (rowBox?.x ?? 0) + (rowBox?.width ?? 0) / 2,
    );
    // A finger-sized hit area.
    expect(handleBox?.height ?? 0).toBeGreaterThanOrEqual(40);
    await list.scrollIntoViewIfNeeded();
    await shot(page, testInfo, "providers-390-he-dark");

    const rows = list.locator("li[data-sort-id]");
    await touchDrag(page, handles.nth(2), rows.nth(0), () =>
      shot(page, testInfo, "providers-390-he-dark-mid-drag"),
    );
    await expect.poll(() => savedOrder(page)).toEqual(["Team", "Work", "Home"]);
    expect(saves).toBe(1);
    await expect(list.getByTestId("provider-priority").first()).toContainText("1");
  });

  test("scrolls the page when a finger swipes a row away from its handle", async ({ page }) => {
    await setUp(page);
    const list = await openProviders(page);
    const rows = list.locator("li[data-sort-id]");
    await rows.nth(2).scrollIntoViewIfNeeded();
    const before = await scrollTopAround(list);
    // An upward swipe on the last row's body, away from its handle.
    await touchDrag(page, rows.nth(2).locator("[data-row-target]"), rows.nth(0));
    await expect.poll(() => scrollTopAround(list)).toBeGreaterThan(before);
    expect(await savedOrder(page)).toEqual(LABELS);
    expect(saves).toBe(0);
  });

  test("providers in English light", async ({ page }, testInfo) => {
    await setUp(page, { locale: "en", appearance: "light" });
    const list = await openProviders(page);
    await list.scrollIntoViewIfNeeded();
    await shot(page, testInfo, "providers-390-en-light");
  });

  test("model fallbacks and the sidebar", async ({ page }, testInfo) => {
    await setUp(page, { locale: "en", appearance: "light" });
    await rpc(page, "bots/create", { name: "Scout", description: "", notifyOnFinish: true });
    await rpc(page, "bots/create", { name: "Writer", description: "", notifyOnFinish: true });
    // A main model with two fallbacks, as the Models page lists them.
    await page.route("**/rpc/models/role", async (route) => {
      const body = route.request().postDataJSON() as { json: { role: string } };
      if (body.json.role !== "main") return route.continue();
      await route.fulfill({
        json: {
          json: {
            primary: { provider: "anthropic", modelId: "claude-opus-5-5" },
            backups: [
              { provider: "anthropic", modelId: "claude-sonnet-5-5" },
              { provider: "openai", modelId: "gpt-6-sol" },
            ],
          },
        },
      });
    });
    const url = new URL(page.url());
    url.searchParams.set("settings", "models");
    await page.goto(url.toString());
    const main = page.getByTestId("model-role-main");
    await expect(main.locator("[data-sort-handle]")).toHaveCount(3);
    await main.scrollIntoViewIfNeeded();
    await shot(page, testInfo, "model-fallbacks-390");

    await page.goto("/app");
    await page.waitForURL(/\/app\/[^/]+$/);
    await page.getByRole("button", { name: "Open navigation" }).click();
    const sidebar = page.getByTestId("bots-sidebar");
    await expect(sidebar).toContainText("Writer");
    const bot = (name: string) =>
      sidebar.locator("[data-roster-bot-id]").filter({ hasText: name }).first();
    // Hold to pick the bot up, then drag it.
    const cdp = await page.context().newCDPSession(page);
    const from = await center(bot("Writer"));
    const to = await center(bot("Chief"));
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    await page.waitForTimeout(350);
    for (let step = 1; step <= 10; step += 1)
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: from.x, y: from.y + ((to.y - from.y) * step) / 10 }],
      });
    await expect(sidebar.locator("[data-roster-lifted]")).toHaveCount(1);
    // The lifted bot rides above the finger, so the row it will land on shows its highlight.
    await expect(bot("Chief")).toHaveAttribute("data-roster-drop", "true");
    await shot(page, testInfo, "sidebar-390-mid-drag");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
    await expect(sidebar.locator("[data-roster-lifted]")).toHaveCount(0);
    const order = () =>
      sidebar
        .locator("[data-roster-bot-id]")
        .allInnerTexts()
        .then((texts) => texts.map((text) => text.trim().split(/\s+/)[0]));
    await expect.poll(order).toEqual(["Writer", "Chief", "Scout"]);
    await shot(page, testInfo, "sidebar-390");
    // The order is saved, not only shown.
    await page.reload();
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect.poll(order).toEqual(["Writer", "Chief", "Scout"]);
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("drags a provider row with the mouse", async ({ page }, testInfo) => {
    await setUp(page, { locale: "en", appearance: "dark" });
    const list = await openProviders(page);
    const rows = list.locator("li[data-sort-id]");
    await shot(page, testInfo, "providers-1280-dark-rest");
    const from = await center(rows.nth(0).locator("[data-row-target]"));
    const to = await center(rows.nth(2));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 10, { steps: 2 });
    await page.mouse.move(to.x, to.y + 10, { steps: 10 });
    await expect(rows.nth(0)).toHaveAttribute("data-sorting", "true");
    await shot(page, testInfo, "providers-1280-dark-mid-drag");
    await page.mouse.up();
    await expect.poll(() => savedOrder(page)).toEqual(["Home", "Team", "Work"]);
    expect(saves).toBe(1);
    // The drop did not also open the dragged connection.
    await expect(page.getByTestId("model-connection")).toHaveCount(0);
    await shot(page, testInfo, "providers-1280-dark-after-drop");
  });

  test("sorts from the keyboard and offers Move up in the menu", async ({ page }) => {
    await setUp(page, { locale: "en", appearance: "light" });
    const list = await openProviders(page);
    const handle = list.getByRole("button", { name: /^Drag to reorder .*Home/ });
    await handle.focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowUp");
    await expect(page.getByTestId("sortable-announcement").first()).toHaveText(
      "Moved to position 1 of 3",
    );
    await page.keyboard.press("Space");
    await expect.poll(() => savedOrder(page)).toEqual(["Home", "Work", "Team"]);
    await expect(list.getByRole("button", { name: /^Drag to reorder .*Home/ })).toBeFocused();
    await list.getByRole("button", { name: /Team.* options$/ }).click();
    await page.getByRole("menuitem", { name: "Move up" }).click();
    await expect.poll(() => savedOrder(page)).toEqual(["Home", "Team", "Work"]);
  });
});
