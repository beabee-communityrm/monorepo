# @beabee/test-utils

Shared data and helpers for the API tests (`apps/e2e-api-tests`) and the browser tests (`apps/browser-tests`).

| Export                         | Contents                                                     |
| ------------------------------ | ------------------------------------------------------------ |
| `@beabee/test-utils`           | API client for the test admin, callout component builders    |
| `@beabee/test-utils/database`  | `createDataSource`, `stackDatabaseUrl` and the core entities |
| `@beabee/test-utils/seed`      | `createSeeder` with the factories, and the scenarios         |
| `@beabee/test-utils/personas`  | the seeded contacts with their logins                        |
| `@beabee/test-utils/test-data` | API path and fixed test values                               |

## Test data

- **All test data comes from the factories.** A scenario writes the data a stack starts with (`yarn dev-cli seed apply --scenario test`); a test that needs more creates it with the same factories and removes it afterwards. The API client never sets data up.
- **Seeded personas are read-only.** A test that changes a contact creates its own.
- **Every call to the beabee API goes through `@beabee/client`**, so the tests are type-checked against the API. A raw request is only for what the client can't express:
  - `/dev` endpoints for app state held in memory, such as clearing the rate limiter
  - input outside the client's types on purpose, such as a foreign `resetUrl`
  - a login whose session cookie must land in a Playwright browser context
  - requests from other services, such as signed Stripe webhooks

`createSeeder(db)` binds the factories to a connection: `seed.contact(...)`, `seed.callout(...)`, `seed.payment(...)`, and `seed.db` for rows without a factory.

A scenario lists its personas and writes its data in `apply`, which gets a seeder bound to the seed transaction; register it in `src/seed/scenarios/index.ts`. Dates are relative to when it is applied, and every row has a fixed ID, so applying it again updates the same rows. The `test` scenario holds only what the tests read, and changes only when a test needs it.
