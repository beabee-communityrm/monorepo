import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/**
 * Run the nightly database clean in the test stack, as its cron job does.
 * Docker Compose finds the stack through the settings of the root env files
 */
export async function cleanDatabase(): Promise<void> {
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
