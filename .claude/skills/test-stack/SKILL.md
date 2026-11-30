---
name: test-stack
description: Start the docker-compose.test.yml stack on :4002 and run tests or requests against it. Use when running apps/e2e-api-tests or apps/browser-tests, calling the local API with curl, or measuring a backend container's memory.
---

# Test stack

`apps/e2e-api-tests` (vitest) and `apps/browser-tests` (Playwright) run against a live stack on http://localhost:4002, seeded from `packages/test-utils/fixtures/*.sql`. CI's steps in `.github/actions/test-setup/action.yml` are authoritative; the steps below are the minimal local version.

## Start

1. `.env.test` is checked in; `.env` is git-ignored: copy `.env.example` → `.env` if missing and fill in your Stripe test values there: `BEABEE_STRIPE_PUBLICKEY` + `BEABEE_STRIPE_SECRETKEY`, and `BEABEE_STRIPE_MEMBERSHIPPRODUCTID` for seeding.
2. Run every compose command as `docker compose --env-file .env --env-file .env.test -f docker-compose.test.yml`. Second stack next to another (parallel worktrees): put its own `COMPOSE_PROJECT_NAME`, `ROUTER_PORT`, `DB_PORT`, `MAIL_PORT`, `BEABEE_MINIO_PORT_ADMIN`, `BEABEE_MINIO_PORT_CONSOLE` + `BEABEE_AUDIENCE` in git-ignored `.env.test.local`, add `--env-file .env.test.local` last, and point `packages/test-utils/fixtures/test-data.json` at that port without committing it.
3. `build api_app app_router` → `up -d db` → `run --rm --no-deps migration` → `up -d --no-deps api_app app_router`. Browser tests also need `frontend` and `webhook_app` in the `build` and `up` lists. Stripe tests (`yarn workspace @beabee/e2e-api-tests test:stripe`) need `webhook_app` built and `webhook_app` + `stripe_cli` up; API tests load the env files themselves.
4. Seed: pipe `packages/test-utils/fixtures/test-db-default.sql` into `exec -T api_app yarn backend-cli database import --danger`, then `test-db-custom.sql` with its `__stripeWebhookSecret__` / `__stripeProductId__` placeholders replaced by the output of `run --rm --no-deps stripe_cli listen --api-key "$BEABEE_STRIPE_SECRETKEY" --print-secret` and by `BEABEE_STRIPE_MEMBERSHIPPRODUCTID` from `.env` (same `sed` as the CI action). Restart the app services afterwards: they cache options at startup.

Done when http://localhost:4002 answers. Containers vanish on reboot while the db volume persists, so check before assuming the stack is up.

## Run

- Backend services, cron included, run your local build (`dist` mounts; their images build no code), so `yarn build` is enough. `frontend` and `app_router` run what is baked into their image: after a change, `build <service>` + `up -d <service>`.
- `curl` drops the `Domain=localhost` session cookie: pass it with `-H 'Cookie: …'`.

## Memory measurements

V8 sizes its heap from the container's memory limit. Measure with `docker run --memory=<limit from the helm chart's values.yaml>`; without a limit a backend container shows a ~310 MiB startup spike that production never has.
