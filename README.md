# Beabee Monorepo

Welcome to the official Beabee Monorepo! This repository houses the most important components of the Beabee project, including the backend API, frontend application, and shared libraries.

## Project Structure

The Beabee Monorepo is organized into the following directories:

- `apps/`

  - `frontend/`: Contains the code for the frontend application. See [Frontend README](apps/frontend/README.md) for more information.
  - `backend/`: Contains the code for the backend API. See [Backend README](apps/backend/README.md) for more information.
  - `backend-cli/`: Command line interface for managing Beabee backend operations. See [Backend CLI README](apps/backend-cli/README.md) for more information.
  - `router/`: Contains the code for the new frontend router. See [Router README](apps/router/README.md) for more information.

- `packages/`
  - `common/`: Contains shared code and utilities used by both the frontend and backend. See [Common Package README](packages/common/README.md) for more information.
  - `core/`: Contains shared core functionality used by the backend. See [Core Package README](packages/core/README.md) for more information.

## Development Setup

> ⚠️⚠️⚠️ **WARNING** ⚠️⚠️⚠️
>
> If you want to deploy beabee on a server refer to
> [beabee/beabee-deploy](https://github.com/beabee-communityrm/beabee-deploy/)
> instead. The instructions below are for running beabee locally for development

To get started with local development, follow these steps:

### Prerequisites

You need the following tools installed on your machine:

- Docker >= 19.03.8
- Docker Compose >= 2
- Node.js >= 24
- Yarn >= 1.22.22 (automatically uses the Yarn version from the repo)

### Initial Setup

1. Install the dependencies and build the project. The backend containers run this build:

   ```bash
   yarn install
   yarn build
   ```

2. Put the settings all your checkouts share, such as your test keys, in `~/.config/beabee/env.local`. Anything it doesn't set comes from `.env.example`, see the [Environment Variables Documentation](docs/environment-variables.md).

3. Start the checkout's stack:

   ```bash
   yarn dev-cli stack up
   ```

   It writes `.env`, starts the services, which runs the migrations, and creates a superadmin. It then prints the URLs and the superadmin's login. Each checkout, worktrees included, gets its own stack at `http://<checkout>.localhost:<port>`, so stacks side by side keep separate sessions in one browser.

   Running it again keeps the data; `--fresh` starts from an empty database. Compose builds the images it doesn't have yet; after changing the frontends or the router, rebuild them with `docker compose up -d --build`. `yarn dev-cli stack down` stops the stack, `yarn dev-cli stack destroy` also removes its data.

   Integrations are set up separately, for Stripe see [Stripe setup (development)](docs/environment-variables.md#stripe-setup-development).

4. In the checkout you're working in, run the development mode to watch for changes on all packages:

   ```bash
   yarn dev
   ```

   The frontend's dev server runs at the `yarn dev` URL that `stack up` prints.

5. Happy coding!

### Visual Studio Code Workspace

If you want to use Visual Studio Code as your code editor, you can use the provided `.vscode/beabee.code-workspace` file to open the project in a workspace. This will allow you to have a single, unified view of the project, including all the necessary settings and extensions:

```bash
code .vscode/beabee.code-workspace
```

#### Access Points:

`yarn dev-cli stack up` prints the stack's URLs, all on `http://<checkout>.localhost` with the checkout's own ports:

- **Frontend development**: the Vite dev server with HMR, while `yarn dev` runs
- **App**: the router, serving the frontends' images and the backend (production-like)
- **Emails**: MailDev, which catches every email the stack sends

> **Recommended**: Use the Vite development server for frontend development to get hot module replacement and modern development features.

For detailed port configuration and environment variable setup, see the [Environment Variables Documentation](docs/environment-variables.md).

### Docker Compose

The `docker-compose.yml` file defines several services, including:

- `db`: PostgreSQL database
- `mail`: MailDev for email testing
- `api_app`: API application
- `webhook_app`: Webhook handling and legacy application
- `cron_app`: Cron job service
- `minio`: MinIO object storage for uploads
- `frontend`: Frontend application
- `app_router`: Router for the frontend and backend
- `migration`: Runs the database migrations on startup
- `stripe_cli`: Stripe CLI forwarding webhooks to `webhook_app` (profile `stripe`)
- `auth`: Keycloak identity provider for testing OIDC login (profile `keycloak`)

Services with a profile only start when it is enabled: `yarn dev-cli stack up --integrations stripe` enables `stripe`, others go at the top of `~/.config/beabee/env.local`, e.g. `COMPOSE_PROFILES=keycloak`, or `docker compose --profile keycloak up -d`.

The frontend service is configured to use the `BEABEE_AUDIENCE` environment variable for API requests.

For more detailed information about each service and its configuration, please refer to the `docker-compose.yml` file in the root directory.

### Development Mode

The `yarn dev` command starts the development mode for all packages in the monorepo. Here's what happens when you run this command:

#### Root Project

The root `yarn dev` command runs the dev scripts for all workspaces in parallel:

```bash
yarn workspaces foreach -v -W -p -i run dev
```

#### Backend

For the backend, `yarn dev` is an alias for `yarn dev:api`, which does the following:

1. Builds the project
2. Restarts the Docker Compose services
3. Runs three concurrent processes:
   - Watches for TypeScript changes and rebuilds
   - Watches for asset changes
   - Streams logs from the Docker containers

#### Frontend

The frontend's `yarn dev` command starts the Vite development server:

```bash
vite
```

This provides hot module replacement (HMR) for rapid development.

#### Common Package

For the common package, `yarn dev` is an alias for `yarn watch`, which runs an esbuild watch process producing a flat ESM `dist/`. Workspace consumers don't need a build at all — they resolve `@beabee/beabee-common` to `./src/index.ts` directly. The dist is only needed for npm publish and for the `test:esm` Node smoke test.

#### Core Package

The core package's `yarn dev` command runs a TypeScript watch process:

```bash
tsc-watch --noClear -p tsconfig.build.json
```

This continuously compiles TypeScript files as they change.

By running `yarn dev` in the root of the project, you start development processes for all these packages simultaneously, allowing you to work on different parts of the project with live reloading and quick feedback.

## TypeScript Configuration

The Beabee Monorepo uses a sophisticated TypeScript configuration system with shared configurations provided by the [`@beabee/tsconfig`](packages/tsconfig/README.md) package. This ensures proper type checking and module resolution across all packages in the monorepo.

For detailed information about TypeScript configurations, including:

- Available configurations (server, frontend, vanilla)
- Dual tsconfig structure
- TypeScript references
- Guidelines for new packages

Please refer to the [TypeScript Configuration Documentation](packages/tsconfig/README.md).

### Other Developer Tools

Check and upgrade all dependencies:

```bash
yarn upgrade
```

Publish new versions of the library packages on NPM:

```bash
yarn publish:latest # or yarn publish:next
```

Cut a new release (bumps versions, tags, and creates a GitHub release with auto-generated notes; the npm publish workflow is then triggered by the release event):

```bash
yarn release        # stable, marked latest on GitHub
yarn release:rc     # pre-release, npm dist-tag next
yarn release:beta   # pre-release, npm dist-tag next
yarn release:dry    # preview without changing anything
```

`release-it` needs a `GITHUB_TOKEN` with `repo` scope in the environment to create the GitHub release. If you use the GitHub CLI, the simplest way is:

```bash
export GITHUB_TOKEN=$(gh auth token)
```

See the [Release Workflow Documentation](docs/release-workflow.md) for the full pipeline, how release notes are generated, and how to edit them for larger releases.

Run the format command on all packages to format the code:

```bash
yarn format
```

### More Documentation

- [Environment Variables Guide](docs/environment-variables.md) - Setup and workflow guide
- [Payment System](docs/payment/README.md) - Payment architecture and workflows
- [Salesforce Integration](docs/salesforce-integration.md) - Contact mirror and newsletter provider, field contract and backfilling
- [Release Workflow](docs/release-workflow.md) - How releases and npm publishes work
- [CI and Deployment](docs/ci.md) - Merge queue, required checks and how images get deployed

For environment variable reference, see the `.env.example` files.

Documentation is currently limited. For more detailed guidance and documentation, please contact us directly.

## Translation Status

<a href="https://hosted.weblate.org/engage/beabee/">
<img src="https://hosted.weblate.org/widget/beabee/platform/open-graph.png" alt="translation status" />
</a>

## Contact Us

We're always excited to connect with our community, hear feedback, and answer any questions you might have! If you're interested in learning more about Beabee or have any questions, please feel free to reach out:

- **Issues**: [GitHub Issues](https://github.com/beabee-communityrm/monorepo/issues)
- **Email**: [tech@beabee.io](mailto:tech@beabee.io)

Your input is invaluable to us as we continue to grow and improve Beabee. Don't hesitate to get in touch!

## 🤝 Advertising

This project is tested with [BrowserStack](https://www.browserstack.com). As an open-source project, we have the privilege of using BrowserStack services for free, in exchange for acknowledging their support in our repository. BrowserStack is a comprehensive cloud web and mobile testing platform, enabling developers to test their websites and mobile applications across various browsers, operating systems, and real mobile devices.

## License

The Beabee Project is licensed under the [AGPL-3.0](./LICENSE) license.
