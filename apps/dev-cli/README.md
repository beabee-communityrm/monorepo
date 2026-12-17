# @beabee/dev-cli

Development CLI for Beabee monorepo - provides common development tasks and utilities.

## Installation

The CLI is available as a workspace package:

```bash
# From the repository root
yarn dev-cli <command>

# From any workspace
yarn workspace @beabee/dev-cli start <command>
```

## Commands

### `stack up`, `stack stop`, `stack destroy`, `stack info`, `stack url`

Run this checkout's stack. Each checkout, worktrees included, gets its own stack named after its directory, at `http://<name>.localhost:<port>`.

`stack up` is a thin layer over Docker Compose, so a change to `docker-compose.yml` needs no change here. It lists no services and works around nothing in the Compose file: an optional service gets a Compose profile there. Building stays with the developer. A setup step it runs must be safe to repeat in the command itself, as backend-cli's `user create` skips an existing email, rather than checked from here.

```bash
yarn dev-cli stack up [--fresh] [--integrations maptiler,sendgrid] [--env-local <file>] [--scenario dev|test|none] [--from-source | --from-dump <file>]
yarn dev-cli stack stop
yarn dev-cli stack destroy
yarn dev-cli stack info
yarn dev-cli stack url [--vite]
```

`stack up`:

1. Writes `.env`: `.env.example`, overridden by `~/.config/beabee/env.local`, overridden by the enabled integrations' fixed settings and the stack's ports and URLs. A new stack takes the first block of 10 free ports from 20000; later runs keep the ports in `.env`. It refuses to overwrite a `.env` it didn't write
2. Runs `docker compose up -d`, which starts the services without a profile and those of the enabled integrations' profiles, and runs the migrations
3. Sets up the stack with backend-cli: creates the superadmin `<name>+admin@test.beabee.io` with the password `BeabeeAdmin1!` unless it exists, runs the enabled integrations' setup and sets the join form's payment methods to theirs. Then it prints the URLs

`--from-source` replaces the stack's data with the database in `SOURCE_DATABASE_URL`, exported as `source export` does and loaded without a file; `--from-dump` loads a dump that `source export` wrote. Loading empties the stack's database, runs the migrations the dump's source has run, inserts the rows, then runs the remaining migrations on them, so the checkout must have all of the source's migrations (`source check` tells). A row with a column the schema lacks stops the load. Then the stack restarts and is set up as usual. A loaded stack takes no scenario and no integrations, so its contacts reach no provider: pass `--integrations none` if earlier runs enabled some. Its contacts have no passwords, so the superadmin is the way in, and uploaded images and files stay in the source's storage, so their links are broken.

```bash
SOURCE_DATABASE_URL=postgres://… yarn dev-cli stack up --from-source --integrations none
```

`--integrations` enables integrations, comma-separated, or `none`; later runs without it keep the last selection (`STACK_INTEGRATIONS` in `.env`). Each integration has its own section in `env.local`, so integrations that share a key, such as an API key, keep their own values:

```bash
# Settings for every stack
BEABEE_STRIPE_SECRETKEY=sk_test_...

[sendgrid]
BEABEE_EMAIL_SETTINGS_APIKEY=SG...

[maptiler]
BEABEE_MAPTILER_KEY=...

[mailchimp]
BEABEE_NEWSLETTER_SETTINGS_APIKEY=...
BEABEE_NEWSLETTER_SETTINGS_DATACENTER=us1
BEABEE_NEWSLETTER_SETTINGS_LISTID=...

[zitadel]
BEABEE_IDP_SETTINGS_URL=https://...
BEABEE_IDP_SETTINGS_PAT=...
BEABEE_LOGIN_SETTINGS_ISSUER=https://...
BEABEE_LOGIN_SETTINGS_CLIENTID=...
```

A section only reaches `.env` when its integration is enabled; otherwise the stack keeps `.env.example`'s local defaults. Some integrations also get fixed settings:

| Integration             | Always set                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maptiler`              |                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `captchafox`            |                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `gocardless`            | sandbox, GoCardless direct debit in the join form. Webhooks need a public URL, so none arrive locally                                                                                                                                                                                                                                                                                                                                                                         |
| `mailchimp`             | Mailchimp as the newsletter provider, on your own audience: the stack's newsletter groups are the audience's interests. Its webhook needs a public URL, so changes made in Mailchimp don't reach the stack. Mailchimp refuses an address that was added and removed several times in a short while ("has signed up to a lot of lists very recently"): after repeated `stack up --fresh`, the newsletter upload fails and `stack up` stops there, with the stack up and seeded |
| `salesforce-sync`       | Salesforce contact sync, against the sandbox: `BEABEE_CONTACTSYNC_SETTINGS_*`                                                                                                                                                                                                                                                                                                                                                                                                 |
| `salesforce-newsletter` | Salesforce as the newsletter provider, against the sandbox: the same credentials as `BEABEE_NEWSLETTER_SETTINGS_*`. Excludes `mailchimp`, which sets the newsletter provider too                                                                                                                                                                                                                                                                                              |
| `keycloak`              | the `keycloak` profile with the bundled Keycloak at `auth.<name>.localhost`, provisioning and OIDC login. After the scenario, it provisions the stack's contacts and gives the superadmin and the personas their passwords in Keycloak. See `docs/oidc-local-development.md`                                                                                                                                                                                                  |
| `zitadel`               | provisioning and OIDC login with your own Zitadel dev instance from its section; setup registers the stack's login callback in the instance, replacing the last stack's, and leaves the instance's email settings alone. Personas get no accounts there. Excludes `keycloak`                                                                                                                                                                                                  |
| `sendgrid`              | SendGrid as the email provider, in test mode: emails are validated, not delivered                                                                                                                                                                                                                                                                                                                                                                                             |
| `stripe`                | the `stripe` profile with `stripe_cli`; setup stores the listener's webhook secret `BEABEE_STRIPE_WEBHOOKSECRET` and the membership product `BEABEE_STRIPE_MEMBERSHIPPRODUCTID` from its section, so stacks share one product; card, SEPA, BACS and PayPal in the join form. Each listener also receives the events of other stacks on the same Stripe account                                                                                                                |

`--env-local` reads the settings from another file, such as the test stacks' `packages/test-utils/env.local`.

`--scenario` writes a scenario to the database once the stack is set up, as `seed apply` does: `dev` unless given, `none` for no data. `dev` resets its rows on every run, so changes made by hand to them don't survive a `stack up`.

`--fresh` removes the stack's data first. `stack stop` stops the stack and keeps its data and containers, so no other stack takes its ports in the meantime; `stack destroy` also removes its data and its `.env`, so the next `stack up` starts over with new ports and no integrations. `stack info` prints the URLs and login that `stack up` ends with. `stack url` prints the stack's URL, or with `--vite` the `yarn dev` server's, for scripts that open it.

With integrations, `stack up` brings the seeded contacts into the providers through the backend's sync commands: every contact into Keycloak or Zitadel (`user provision`), with the stack's passwords for the superadmin and the personas, every contact into the Salesforce contact sync (`sync contact-sync-service push`), and the subscribed and pending ones into the newsletter provider (`sync newsletter-service reconcile --fix new-contacts`). `stack destroy`, `stack up --fresh` and a load first delete what the stack created in the enabled integrations' accounts, after listing it and asking for the stack's name (`--yes` skips the question): the Stripe test clocks named `beabee <name>`, and the stack's contacts in the newsletter provider (archived in Mailchimp, as a permanently deleted address can't be added again), the Salesforce contact sync and Zitadel, which `sync remove-contacts` removes in the stack's backend, contacts made by hand included.

Building is up to you: the backend containers run your `yarn build`, and Compose builds the images it doesn't have yet (`docker compose up -d --build` rebuilds them). `yarn dev` isn't started either: file watching in every checkout is too heavy, so run it in the one you're working in. Optional services start with their Compose profile: an integration enables its own, others need it at the top of `env.local`, e.g. `COMPOSE_PROFILES=keycloak`. A service keeps running after its integration is disabled, until `stack stop`.

### `seed apply`, `seed list`

Write test data to this checkout's stack. A scenario is a named set of data from `@beabee/test-utils`, written through the core entities in one transaction; its personas are contacts with fixed IDs and logins.

```bash
yarn dev-cli seed apply --scenario test
yarn dev-cli seed list [--json] [--markdown]
```

`seed apply` connects through the database port in `.env`, so the stack must be up. Applying a scenario again updates the same rows. The stack restarts afterwards, as its services read options and content only when they start. On a stack with the `stripe` integration, the scenario's Stripe contributors are then created through the API, each on a Stripe test clock named `beabee <stack>`: a minute or two the first time, while Stripe makes their past payments. Applying again keeps the ones that exist. `seed list` prints the scenarios with their personas' logins.

| Scenario | For                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test`   | the data the API and browser tests read; changes only when a test needs it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `dev`    | working by hand: a login for each state of the home page's contribution card (`<name>+dev-<state>@test.beabee.io` / `BeabeeDev1!`, see `seed list`; each stack's contacts have their own emails and IDs, so stacks sharing a provider account don't share its records; with `stripe`, the card contributors are real Stripe subscriptions and `dev-sepa` pays by SEPA Direct Debit, which needs the default currency EUR), more contacts, open and ended callouts with responses and images, notices, an intro message, the organisation named after the stack with a generated logo (its favicon tells stacks apart), sharing details, a welcome email, and the join flow's background, newsletter and print opt-ins and survey. Grows freely; tests never read it |

### `source check`, `source export`

Read another beabee database, such as a production instance through a port-forward to its read replica. The connection comes from `SOURCE_DATABASE_URL`, which the developer provides; every transaction is read-only.

```bash
SOURCE_DATABASE_URL=postgres://… yarn dev-cli source check
```

`source check` prints the source's last migration, whether this checkout has all of its migrations (its data can only load into a checkout that does), and the row count of each table.

`source export` writes the source to an anonymised dump, by default `exports/<database>-<time>.ndjson.gz`:

```bash
SOURCE_DATABASE_URL=postgres://… yarn dev-cli source export [--file dump.ndjson.gz] [--keep <table>[.<column>]]…
```

The dump is NDJSON, gzipped when the file name ends in `.gz`: a header line with the format version, the export time, the migrations the source has run and what was kept, then one `{"table": …, "row": {…}}` line per row, tables in foreign key order. It is read from one snapshot, so rows are consistent across tables. Inspect it with `zcat dump.ndjson.gz | jq`.

Each column is exported through its rule in `src/utils/anonymise/rules.ts`, written per entity so that `yarn check` catches a misspelt column. Equal values get equal replacements within a dump, so IDs and references stay consistent; the replacements can't be traced back. A column without a rule stops the export, so a new column needs one before its data can be exported; foreign key columns and tables marked `keepTable` need none. Some tables, such as `api_key` and `session`, and options holding credentials are never exported.

`--keep` exports a table or a single column as it is, for reproducing a bug that needs the real values; the dump's header lists what was kept. Free text and callout answers can identify people even when the contacts are anonymised, so keep as little as possible and share dumps only as personal data.

### `generate-index`

Automatically generates index.ts files that export all TypeScript files in specified directories.

```bash
yarn dev-cli generate-index -p <directories...>
```

**Options:**

- `-p, --paths` (required): Directories where index files should be generated
- `--ext, --extension`: File extension for imports (`js`, `ts`, `none`). Default: `js`
- `-b, --baseDir`: Base directory to resolve paths from. Default: current directory

**Examples:**

```bash
# Generate index files for multiple directories
yarn dev-cli generate-index -p ./src/types ./src/utils ./src/api

# Use TypeScript extensions in imports
yarn dev-cli generate-index -p ./src/components --ext ts

# Generate for packages from monorepo root
yarn dev-cli generate-index -p packages/common/src/types packages/common/src/utils

# Specify base directory
yarn dev-cli generate-index -p ./src/types ./src/api --baseDir packages/client
```

### `generate-class-index`

Generate an index file with explicit class imports plus an aggregated array export. Used to replace glob-based class loading (e.g. TypeORM entities/migrations) under ESM.

```bash
yarn dev-cli generate-class-index --src <dir> --out <file> --export-name <name>
```

See `yarn dev-cli generate-class-index --help` for all options.

## Technical Details

- Node runs the TypeScript sources by stripping their types, without a build. Only erasable syntax works: no enums, namespaces or constructor parameter properties
- All operations are async for better performance
- Generates sorted exports for consistent output

## Extending the CLI

To add new commands:

1. Create types in `src/types/your-command.ts`
2. Create action logic in `src/actions/your-command.ts`
3. Create command definition in `src/commands/your-command.ts`, with the handler's `argv` typed as `ArgumentsCamelCase<YourCommandArgs>`
4. Export from respective index files
5. Add command to `src/index.ts`

## Development

```bash
# Type checking
yarn workspace @beabee/dev-cli run check

# Format code
yarn workspace @beabee/dev-cli run format
```

## License

This project is part of Beabee and follows its licensing terms.
