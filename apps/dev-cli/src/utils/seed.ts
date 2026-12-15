import type { StackLocation } from '../types/index.ts';
import { readStackEnv } from './env.ts';
import { compose } from './run.ts';

/**
 * Write a scenario to the stack's database in one transaction, then restart
 * the stack: its services read options and content only when they start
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

  const db = createDataSource(stackDatabaseUrl(env));
  await db.initialize();
  try {
    const seedStack = {
      name: stack.name,
      storage: {
        endpoint: `http://localhost:${env.BEABEE_MINIO_PORT_ADMIN}`,
        region: env.BEABEE_MINIO_REGION ?? 'us-east-1',
        bucket: env.BEABEE_MINIO_BUCKET ?? 'uploads',
        accessKeyId: env.BEABEE_MINIO_ROOT_USER ?? '',
        secretAccessKey: env.BEABEE_MINIO_ROOT_PASSWORD ?? '',
      },
    };
    await db.transaction((manager) =>
      scenario.apply(createSeeder(manager, seedStack))
    );
  } finally {
    await db.destroy();
  }
  await compose(stack, 'restart');
}
