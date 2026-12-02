import { test } from "@playwright/test";

import { expectMatomoCommand } from "../utils/matomo";

// A first-time visitor, who hasn't answered the banner
test.use({ storageState: { cookies: [], origins: [] } });

test("Matomo tracks page views and asks for consent", async ({
  page,
  baseURL,
}) => {
  await page.goto("/join");
  await expectMatomoCommand(page, [
    "setCustomUrl",
    new URL("/join", baseURL).href,
  ]);
  await expectMatomoCommand(page, ["trackPageView"]);

  await page
    .getByRole("complementary", { name: "Cookie consent" })
    .getByRole("button", { name: "Accept" })
    .click();
  await expectMatomoCommand(page, ["setCookieConsentGiven"]);
});
