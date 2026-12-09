// Krypton fork, October 2026: review screenshots of Settings > Text size over a chat
// (e2e/fixtures/text-size-shots.tsx) and the real Preferences row. SHOTS_DIR=<folder> saves them.
import { expect, test } from "@playwright/test";

const dir = process.env.SHOTS_DIR;

for (const width of [390, 1440]) {
  for (const size of ["default", "larger"] as const) {
    test(`chat at text size ${size} ${width} @nightly`, async ({ browser }) => {
      // 390 is a phone: touch, so bubbles drop the desktop gutter kept for hover actions.
      const phone = width < 768;
      const context = await browser.newContext({
        viewport: { width, height: phone ? 844 : 900 },
        hasTouch: phone,
        isMobile: phone,
      });
      const page = await context.newPage();
      await page.goto(`/e2e/fixtures/text-size-shots.html?size=${size}`);
      await expect(page.getByRole("table")).toBeVisible();
      await expect(page.getByTestId(`ui-text-size-${size}`)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      const rootPx = await page.evaluate(() =>
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      );
      expect(rootPx).toBe(size === "larger" ? 20 : 16);
      // No horizontal page scroll at any size; wide tables scroll inside their own box.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      if (dir) await page.screenshot({ path: `${dir}/chat-${size}-${width}.png` });
      await context.close();
    });
  }
}

test("Preferences > Text size applies at once @nightly", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/fixtures/settings-order-shots.html?view=general");
  const larger = page.getByTestId("ui-text-size-larger");
  await larger.click();
  await expect(larger).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("data-text-size", "larger");
  expect(await page.evaluate(() => localStorage.getItem("krypton.uiTextSize"))).toBe("larger");
  await larger.scrollIntoViewIfNeeded();
  if (dir) await page.screenshot({ path: `${dir}/settings-larger-1440.png` });
});
