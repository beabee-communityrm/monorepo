import type { StackUpArgs } from '../types/index.ts';
import { defaultLocalFile, readStackEnv, writeStackEnv } from '../utils/env.ts';
import { INTEGRATIONS, parseIntegrations } from '../utils/integrations.ts';
import { setKeycloakPasswords } from '../utils/keycloak.ts';
import { compose } from '../utils/run.ts';
import { applyScenario, getScenarioLogins } from '../utils/seed.ts';
import {
  ADMIN_PASSWORD,
  findFreePorts,
  getAdminEmail,
  getBlockPorts,
  getStackLocation,
  getStackSummary,
} from '../utils/stack.ts';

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

  await backendCli(
    'setup',
    'admin',
    '--firstname=Admin',
    `--lastname=${stack.name}`,
    `--email=${getAdminEmail(stack)}`,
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

  if (integrations.includes('zitadel')) {
    // Registers the stack's login callback; the hosted instance can't reach
    // the stack's mail server
    await backendCli('setup', 'integrations', 'idp', '--skip-email');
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

  if (integrations.includes('keycloak')) {
    // Seeded contacts have no Keycloak user yet; Keycloak starts slowest
    await compose(stack, 'up', '--detach', '--wait', 'auth');
    await backendCli('user', 'provision');
    await setKeycloakPasswords(stack, [
      { email: getAdminEmail(stack), password: ADMIN_PASSWORD },
      ...(await getScenarioLogins(scenario)),
    ]);
  }

  console.log(`
Stack ${stack.name} is up

${getStackSummary(stack, integrations)}
  Scenario:    ${scenario}
`);
}
