import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/**
 * Run the nightly database clean in the test stack, as its cron job does.
 * Docker Compose finds the stack by COMPOSE_PROJECT_NAME. Without it Compose
 * would take the name from the root .env, which is the development stack's
 */
export async function cleanDatabase(): Promise<void> {
  if (!process.env.COMPOSE_PROJECT_NAME) {
    throw new Error(
      'Set COMPOSE_PROJECT_NAME to the project name of the test stack: the database clean runs in the stack with that name'
    );
  }

  await promisify(execFile)(
    'docker',
    [
      'compose',
      '-f',
      'docker-compose.test.yml',
      'exec',
      '-T',
      'api_app',
      'yarn',
      'backend-cli',
      'database',
      'clean',
    ],
    { cwd: fileURLToPath(new URL('../../../..', import.meta.url)) }
  );
}
