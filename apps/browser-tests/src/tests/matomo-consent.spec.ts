import type { Page } from "@playwright/test";

import { test, expect } from "../utils/fixtures";
import { expectMatomoCommand, getMatomoCommands } from "../utils/matomo";

// A first-time visitor, who hasn't answered the banner
test.use({ storageState: { cookies: [], origins: [] } });

const getBanner = (page: Page) =>
  page.getByRole("complementary", { name: "Cookie consent" });

const getStoredAnswer = (page: Page) =>
  page.evaluate(() => localStorage.getItem("matomo-consent"));

test("Declining keeps tracking cookieless", async ({ page }) => {
  await page.goto("/join");
  await getBanner(page).getByRole("button", { name: "Decline" }).click();

  await expect(getBanner(page)).toBeHidden();
  expect(await getStoredAnswer(page)).toBe("declined");
  await expectMatomoCommand(page, ["setSiteId", "1"]);
  expect(await getMatomoCommands(page)).not.toContainEqual([
    "setCookieConsentGiven",
  ]);
});

test("Accepting turns on cookies and the User ID", async ({
  page,
  logInAsNewContact,
}) => {
  const contact = await logInAsNewContact();
  await page.goto("/profile");
  await getBanner(page).getByRole("button", { name: "Accept" }).click();

  await expect(getBanner(page)).toBeHidden();
  expect(await getStoredAnswer(page)).toBe("given");
  await expectMatomoCommand(page, ["setCookieConsentGiven"]);
  await expectMatomoCommand(page, ["setUserId", contact.id]);
});

test("Cookie settings reopens the banner and keeps the answer until a new one", async ({
  page,
  logInAsNewContact,
}) => {
  await logInAsNewContact();
  await page.goto("/profile");
  await getBanner(page).getByRole("button", { name: "Accept" }).click();
  await expect(getBanner(page)).toBeHidden();

  await page.getByRole("button", { name: "Cookie settings" }).click();

  await expect(getBanner(page)).toBeFocused();
  expect(await getStoredAnswer(page)).toBe("given");

  await getBanner(page).getByRole("button", { name: "Decline" }).click();

  await expect(getBanner(page)).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Cookie settings" }),
  ).toBeFocused();
  expect(await getStoredAnswer(page)).toBe("declined");
  await expectMatomoCommand(page, ["forgetCookieConsentGiven"]);
  await expectMatomoCommand(page, ["resetUserId"]);
});
