import { CalloutAccess, CalloutResponseMode } from "@beabee/beabee-common";

import { adminAuthFile, nonAdminAuthFile } from "../setup/auth-states";
import { test, expect } from "../utils/fixtures";
import { expectMatomoCommand, getTrackedUrls } from "../utils/matomo";

test("A page view carries the page's URL and title", async ({
  page,
  baseURL,
}) => {
  await page.goto("/join");

  await expectMatomoCommand(page, ["setCustomUrl", new URL("/join", baseURL).href]);
  await expectMatomoCommand(page, ["setDocumentTitle", "Join"]);
  await expectMatomoCommand(page, ["trackPageView"]);
});

test.describe("Pages that send no page view", () => {
  test.describe("as an admin", () => {
    test.use({ storageState: adminAuthFile });

    test("Admin pages", async ({ page }) => {
      await page.goto("/admin");
      await page.waitForURL(/\/admin/);
      await expectMatomoCommand(page, ["setSiteId", "1"]);
      await page.waitForLoadState("networkidle");

      expect(await getTrackedUrls(page)).toEqual([]);
    });
  });

  test.describe("as a member", () => {
    test.use({ storageState: nonAdminAuthFile });

    test("The / redirect", async ({ page, baseURL }) => {
      await page.goto("/");
      await page.waitForURL(/\/profile/);
      await expectMatomoCommand(page, [
        "setCustomUrl",
        new URL("/profile", baseURL).href,
      ]);

      expect(await getTrackedUrls(page)).toEqual([
        new URL("/profile", baseURL).href,
      ]);
    });

    test("A change to the query only", async ({ page, baseURL }) => {
      const accountUrl = new URL("/profile/account", baseURL).href;
      await page.goto("/profile/account");
      await expectMatomoCommand(page, ["setCustomUrl", accountUrl]);

      await page.getByRole("tab", { name: "Security" }).click();
      await page.waitForURL(/tab=security/);
      await page.waitForLoadState("networkidle");

      expect(await getTrackedUrls(page)).toEqual([accountUrl]);
    });
  });
});

test.describe("URLs sent to Matomo", () => {
  test("A secret ID in an email link is replaced by the route pattern", async ({
    page,
    baseURL,
  }) => {
    await page.goto("/auth/reset-password/00000000-0000-4000-8000-000000000000");

    await expectMatomoCommand(page, [
      "setCustomUrl",
      new URL("/auth/reset-password/:id", baseURL).href,
    ]);
  });

  test("Payment return values are dropped from the query", async ({
    page,
    baseURL,
  }) => {
    await page.goto(
      "/join/complete?setup_intent=seti_test&setup_intent_client_secret=seti_test_secret_abc&redirect_status=succeeded",
    );

    await expectMatomoCommand(page, [
      "setCustomUrl",
      new URL("/join/complete", baseURL).href,
    ]);
  });

  test("Campaign parameters are kept, others dropped", async ({
    page,
    baseURL,
  }) => {
    await page.goto("/join?mtm_campaign=autumn&utm_source=newsletter&foo=bar");

    await expectMatomoCommand(page, [
      "setCustomUrl",
      new URL("/join?mtm_campaign=autumn&utm_source=newsletter", baseURL).href,
    ]);
  });

  test("A CrowdNewsroom keeps its slug", async ({
    page,
    baseURL,
    createCallout,
  }) => {
    const slug = await createCallout({
      access: CalloutAccess.Anonymous,
      responseMode: CalloutResponseMode.Multiple,
    });
    await page.goto(`/crowdnewsroom/${slug}`);

    await expectMatomoCommand(page, [
      "setCustomUrl",
      new URL(`/crowdnewsroom/${slug}`, baseURL).href,
    ]);
  });
});
