import { CalloutAccess, CalloutResponseMode } from "@beabee/beabee-common";
import { textfield } from "@beabee/test-utils";
import type { CalloutSlideFactoryOptions } from "@beabee/test-utils/seed";
import { cardInfo } from "@beabee/test-utils/test-data";

import { adminAuthFile } from "../setup/auth-states";
import { getResponses } from "../utils/callout-response";
import { test, expect, admin, waitForForm } from "../utils/fixtures";
import { expectMatomoCommand, getMatomoCommands } from "../utils/matomo";

const uniqueEmail = () => `matomo-${Date.now()}@example.com`;

const slides: CalloutSlideFactoryOptions[] = [
  { id: "slide1", components: [textfield("first", "First question")] },
  { id: "slide2", components: [textfield("second", "Second question")] },
];

test.describe("Join form", () => {
  test("Continue and Pay send the choice made", async ({ page }) => {
    await page.goto("/join");
    await page.getByRole("radio", { name: "Monthly" }).click();
    await page.getByRole("radio", { name: /^\D*10\.\d+/ }).click();
    await page.getByRole("textbox", { name: "Email" }).fill(uniqueEmail());
    await page.getByRole("button", { name: "card" }).click();
    await page.getByRole("button", { name: /contribute/i }).click();

    await expectMatomoCommand(page, ["trackEvent", "Join", "Continue", "monthly", 10]);
    await expectMatomoCommand(page, ["trackEvent", "Join", "Chosen method", "s_card"]);

    await page.locator('input[name="firstName"]').fill("Matomo");
    await page.locator('input[name="lastName"]').fill("Test");
    const stripeFrame = page
      .locator('iframe[src*="stripe.com"]')
      .first()
      .contentFrame();
    await stripeFrame.locator("#payment-numberInput").fill(cardInfo.number);
    await stripeFrame.locator("#payment-expiryInput").fill(cardInfo.validUntil);
    await stripeFrame.locator("#payment-cvcInput").fill(cardInfo.cvv);
    await stripeFrame.locator("#payment-countryInput").selectOption("DE");
    await page.getByRole("button", { name: /continue/i }).click();

    await expectMatomoCommand(page, ["trackEvent", "Join", "Pay"]);
  });

  test("Continue without a contribution", async ({ page }) => {
    await page.route("**/api/1.0/content/join", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), showNoContribution: true },
      });
    });
    await page.goto("/join");
    await page.getByText("I don't want to contribute right now").click();
    await page.getByRole("textbox", { name: "Email" }).fill(uniqueEmail());
    await page.locator('form button[type="submit"]').click();

    await expectMatomoCommand(page, [
      "trackEvent",
      "Join",
      "Continue",
      "no contribution",
    ]);
  });
});

test("CrowdNewsroom slide buttons and submit", async ({
  page,
  seed,
}) => {
  const { slug } = await seed.callout({
    access: CalloutAccess.Anonymous,
    responseMode: CalloutResponseMode.Multiple,
    slides,
  });

  await page.goto(`/crowdnewsroom/${slug}/respond`);
  await waitForForm(page);

  await page.getByRole("button", { name: "Next" }).click();
  await expectMatomoCommand(page, [
    "trackEvent",
    "CrowdNewsroom",
    "Next slide",
    `${slug} slide 1`,
  ]);

  await page.getByRole("button", { name: "Back" }).click();
  await expectMatomoCommand(page, [
    "trackEvent",
    "CrowdNewsroom",
    "Previous slide",
    `${slug} slide 2`,
  ]);

  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Submit" }).click();
  await expectMatomoCommand(page, ["trackEvent", "CrowdNewsroom", "Submit", slug]);
  await expect(page).toHaveURL(new RegExp(`/crowdnewsroom/${slug}/thanks`));
});

test.describe("as an admin", () => {
  test.use({ storageState: adminAuthFile });

  test("Editing a response sends no events", async ({ page, seed }) => {
    const { slug } = await seed.callout({
      access: CalloutAccess.Anonymous,
      responseMode: CalloutResponseMode.Multiple,
      slides,
    });
    await admin.callout.createResponse(slug, {
      answers: { slide1: { first: "One" }, slide2: { second: "Two" } },
    });
    const [response] = await getResponses(slug);

    await page.goto(`/admin/crowdnewsroom/view/${slug}/responses/${response.id}`);
    await page.getByRole("button", { name: "Edit" }).click();
    await waitForForm(page);
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByRole("textbox", { name: "First question" })).toBeVisible();

    const commands = await getMatomoCommands(page);
    expect(commands.filter(([method]) => method === "trackEvent")).toEqual([]);
  });
});
