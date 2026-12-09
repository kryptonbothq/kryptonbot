// Added for the Krypton fork, November 2026: Continue with Google / Apple on sign-in and sign-up.
// The buttons follow the server's capabilities, and a click starts Better Auth's social sign-in
// for that provider. Screenshots go to SOCIAL_SHOTS_DIR when set.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

const SHOTS = process.env.SOCIAL_SHOTS_DIR;

async function stubAuth(page: Page, social: { google: boolean; apple: boolean }) {
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({
      json: {
        passwordAuth: true,
        sso: null,
        passwordReset: false,
        resetUrl: null,
        social,
      },
    }),
  );
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

for (const viewport of [
  { name: "desktop", width: 1280, height: 860 },
  { name: "mobile", width: 390, height: 844 },
]) {
  for (const scheme of ["light", "dark"] as const) {
    test(`sign-in and sign-up show Google and Apple (${viewport.name}, ${scheme})`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: scheme });
      await stubAuth(page, { google: true, apple: true });

      await page.goto("/sign-in");
      await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Continue with Apple" })).toBeVisible();
      await shot(page, `web-sign-in-${viewport.name}-${scheme}`);

      await page.goto("/sign-up");
      await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
      await shot(page, `web-sign-up-${viewport.name}-${scheme}`);
    });
  }
}

test("a provider click starts social sign-in for that provider", async ({ page }) => {
  await stubAuth(page, { google: true, apple: true });
  const bodies: Array<Record<string, unknown>> = [];
  await page.route("**/api/auth/sign-in/social", (route) => {
    bodies.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ json: { url: "about:blank", redirect: false } });
  });
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Continue with Apple" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]?.provider).toBe("apple");
});

test("no social buttons while the server reports them off", async ({ page }) => {
  await stubAuth(page, { google: false, apple: false });
  await page.goto("/sign-in");
  await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue with Apple" })).toHaveCount(0);
});
