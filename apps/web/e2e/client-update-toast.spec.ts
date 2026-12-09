import { expect, test } from "@playwright/test";

const shots = "../../shots";

for (const { name, query } of [
  { name: "update-toast-light", query: "" },
  { name: "update-toast-dark", query: "?theme=dark" },
  { name: "update-toast-he", query: "?locale=he" },
  { name: "update-toast-unsaved-work", query: "?attachments=1" },
]) {
  test(`shows the new-version toast (${name})`, async ({ page }) => {
    await page.route("**/build-id", (route) =>
      route.fulfill({ body: "20261028100000\n", contentType: "text/plain" }),
    );
    await page.setViewportSize({ width: 1100, height: 640 });
    await page.goto(`/e2e/fixtures/client-update.html${query}`);
    const toast = page.locator('[role="status"]').filter({ has: page.getByRole("button") });
    await expect(toast).toBeVisible();
    // Non-blocking: typing continues while the toast is up.
    await page.getByRole("textbox").click();
    await page.keyboard.type(" and more");
    await expect(page.getByRole("textbox")).toHaveValue(/and more$/);
    if (name === "update-toast-unsaved-work") {
      await toast.getByRole("button").first().click();
      await expect(toast.getByRole("button", { name: "Reload anyway" })).toBeVisible();
    }
    await page.screenshot({ path: `${shots}/${name}.png` });
  });
}
