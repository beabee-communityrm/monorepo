import type { StackUpArgs } from '../types/index.ts';
import { readStackEnv, writeStackEnv } from '../utils/env.ts';
import { INTEGRATIONS, parseIntegrations } from '../utils/integrations.ts';
import { compose, composeOutput } from '../utils/run.ts';
import {
  findFreePorts,
  getBlockPorts,
  getStackLocation,
} from '../utils/stack.ts';

const ADMIN_PASSWORD = 'beabee-admin';

/** Bring the checkout's stack up, with its data from earlier runs */
export async function stackUp({
  fresh,
  integrations: list,
}: StackUpArgs): Promise<void> {
  const location = getStackLocation();
  const env = await readStackEnv(location.root);
  const ports = env?.ROUTER_PORT
    ? getBlockPorts(Number(env.ROUTER_PORT))
    : await findFreePorts();
  const stack = { ...location, ports };
  const integrations = parseIntegrations(list ?? env?.STACK_INTEGRATIONS ?? '');
  await writeStackEnv(stack, integrations);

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
    const webhookSecret = await composeOutput(
      stack,
      'run',
      '--rm',
      '--no-deps',
      '-T',
      'stripe_cli',
      'listen',
      '--print-secret'
    );
    const productId = (await readStackEnv(stack.root))
      ?.BEABEE_STRIPE_MEMBERSHIPPRODUCTID;
    await backendCli(
      'setup',
      'integrations',
      'stripe',
      '--danger',
      `--webhook-secret=${webhookSecret.trim()}`,
      ...(productId ? [`--membership-product-id=${productId}`] : [])
    );
  }

  // Sets the join form's payment methods to the enabled integrations' only
  await backendCli(
    'setup',
    'payment-methods',
    '--paymentMethods',
    ...integrations.flatMap((name) => INTEGRATIONS[name].paymentMethods ?? [])
  );

  const host = `http://${stack.name}.localhost`;
  console.log(`
Stack ${stack.name} is up

  App:         ${host}:${ports.ROUTER_PORT} (new frontend: ${host}:${ports.ROUTER_PORT}/?frontend=new)
  Superadmin:  ${adminEmail} / ${ADMIN_PASSWORD}
  Integrations: ${integrations.join(', ') || 'none'}
  Emails:      ${host}:${ports.MAIL_PORT}/index.html
  Database:    postgres://membership_system:membership_system@localhost:${ports.DB_PORT}/membership_system
  MinIO:       ${host}:${ports.BEABEE_MINIO_PORT_CONSOLE}
  yarn dev:    ${host}:${ports.VITE_DEV_SERVER_PORT}
`);
}
