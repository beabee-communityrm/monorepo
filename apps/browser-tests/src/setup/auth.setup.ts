import { test as setup, expect, type Page } from "@playwright/test";
import { member, superadmin } from "@beabee/test-utils/personas";

import { clearRateLimits } from "../utils/fixtures";
import { nonAdminAuthFile, adminAuthFile, visitorAuthFile } from "./auth-states";

/** Answers the Matomo consent banner, so it doesn't cover what tests click */
async function answerMatomoConsent(page: Page) {
  await page.evaluate(() => localStorage.setItem("matomo-consent", "declined"));
}

setup("answer the Matomo consent banner as a visitor", async ({ page }) => {
  await page.goto("/auth/login");
  await answerMatomoConsent(page);
  await page.context().storageState({ path: visitorAuthFile });
});

setup("authenticate as non-admin user", async ({ page }) => {
  await clearRateLimits(page.request);
  await page.goto("/auth/login");
  await page.locator('input[name="email"]').fill(member.email);
  await page.locator('input[name="password"]').fill(member.password);

  await expect(
    page.getByRole("button", { name: /log ?in/i }),
    "Login button enabled",
  ).toBeEnabled();
  await page.getByRole("button", { name: /log ?in/i }).click();

  await page.waitForURL(/\/profile/);
  await answerMatomoConsent(page);
  await page.context().storageState({ path: nonAdminAuthFile });
});

setup("authenticate as admin", async ({ page }) => {
  await clearRateLimits(page.request);
  await page.goto("/auth/login");
  await page.locator('input[name="email"]').fill(superadmin.email);
  await page.locator('input[name="password"]').fill(superadmin.password);

  await expect(
    page.getByRole("button", { name: /log ?in/i }),
    "Login button enabled",
  ).toBeEnabled();
  await page.getByRole("button", { name: /log ?in/i }).click();

  await page.waitForURL(/\/admin/);
  await answerMatomoConsent(page);
  await page.context().storageState({ path: adminAuthFile });
});
