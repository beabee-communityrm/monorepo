import type { StackUpArgs } from '../types/index.ts';
import { defaultLocalFile, readStackEnv, writeStackEnv } from '../utils/env.ts';
import { INTEGRATIONS, parseIntegrations } from '../utils/integrations.ts';
import { compose } from '../utils/run.ts';
import { applyScenario } from '../utils/seed.ts';
import {
  findFreePorts,
  getBlockPorts,
  getStackLocation,
} from '../utils/stack.ts';

// Meets the app's password rules, which the login form checks too
const ADMIN_PASSWORD = 'BeabeeAdmin1';

/** Bring the checkout's stack up, with its data from earlier runs */
export async function stackUp({
  fresh,
  integrations: list,
  envLocal = defaultLocalFile,
  scenario,
}: StackUpArgs): Promise<void> {
  const location = getStackLocation();
  const env = await readStackEnv(location.root);
  const ports = env?.ROUTER_PORT
    ? getBlockPorts(Number(env.ROUTER_PORT))
    : await findFreePorts();
  const stack = { ...location, ports };
  const integrations = parseIntegrations(list ?? env?.STACK_INTEGRATIONS ?? '');
  await writeStackEnv(stack, integrations, envLocal);

  if (fresh) {
    await compose(stack, 'down', '--volumes');
  }
  await compose(stack, 'up', '--detach');

  // Options set here reach the running services, which reload them
  const backendCli = (...args: string[]) =>
    compose(stack, 'run', '--rm', 'api_app', 'yarn', 'backend-cli', ...args);

  const adminEmail = `${stack.name}+admin@test.beabee.io`;
  await backendCli(
    'setup',
    'admin',
    '--firstname=Admin',
    `--lastname=${stack.name}`,
    `--email=${adminEmail}`,
    `--password=${ADMIN_PASSWORD}`,
    '--yes'
  );

  if (integrations.includes('stripe')) {
    const env = await readStackEnv(stack.root);
    await backendCli(
      'setup',
      'integrations',
      'stripe',
      '--danger',
      `--webhook-secret=${env?.BEABEE_STRIPE_WEBHOOKSECRET ?? ''}`,
      `--membership-product-id=${env?.BEABEE_STRIPE_MEMBERSHIPPRODUCTID ?? ''}`
    );
  }

  // Sets the join form's payment methods to the enabled integrations' only
  await backendCli(
    'setup',
    'payment-methods',
    '--paymentMethods',
    ...integrations.flatMap((name) => INTEGRATIONS[name].paymentMethods ?? [])
  );

  if (scenario !== 'none') {
    await applyScenario(stack, scenario);
  }

  const host = `http://${stack.name}.localhost`;
  console.log(`
Stack ${stack.name} is up

  App:         ${host}:${ports.ROUTER_PORT} (new frontend: ${host}:${ports.ROUTER_PORT}/?frontend=new)
  Superadmin:  ${adminEmail} / ${ADMIN_PASSWORD}
  Integrations: ${integrations.join(', ') || 'none'}
  Scenario:    ${scenario}
  Emails:      ${host}:${ports.MAIL_PORT}/index.html
  Database:    postgres://membership_system:membership_system@localhost:${ports.DB_PORT}/membership_system
  MinIO:       ${host}:${ports.BEABEE_MINIO_PORT_CONSOLE}
  yarn dev:    ${host}:${ports.VITE_DEV_SERVER_PORT}
`);
}
