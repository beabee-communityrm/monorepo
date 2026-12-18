import { test, expect } from "@playwright/test";
import { cardInfo, oneTimeSignUp } from "@beabee/test-utils/test-data";
import { dev } from "../utils/fixtures";

const firstName: string = oneTimeSignUp.firstName;
const lastName: string = oneTimeSignUp.lastName;
const testPw: string = oneTimeSignUp.password;
const contributionAmount = oneTimeSignUp.contributionAmount;
let contributionDate: string;

// A retry signs up as someone new: an earlier attempt may have got as far as
// creating its contact
function getUniqueEmailAddress(browserName: string, retry: number): string {
  return `${firstName}${lastName}_${browserName}_${retry}${oneTimeSignUp.email}`;
}

test.beforeAll(async () => {
  contributionDate = new Date().toLocaleString("en-US", {
    month: "long",
    year: "numeric",
  });
});

test("Join Flow", async ({ page, browserName }, testInfo) => {
  let confirmationLink: string | null;
  const emailAddress = getUniqueEmailAddress(browserName, testInfo.retry);

  await test.step("One-time payment", async () => {
    await page.goto("/join");

    // Locate payment form fields and fill them
    await page.getByRole("radio", { name: "One-time" }).click();
    await page
      .getByRole("radio", {
        name: new RegExp(`\\D*${contributionAmount}\\.\\d+`),
      })
      .click();

    await page.getByRole("textbox", { name: "Email" }).fill(emailAddress);
    await page.getByRole("button", { name: "card" }).click();

    await expect(
      page.getByRole("button", { name: /contribute/i }),
      "Contribute button enabled",
    ).toBeEnabled(); // If the form was filled correctly, button should be enabled

    // Proceed to payment page
    await page.getByRole("button", { name: /contribute/i }).click();

    await page.locator('input[name="firstName"]').fill(firstName);
    await page.locator('input[name="lastName"]').fill(lastName);

    const stripeFrame = await page
      .locator('iframe[src*="stripe.com"]')
      .first()
      .contentFrame();

    await stripeFrame.locator("#payment-numberInput").fill(cardInfo.number);
    await stripeFrame.locator("#payment-expiryInput").fill(cardInfo.validUntil);
    await stripeFrame.locator("#payment-cvcInput").fill(cardInfo.cvv);

    await stripeFrame.locator("#payment-countryInput").selectOption("DE");

    await expect(
      page.getByRole("button", { name: /continue/i }),
      "Continue button enabled",
    ).toBeEnabled();
    // Tests that run alongside sign up from the same address
    await dev.clearRateLimits();
    await page.getByRole("button", { name: /continue/i }).click();

    // The signup is sent with the card's confirmation token and taken at once
    await page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        /\/signup\/?$/.test(new URL(response.url()).pathname) &&
        response.status() === 204,
      { timeout: 30000 },
    );
  });

  await test.step("Confirmation email", async () => {
    await page.goto(`http://localhost:${process.env.MAIL_PORT || 4025}/`);

    // Check that the page does not say 'no emails'
    await expect(
      page.getByText("No emails"),
      "Inbox not empty",
    ).not.toBeVisible();

    await page
      .getByTestId("email-list-item")
      .filter({
        hasText: "Do you want to setup an account?",
      })
      .first()
      .click();

    const setupAccountLink = page
      .locator("iframe")
      .first()
      .contentFrame()
      .getByRole("link", { name: "Setup account" });

    await expect(setupAccountLink, "Setup link visible").toBeVisible();

    confirmationLink = await setupAccountLink.getAttribute("href");
  });

  await test.step("Set password", async () => {
    expect(confirmationLink, "Setup link is non-empty").not.toBeNull();
    await dev.clearRateLimits();
    await page.goto(confirmationLink!);

    // Set password
    await page.locator('input[name="password"]').fill(testPw);

    // Continue
    await expect(
      page.getByRole("button", { name: /continue/i }),
      "Set password enabled",
    ).toBeEnabled();
    await page.getByRole("button", { name: /continue/i }).click();

    // Uncomment for survey page
    // await page.waitForURL('/join/survey');
    // await page.getByRole('button', { name: 'Skip' }).click(); // Skip survey for now

    // When survey is disabled, user is taken to their profile directly
    await page.waitForURL(/\/profile/);
  });

  await test.step("Check contribution", async () => {
    await dev.clearRateLimits();
    await page.goto("/auth/login");
    await page.locator('input[name="email"]').fill(emailAddress);
    await page.locator('input[name="password"]').fill(testPw);

    await expect(
      page.getByRole("button", { name: /log ?in/i }),
      "Login button enabled",
    ).toBeEnabled();
    await page.getByRole("button", { name: /log ?in/i }).click();

    await page.waitForURL(/\/profile/);
    console.log("Login successful");

    await page.getByRole("link", { name: /contribution/i }).click();
    await page.waitForURL("/profile/contribution");

    await expect(
      page.getByRole("heading", { name: "Payment history" }),
      "Payment history visible",
    ).toBeVisible();

    // Locate row with one-time contribution
    const targetRow = page
      .locator("tr")
      .filter({ hasText: contributionDate })
      .filter({ hasText: new RegExp(`\\D*${contributionAmount}\\.\\d+`) })
      .filter({ hasText: "one-time" });

    // Assert that the row is visible
    await expect(targetRow, "Payment date and amount visible").toBeVisible();
  });
});
