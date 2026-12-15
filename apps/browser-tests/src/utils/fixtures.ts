import { test as base, expect, type Page } from "@playwright/test";
import {
  createAdminClient,
  createDevClient,
  type DevClient,
} from "@beabee/test-utils";
import {
  type Contact,
  createDataSource,
  stackDatabaseUrl,
} from "@beabee/test-utils/database";
import {
  type ContactFactoryOptions,
  createSeeder,
  type Seeder,
} from "@beabee/test-utils/seed";
import { api } from "@beabee/test-utils/test-data";

export const admin = createAdminClient();

/** The test stack's `/dev` endpoints, e.g. to clear the rate limits, as the
 * tests log in more often from one address than the login limit allows */
export const dev: DevClient = createDevClient();

/** Waits for the form to settle, as it's built twice on load and anything
 * filled in before the second build is lost */
export async function waitForForm(page: Page) {
  await page.waitForFunction(() => {
    const builtAt = (window as unknown as { formBuiltAt?: number }).formBuiltAt;
    return builtAt !== undefined && performance.now() - builtAt > 1000;
  });
}

export const test = base.extend<
  {
    newFrontend: void;
    formBuilds: void;
    /** The factories, deleting the contacts and callouts they create after
     * the test */
    seed: Seeder;
    /** Creates a member and logs the browser in as them */
    logInAsNewContact: (options?: ContactFactoryOptions) => Promise<Contact>;
  },
  {
    /** The factories, writing to the test stack's database */
    workerSeed: Seeder;
  }
>({
  workerSeed: [
    async ({}, use) => {
      const dataSource = createDataSource(stackDatabaseUrl(process.env));
      await dataSource.initialize();
      await use(createSeeder(dataSource.manager));
      await dataSource.destroy();
    },
    { scope: "worker" },
  ],

  newFrontend: [
    async ({ context, baseURL }, use) => {
      await context.addCookies([
        { name: "beabee_frontend", value: "new", url: baseURL! },
      ]);
      await use();
    },
    { auto: true },
  ],

  // Records when the form was last built, for waitForForm
  formBuilds: [
    async ({ context }, use) => {
      await context.addInitScript(() => {
        new MutationObserver(() => {
          if (document.querySelector(".formio-form")) {
            (window as unknown as { formBuiltAt: number }).formBuiltAt =
              performance.now();
          }
        }).observe(document, { childList: true, subtree: true });
      });
      await use();
    },
    { auto: true },
  ],

  seed: async ({ workerSeed }, use) => {
    const calloutSlugs: string[] = [];
    const contactIds: string[] = [];

    await use({
      ...workerSeed,
      callout: async (options) => {
        const callout = await workerSeed.callout(options);
        calloutSlugs.push(callout.slug);
        return callout;
      },
      contact: async (options) => {
        const contact = await workerSeed.contact(options);
        contactIds.push(contact.id);
        return contact;
      },
    });

    for (const slug of calloutSlugs) {
      await admin.callout.delete(slug);
    }
    for (const id of contactIds) {
      await admin.contact.delete(id);
    }
  },

  logInAsNewContact: async ({ context, seed }, use) => {
    await use(async (options) => {
      const password = "testCONTACT123!";
      const contact = await seed.contact({
        password,
        roles: [{ type: "member" }],
        ...options,
      });

      if (options?.newsletter) {
        // The test newsletter provider holds its contacts in memory
        await dev.syncNewsletterContact(contact.id);
      }

      // Through the browser, so it holds the session cookie
      await dev.clearRateLimits();
      const login = await context.request.post(`${api.path}/auth/login`, {
        data: { email: contact.email, password },
      });
      expect(login.ok(), "Logged in").toBeTruthy();

      return contact;
    });
  },
});

export { expect };
