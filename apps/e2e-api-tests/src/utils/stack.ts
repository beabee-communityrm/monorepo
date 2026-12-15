import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/** Run the nightly database clean in the test stack, as its cron job does */
export async function cleanDatabase(): Promise<void> {
  await promisify(execFile)(
    'docker',
    [
      'compose',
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
