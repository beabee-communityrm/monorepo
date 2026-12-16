import type { StackUpArgs } from '../types/index.ts';
import { removeProviderObjects } from '../utils/cleanup.ts';
import { defaultLocalFile, readStackEnv, writeStackEnv } from '../utils/env.ts';
import { INTEGRATIONS, parseIntegrations } from '../utils/integrations.ts';
import { compose } from '../utils/run.ts';
import { applyScenario, getScenarioPersonas } from '../utils/seed.ts';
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
  // With the integrations of the last run, which created the objects
  if (fresh && env && !(await removeProviderObjects(stack, env, false))) {
    return;
  }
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

  const ctx = {
    stack,
    env: (await readStackEnv(stack.root)) ?? {},
    backendCli,
  };
  for (const name of integrations) {
    await INTEGRATIONS[name].setup?.(ctx);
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

  const personas = await getScenarioPersonas(stack, scenario);
  const seeded = {
    logins: [
      { email: getAdminEmail(stack), password: ADMIN_PASSWORD },
      ...personas,
    ],
    personaIds: personas.map(({ id }) => id),
  };
  for (const name of integrations) {
    await INTEGRATIONS[name].seeded?.(ctx, seeded);
  }

  console.log(`
Stack ${stack.name} is up

${getStackSummary(stack, integrations)}
  Scenario:    ${scenario}
`);
}
