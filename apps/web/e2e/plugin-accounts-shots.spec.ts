// Krypton fork, 2026-11-03: review screenshots of an installed app with one account, the Add
// account form, and two accounts (e2e/fixtures/plugin-accounts-shots.tsx). SHOTS_DIR=<folder>
// saves them.
import { expect, test } from "@playwright/test";

const dir = process.env.SHOTS_DIR;

for (const width of [375, 1280]) {
  for (const theme of ["light", "dark"] as const) {
    test(`stripe accounts ${width} ${theme} @nightly`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
      await page.goto(`/e2e/fixtures/plugin-accounts-shots.html?theme=${theme}&view=one`);
      const detail = page.getByTestId("plugin-detail");
      // The stored "for Grok Build" text reads in our wording.
      await expect(detail).not.toContainText("Grok");
      await expect(detail).toContainText("Stripe development plugin for Krypton");
      await expect(detail.getByRole("button", { name: "Add account" })).toBeVisible();
      if (dir) await page.screenshot({ path: `${dir}/one-${width}-${theme}.png` });

      await detail.getByRole("button", { name: "Add account" }).click();
      const form = page.getByTestId("add-account-form");
      await expect(form.getByLabel("Name this account")).toHaveValue("Account 2");
      if (dir) await page.screenshot({ path: `${dir}/form-${width}-${theme}.png` });

      await page.goto(`/e2e/fixtures/plugin-accounts-shots.html?theme=${theme}&view=two`);
      await expect(detail).toContainText("Main shop");
      await expect(detail).toContainText("Shop EU");
      await expect(detail.getByRole("button", { name: "Remove account" })).toHaveCount(2);
      await expect(detail.getByRole("button", { name: /Bots that use/ })).toHaveCount(2);
      await page.waitForLoadState("networkidle");
      if (dir) await page.screenshot({ path: `${dir}/two-${width}-${theme}.png`, fullPage: true });
    });
  }
}
