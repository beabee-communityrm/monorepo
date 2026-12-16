import { createHash, randomBytes } from 'node:crypto';

import type { StackLocation, StackPersona } from '../types/index.ts';
import { readStackEnv } from './env.ts';
import { parseIntegrations } from './integrations.ts';
import { compose } from './run.ts';

/**
 * Write a scenario to the stack's database in one transaction, then restart
 * the stack: its services read options and content only when they start. On
 * a stack with Stripe, the scenario's Stripe step then runs against the API
 */
export async function applyScenario(
  stack: StackLocation,
  name: string
): Promise<void> {
  // Loaded only here: the seed needs core's build, which other commands,
  // such as core's own class index check, run without
  const { createDataSource, stackDatabaseUrl } =
    await import('@beabee/test-utils/database');
  const { createSeeder, scenarios } = await import('@beabee/test-utils/seed');

  const scenario = scenarios[name];
  if (!scenario) {
    throw new Error(
      `Unknown scenario ${name}. Available: ${Object.keys(scenarios).join(', ')}`
    );
  }
  const env = await readStackEnv(stack.root);
  if (!env) {
    throw new Error(`${stack.root} has no stack yet: run stack up first`);
  }

  const seedStack = {
    name: stack.name,
    stripe: parseIntegrations(env.STACK_INTEGRATIONS ?? '').includes('stripe'),
    storage: {
      endpoint: `http://localhost:${env.BEABEE_MINIO_PORT_ADMIN}`,
      region: env.BEABEE_MINIO_REGION ?? 'us-east-1',
      bucket: env.BEABEE_MINIO_BUCKET ?? 'uploads',
      accessKeyId: env.BEABEE_MINIO_ROOT_USER ?? '',
      secretAccessKey: env.BEABEE_MINIO_ROOT_PASSWORD ?? '',
    },
  };

  let db = createDataSource(stackDatabaseUrl(env));
  await db.initialize();
  try {
    await db.transaction((manager) =>
      scenario.apply(createSeeder(manager, seedStack))
    );
  } finally {
    await db.destroy();
  }
  await compose(stack, 'restart');

  if (!seedStack.stripe || !scenario.stripe) return;

  const { BeabeeClient } = await import('@beabee/client');
  const { createStripe } = await import('@beabee/test-utils/stripe');

  // An admin key that lives only as long as the Stripe step
  const keyId = randomBytes(8).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const client = new BeabeeClient({
    host: env.BEABEE_AUDIENCE ?? '',
    path: '/api/1.0',
    token: `${keyId}_${secret}`,
  });
  // The Stripe step needs the API and the webhooks, back after the restart
  for (
    let tries = 0;
    !(await client.content.get('general').catch(() => false));
    tries++
  ) {
    if (tries === 60)
      throw new Error('The stack did not start after the restart');
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  console.log(
    'Creating the Stripe personas: new ones take a minute or two while Stripe makes their past payments'
  );
  db = createDataSource(stackDatabaseUrl(env));
  await db.initialize();
  try {
    await db.query(
      'INSERT INTO api_key (id, "secretHash", description) VALUES ($1, $2, $3)',
      [
        keyId,
        createHash('sha256').update(secret).digest('hex'),
        'dev-cli seed Stripe step',
      ]
    );
    await scenario.stripe({
      stripe: createStripe(env.BEABEE_STRIPE_SECRETKEY ?? ''),
      client,
      seed: createSeeder(db.manager, seedStack),
      clockName: `beabee ${stack.name}`,
      log: (message) => console.log(`  ${message}`),
    });
  } finally {
    await db.query('DELETE FROM api_key WHERE id = $1', [keyId]);
    await db.destroy();
  }
}

/** A scenario's personas on the stack */
export async function getScenarioPersonas(
  stack: StackLocation,
  name: string
): Promise<StackPersona[]> {
  const { scenarios } = await import('@beabee/test-utils/seed');
  return scenarios[name]?.personas(stack.name) ?? [];
}
