import { PassThrough, type Readable } from 'node:stream';

import type { StackUpArgs } from '../types/index.ts';
import { exportSource } from '../utils/anonymise/export.ts';
import { removeProviderObjects } from '../utils/cleanup.ts';
import { defaultLocalFile, readStackEnv, writeStackEnv } from '../utils/env.ts';
import { INTEGRATIONS, parseIntegrations } from '../utils/integrations.ts';
import { loadDump, readDumpFile } from '../utils/load.ts';
import { compose } from '../utils/run.ts';
import { applyScenario, getScenarioPersonas } from '../utils/seed.ts';
import { connectSource } from '../utils/source.ts';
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
  scenario: scenarioArg,
  fromSource,
  fromDump,
}: StackUpArgs): Promise<void> {
  const location = getStackLocation();
  const env = await readStackEnv(location.root);
  const ports = env?.ROUTER_PORT
    ? getBlockPorts(Number(env.ROUTER_PORT))
    : await findFreePorts();
  const stack = { ...location, ports };
  const integrations = parseIntegrations(list ?? env?.STACK_INTEGRATIONS ?? '');

  const loading = fromSource || fromDump !== undefined;
  if (fromSource && fromDump !== undefined) {
    throw new Error('--from-source and --from-dump exclude each other');
  }
  if (loading && scenarioArg && scenarioArg !== 'none') {
    throw new Error('A stack loaded from a source or dump takes no scenario');
  }
  // Loaded contacts are real people's records, however anonymised
  if (loading && integrations.length > 0) {
    throw new Error(
      `A stack loaded from a source or dump runs without integrations, so its contacts reach no provider: add --integrations none (enabled: ${integrations.join(', ')})`
    );
  }
  const scenario = loading ? 'none' : (scenarioArg ?? 'dev');

  // With the integrations of the last run, which created the objects
  if (
    (fresh || loading) &&
    env &&
    !(await removeProviderObjects(stack, env, false))
  ) {
    return;
  }
  await writeStackEnv(stack, integrations, envLocal);

  if (fresh) {
    await compose(stack, 'down', '--volumes');
  }
  await compose(stack, 'up', '--detach');

  if (loading) {
    await loadDump(
      stack,
      fromDump !== undefined ? readDumpFile(fromDump) : await streamSource()
    );
    // Services read options and content only when they start
    await compose(stack, 'restart');
  }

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

  const logins = [
    { email: getAdminEmail(stack), password: ADMIN_PASSWORD },
    ...(await getScenarioPersonas(stack, scenario)),
  ];
  for (const name of integrations) {
    await INTEGRATIONS[name].seeded?.(ctx, logins);
  }

  console.log(`
Stack ${stack.name} is up

${getStackSummary(stack, integrations)}
  Scenario:    ${loading ? `none, loaded from ${fromDump ?? 'SOURCE_DATABASE_URL'}` : scenario}
`);
}

/** The anonymised export of the database in `SOURCE_DATABASE_URL`, as it is written */
async function streamSource(): Promise<Readable> {
  const db = await connectSource();
  const dump = new PassThrough();
  exportSource(db, dump, [])
    .then(
      () => dump.end(),
      (error: Error) => dump.destroy(error)
    )
    .finally(() => db.destroy());
  return dump;
}
