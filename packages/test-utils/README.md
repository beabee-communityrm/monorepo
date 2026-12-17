# @beabee/test-utils

Shared data and helpers for the API tests (`apps/e2e-api-tests`) and the browser tests (`apps/browser-tests`).

| Export                          | Contents                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `@beabee/test-utils`            | API clients for the test admin and the `/dev` endpoints, callout component builders |
| `@beabee/test-utils/database`   | `createDataSource`, `stackDatabaseUrl` and the core entities                        |
| `@beabee/test-utils/migrations` | core's migrations, apart from `database` as Playwright can't load them              |
| `@beabee/test-utils/seed`       | `createSeeder` with the factories, and the scenarios                                |
| `@beabee/test-utils/stripe`     | the Stripe factories and test clock helpers                                         |
| `@beabee/test-utils/personas`   | the seeded contacts with their logins                                               |
| `@beabee/test-utils/test-data`  | the test stack's API and fixed input values                                         |

## Test data

- **All test data comes from the factories.** A scenario writes the data a stack starts with (`yarn dev-cli seed apply --scenario test`); a test that needs more creates it with the same factories and deletes it through the API afterwards, as the app's deletion also removes what the test added through the API. The API client never sets data up, except for what Stripe holds (see below).
- **Seeded personas are read-only.** A test that changes a contact creates its own.
- **Every call to the beabee API goes through `@beabee/client`**, so the tests are type-checked against the API. The `/dev` endpoints, for app state held in memory such as the rate limiter or the test newsletter provider, go through `createDevClient()`. A raw request is only for what the clients can't express:
  - input outside the client's types on purpose, such as a foreign `resetUrl`
  - a login whose session must stay separate, in a Playwright browser context or as a second session of one contact: the client keeps one cookie store per process
  - requests from other services, such as signed Stripe webhooks

`createSeeder(db)` binds the factories to a connection: `seed.contact(...)`, `seed.callout(...)`, `seed.calloutResponse(...)`, `seed.payment(...)`, `seed.notice(...)`, `seed.content(id, data)` (each field where the API stores it), `seed.options({...})`, `seed.email(...)`, and `seed.db` for rows without a factory. `createSeeder(db, stack)` also writes to the stack's storage: `seed.image(...)` stores an SVG image in its MinIO and returns the path content and callouts refer to. `seed apply` passes the stack; tests don't need it.

`@beabee/test-utils/stripe` creates contributors whose contribution Stripe holds: `createStripeContributor(ctx, options)` writes the contact with a Stripe customer on a test clock, then starts the contribution through the API as the join form does, since only the app knows how it sets up a subscription. A contribution that started in the past starts its clock there, and the clock's advance to now makes the payments since; one that was cancelled is cancelled at that time on the clock. The context brings a test mode Stripe client from `createStripe(key)`, an admin API client, a seeder, the clocks' name, and `onCleanup`, called with how to remove each thing created: tests pass `onTestFinished`.

A scenario lists its personas and writes its data in `apply`, which gets a seeder bound to the seed transaction; register it in `src/seed/scenarios/index.ts`. Dates are relative to when it is applied, and every row has a fixed ID, so applying it again updates the same rows. The `test` scenario holds only what the tests read, and changes only when a test needs it. A scenario's `stripe` step creates its Stripe contributors on a stack with Stripe, after `apply` and the restart; `seed.stack.stripe` tells `apply` to leave those personas to it.
