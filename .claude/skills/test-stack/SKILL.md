---
name: test-stack
description: Start the checkout's test stack with dev-cli stack up and run tests or requests against it. Use when running apps/e2e-api-tests or apps/browser-tests, calling the local API with curl, or measuring a backend container's memory.
---

# Test stack

`apps/e2e-api-tests` (vitest) and `apps/browser-tests` (Playwright) run against the checkout's stack, seeded from `packages/test-utils/fixtures/*.sql`; they read its URL and ports from `.env`. `.github/actions/test-setup/action.yml` is authoritative.

## Start

1. `yarn build` first: backend services run the local `dist`.
2. `yarn dev-cli stack up --env-local packages/test-utils/env.local`. Stripe tests: a copy of that file with the `[stripe]` section from `~/.config/beabee/env.local` appended, plus `--integrations stripe`.
3. Seed: pipe `test-db-default.sql`, then `test-db-custom.sql` into `docker compose exec -T api_app yarn backend-cli database import --danger`. For Stripe, replace `__stripeWebhookSecret__` / `__stripeProductId__` in `test-db-custom.sql` with the `[stripe]` values first (same `sed` as the CI action).
4. `docker compose restart`: options imported as SQL skip the reload.

Done when the `App:` URL that `stack up` printed answers. A stack with your own data is overwritten by the seed: `stack destroy` it first or use another checkout.

## Run

- `yarn workspace @beabee/e2e-api-tests test` | `test:stripe` | `yarn workspace @beabee/browser-tests test`
- `frontend` and `app_router` run what is baked into their image: after a change, `docker compose build <service>` + `up -d <service>`.
- `curl` drops the `Domain=<checkout>.localhost` session cookie: pass it with `-H 'Cookie: …'`.
- `webhook_app` answers Stripe events with 400 "No signatures found matching the expected signature for payload" → `BEABEE_STRIPE_WEBHOOKSECRET` in `[stripe]` isn't the listener's: get it with `docker run --rm stripe/stripe-cli listen --api-key <secret key> --print-secret`, then seed again.

## Memory measurements

V8 sizes its heap from the container's memory limit. Measure with `docker run --memory=<limit from the helm chart's values.yaml>`; without a limit a backend container shows a ~310 MiB startup spike that production never has.
