# Environment Variables Guide

## Overview

This guide explains how to work with environment variables in the Beabee project. It focuses on workflows, setup procedures, and troubleshooting.

## Documentation Structure

Environment variable documentation is organized by location and purpose:

### Primary Documentation (TypeScript Files)

- **Backend Variables**: `packages/core/src/config/config.ts` - Comprehensive JSDoc comments with types, defaults, and validation
- **Frontend Variables**: `apps/frontend/src/env.ts` - Frontend-specific variables with detailed documentation
- **Test Variables**: `packages/test-utils/vitest/env.ts` - Test environment configuration

### Quick Reference (Example Files)

- **`.env.example`** - Simplified overview with required/optional indicators
- **`packages/test-utils/env.local`** - Settings of the test stacks

### This Guide

Focuses on workflows, setup procedures, and best practices.

When adding or updating environment variables:

1. Update the relevant TypeScript file with full documentation
2. Update the corresponding `.env.example` file with a brief description
3. Update this guide only if workflows change

## Environment Files

| File   | Purpose                                                  | Git Status   | Example File   |
| ------ | -------------------------------------------------------- | ------------ | -------------- |
| `.env` | The checkout's stack, written by `yarn dev-cli stack up` | `.gitignore` | `.env.example` |

All environment files are excluded from version control (`.gitignore`) to prevent sensitive data from being committed. Instead, example files with the `.example` suffix are checked into the repository.

## Initial Setup

### Your settings: `~/.config/beabee/env.local`

`yarn dev-cli stack up` writes `.env` on every run, so don't edit it. It takes `.env.example`, overrides it with your own settings from `~/.config/beabee/env.local`, and then sets what keeps each checkout's stack apart: `COMPOSE_PROJECT_NAME`, the ports, `BEABEE_AUDIENCE`, `BEABEE_COOKIE_DOMAIN` and `BEABEE_TRUSTEDORIGINS`. It refuses to overwrite a `.env` it didn't write.

`env.local` holds the settings all your checkouts share, such as your keys:

```bash
# Settings for every stack
BEABEE_DEFAULT_FRONTEND=new

[stripe]
BEABEE_STRIPE_PUBLICKEY=pk_test_...
BEABEE_STRIPE_SECRETKEY=sk_test_...

[maptiler]
BEABEE_MAPTILER_KEY=your_maptiler_api_key
```

An integration such as MapTiler or SendGrid has its own `[name]` section, which only reaches `.env` when it is enabled with `yarn dev-cli stack up --integrations maptiler,sendgrid`; see `apps/dev-cli/README.md` for the list.

> ⚠️ **Important**: Use test keys for development, never production keys in local environment.

### Stripe setup (development)

Follow these exact steps to obtain the Stripe values and make the local webhook work:

1. Get API keys in Stripe Dashboard (Test mode):
   - Go to Developers → API keys and copy the Publishable key (`pk_test_…`) and Secret key (`sk_test_…`).
   - Screenshot for reference:

     ![Stripe API keys](./assets/stripe-keys.png)

2. Get the Membership Product ID:
   - Go to Product catalogue → open your “Membership” product → copy the Product ID (`prod_…`). All your stacks share this product.
   - Screenshot for reference:

     ![Stripe product ID](./assets/stripe-membership.png)

3. Get the webhook signing secret of the Stripe CLI. Stripe only accepts public URLs for webhook endpoints, so the stack's Stripe CLI forwards your account's test events instead. Its secret stays the same for your account:

   ```bash
   docker run --rm stripe/stripe-cli listen --api-key sk_test_... --print-secret
   ```

4. Put them in the `[stripe]` section of your `env.local`:

   ```bash
   [stripe]
   BEABEE_STRIPE_PUBLICKEY=pk_test_...
   BEABEE_STRIPE_SECRETKEY=sk_test_...
   BEABEE_STRIPE_MEMBERSHIPPRODUCTID=prod_...
   BEABEE_STRIPE_WEBHOOKSECRET=whsec_...
   ```

5. Start the stack with Stripe:

   ```bash
   yarn dev-cli stack up --integrations stripe
   ```

   This starts the Stripe CLI and stores the webhook secret and the membership product. If the webhook service answers Stripe events with 400 "No signatures found matching the expected signature for payload", the secret has changed: get it again with step 3.

## Environment File Details

### `.env` - Main Development Environment

**Purpose**: Primary configuration for local development with Docker Compose.

**Key Features**:

- Core application settings
- Database configuration
- Payment provider credentials
- Email and newsletter settings
- File storage configuration
- Frontend development settings

**Usage**: Automatically loaded by Docker Compose and development tools.

**Ports and URLs**: a new stack gets the first block of free ports from 20000 and keeps it in its `.env`. It runs at `http://<checkout>.localhost:<ROUTER_PORT>`, so stacks side by side keep separate sessions in one browser. `stack up` prints the URLs.

### Test stacks

The API and browser tests run against a stack with the settings in [`packages/test-utils/env.local`](../packages/test-utils/env.local) and the test data in `packages/test-utils/fixtures`. They read the stack's URLs and ports from `.env`. [`.github/actions/test-setup`](../.github/actions/test-setup/action.yml) sets one up in CI:

```bash
yarn dev-cli stack up --env-local packages/test-utils/env.local
cat packages/test-utils/fixtures/test-db-default.sql \
  | docker compose exec -T api_app yarn backend-cli database import --danger
cat packages/test-utils/fixtures/test-db-custom.sql \
  | docker compose exec -T api_app yarn backend-cli database import --danger
# Options imported as SQL take effect after a restart
docker compose restart
```

The Stripe tests also need `--integrations stripe`, with a copy of the file that has your `[stripe]` section added, and the placeholders `__stripeWebhookSecret__` and `__stripeProductId__` in `test-db-custom.sql` replaced by those values.

## Environment Variable Reference

### Primary Documentation Sources

Environment variables are comprehensively documented in the TypeScript source files:

1. **Backend Variables**: [`packages/core/src/config/config.ts`](../packages/core/src/config/config.ts)
   - Complete JSDoc documentation for each variable
   - Type definitions and validation rules
   - Default values and allowed options

2. **Frontend Variables**: [`apps/frontend/src/env.ts`](../apps/frontend/src/env.ts)
   - Frontend-specific environment variables
   - Usage examples and legacy fallbacks
   - Integration with build tools

3. **Test Variables**: [`/apps/e2e-api-tests/src/fixtures/api-test-info.json`](../apps/e2e-api-tests/src/fixtures/api-test-info.json)
   - Test user configuration
   - API key setup
   - Test environment specifics

### Quick Reference Files

For a simplified overview, see the example files:

1. **[`.env.example`](../.env.example)** - Main development environment
2. **[`packages/test-utils/env.local`](../packages/test-utils/env.local)** - Settings of the test stacks

### Variable Categories

Environment variables are organized into these main categories:

- **Core Application** - Secrets, authentication, logging
- **Network & Ports** - Service endpoints and port configuration
- **Security** - CORS, cookies, password policies
- **Localization** - Language and currency settings
- **Third-Party Services** - API keys and integration settings
- **Email & Newsletter** - Communication providers
- **Identity Provider** - IdP Provisioning (`BEABEE_IDP_PROVIDER`, see [OIDC login](./oidc-login/README.md))
- **Login** - OIDC Login (`BEABEE_LOGIN_PROVIDER`, `BEABEE_LOGIN_SETTINGS_*`, see [OIDC login](./oidc-login/README.md))
- **Website login** - Parent-domain login cookie (`BEABEE_SITELOGIN_*`, see [OIDC login](./oidc-login/README.md))
- **Payment Processing** - Stripe and GoCardless configuration
- **Database** - Connection strings
- **File Storage** - MinIO/S3 settings
- **Image Processing** - Optimization and format settings
- **Frontend** - Client-side specific variables
- **Feature Flags** - Experimental features and modes

## Development Workflows

### Local Development Setup

1. **Configure your keys** in `~/.config/beabee/env.local`:

   ```bash
   BEABEE_STRIPE_PUBLICKEY=pk_test_...
   BEABEE_STRIPE_SECRETKEY=sk_test_...
   # ... other required variables
   ```

2. **Start the checkout's stack**, and the dev servers in the checkout you're working in:
   ```bash
   yarn dev-cli stack up
   yarn dev
   ```

### MapTiler maps setup

Use MapTiler to power the public map in CrowdNewsroom.

1. **Create a MapTiler API key**
   - Sign up and create a key (limit to `localhost` for local dev if you want).
   - ![New dev key](./assets/maptiler-new-key.png)
   - ![MapTiler API keys](./assets/maptiler-keys.png)

2. **Add the key to `env.local` and restart**
   - Set `BEABEE_MAPTILER_KEY=...` in the `[maptiler]` section of `~/.config/beabee/env.local` and apply changes:
     ```bash
     yarn dev-cli stack up --integrations maptiler
     ```

3. **Copy a vector style URL**
   - In MapTiler → Maps, pick a style and copy the “Use vector style” JSON URL (contains `style.json?key=...`).
   - ![Vector style URL](./assets/maptiler-map-url.png)

4. **Configure your CrowdNewsroom**
   - Edit or create a CrowdNewsroom → tab `Response display` → set to public → enable “Enable map view of public responses”. Paste the URL into “Map style URL”.
   - ![CrowdNewsroom map settings](./assets/crowdnewsroom-maptiler-url.png)

5. **Verify**
   - Open `/map` on the public URL, e.g. `http://<checkout>.localhost:<VITE_DEV_SERVER_PORT>/crowdnewsroom/<slug>/map`.
   - ![Map rendering in CrowdNewsroom](./assets/crowdnewsroom-maptiler-map.png)

### Testing

Unit tests need no stack: `yarn test`. For the API and browser tests, see [Test stacks](#test-stacks).

## Security Considerations

### Sensitive Data

Never commit the following to version control:

- API keys and secrets
- Database credentials
- Webhook secrets
- Production URLs

### Environment Separation

- Use `.env.example` files as templates
- Keep production secrets separate from development
- Use test credentials for development
- Validate environment variables on startup

### Access Control

- Limit access to production environment files
- Use environment-specific service accounts
- Rotate secrets regularly
- Monitor for leaked credentials

## Troubleshooting

### Common Issues

1. **Missing environment variables**: Check that all required variables are set and not empty
2. **Port conflicts**: Ensure configured ports are available
3. **Database connection**: Verify database URL format and credentials
4. **Payment provider errors**: Confirm API keys and webhook secrets are correct

### Validation

The application validates environment variables on startup. Check logs for specific validation errors:

```bash
# Check backend logs
docker compose logs api_app

# Check specific validation errors
docker compose exec api_app yarn backend-cli user list  # Tests database connection
```

### Environment Loading

Debug environment loading issues:

```bash
# Check which environment files are loaded
echo $NODE_ENV

# Verify specific variables
docker compose exec api_app env | grep BEABEE_
```

## Best Practices

### Development

- Use consistent naming conventions
- Document new environment variables
- Provide sensible defaults where possible
- Validate environment variables early in application startup

### Production

- Use environment-specific secrets management
- Implement proper secret rotation
- Monitor environment variable usage
- Keep environment documentation updated

### Team Collaboration

- Keep `.env.example` files updated
- Document required vs. optional variables
- Provide setup instructions for new team members
- Use clear variable names and descriptions
