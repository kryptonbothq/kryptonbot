import { expect, test } from "@playwright/test";
import { captureScreenshot } from "./helpers/helpers";

const viewports = [
  { name: "phone-375", width: 375, height: 812 },
  { name: "desktop-1280", width: 1280, height: 800 },
];

test("video artifacts play inline in the chat", async ({ page }, testInfo) => {
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`/e2e/fixtures/inline-video.html?theme=${theme}`);
      const card = page.getByTestId("inline-video");
      const play = card.getByRole("button", { name: "Play iced-matcha-6s.webm" });
      await expect(play).toBeEnabled({ timeout: 15_000 });
      // The poster is the decoded first frame, not a blank box.
      await expect
        .poll(() => card.locator("video").evaluate((video: HTMLVideoElement) => video.readyState))
        .toBeGreaterThanOrEqual(2);
      await expect(card).toContainText("0:06");
      await expect(page.locator("body")).toHaveJSProperty("scrollWidth", viewport.width);
      const box = await card.boundingBox();
      // A 9:16 clip narrows to the 400px height cap instead of letterboxing a 320px card.
      expect(box!.height).toBeLessThanOrEqual(401);
      expect(box!.width / box!.height).toBeCloseTo(9 / 16, 2);
      await captureScreenshot(page, testInfo, `poster-${theme}-${viewport.name}`);
    }
  }

  const card = page.getByTestId("inline-video");
  await card.getByRole("button", { name: "Play iced-matcha-6s.webm" }).focus();
  await page.keyboard.press("Enter");
  const video = card.locator("video");
  await expect(video).toHaveAttribute("controls", "");
  await expect(video).toBeFocused();
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(0.3);
  await captureScreenshot(page, testInfo, "playing-dark-desktop-1280");

  await card.getByRole("button", { name: "Preview iced-matcha-6s.webm" }).click();
  const dialog = page.getByRole("dialog", { name: "iced-matcha-6s.webm" });
  await expect(dialog.locator("video[controls]")).toBeVisible();
  expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(true);
  await captureScreenshot(page, testInfo, "expanded-dark-desktop-1280");
});
