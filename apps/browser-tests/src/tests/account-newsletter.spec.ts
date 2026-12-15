import { NewsletterStatus } from "@beabee/beabee-common";
import { newsletterGroups } from "@beabee/test-utils/test-data";

import { expect, test } from "../utils/fixtures";

// Groups provided by the test newsletter provider
const { kombucha: KOMBUCHA, tea: TEA } = newsletterGroups;

test("Manage newsletter subscriptions", async ({ page, logInAsNewContact }) => {
  await logInAsNewContact({
    newsletter: {
      status: NewsletterStatus.Subscribed,
      groups: [KOMBUCHA.id, TEA.id],
    },
  });

  const unsubscribeButtons = page.getByRole("button", {
    name: /unsubscribe/i,
  });
  const groupLabel = (label: string) => page.getByText(label, { exact: true });

  await test.step("Groups are listed on the subscriptions tab", async () => {
    await page.goto("/profile/account");
    await page.getByRole("tab", { name: /subscriptions/i }).click();

    await expect(groupLabel(KOMBUCHA.label), "Kombucha listed").toBeVisible();
    await expect(groupLabel(TEA.label), "Tea listed").toBeVisible();
    await expect(unsubscribeButtons, "One button per group").toHaveCount(2);
  });

  await test.step("Unsubscribe from a single group", async () => {
    await groupLabel(TEA.label)
      .locator("..")
      .getByRole("button", { name: /unsubscribe/i })
      .click();

    await expect(
      page.getByRole("alert").getByText(/unsubscribed from tea/i),
      "Success notification visible",
    ).toBeVisible();
    await expect(groupLabel(TEA.label), "Tea removed").not.toBeVisible();
    await expect(groupLabel(KOMBUCHA.label), "Kombucha kept").toBeVisible();
    await expect(unsubscribeButtons).toHaveCount(1);
  });

  await test.step("Change persists after reload", async () => {
    await page.reload();
    await page.getByRole("tab", { name: /subscriptions/i }).click();

    await expect(groupLabel(KOMBUCHA.label), "Kombucha kept").toBeVisible();
    await expect(groupLabel(TEA.label), "Tea still gone").not.toBeVisible();
  });

  await test.step("Failed unsubscribe keeps the group", async () => {
    await page.route("**/api/1.0/contact/me/newsletter-groups/*", (route) =>
      route.request().method() === "DELETE" ? route.abort() : route.continue(),
    );

    await unsubscribeButtons.click();

    await expect(
      page.getByRole("alert").getByText(/something went wrong/i),
      "Error notification visible",
    ).toBeVisible();
    await expect(groupLabel(KOMBUCHA.label), "Kombucha kept").toBeVisible();
    await expect(unsubscribeButtons).toHaveCount(1);
  });
});
