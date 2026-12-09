import { spawn } from 'node:child_process';

import type { StackLocation } from '../types/index.ts';

/** Run a command with the terminal attached, rejecting if it fails */
export function run(
  cwd: string,
  command: string,
  ...args: string[]
): Promise<void> {
  return new Promise((resolve, reject) => {
    spawn(command, args, { cwd, stdio: 'inherit' })
      .once('error', reject)
      .once('exit', (code) =>
        code === 0
          ? resolve()
          : reject(
              new Error(`${command} ${args.join(' ')} exited with ${code}`)
            )
      );
  });
}

/** Run `docker compose` for the stack's project */
export function compose(
  stack: StackLocation,
  ...args: string[]
): Promise<void> {
  return run(stack.root, 'docker', 'compose', '-p', stack.name, ...args);
}
