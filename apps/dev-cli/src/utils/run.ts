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

/** Run `docker compose` for the stack's project and return its output */
export function composeOutput(
  stack: StackLocation,
  ...args: string[]
): Promise<string> {
  const command = `docker compose -p ${stack.name} ${args.join(' ')}`;
  return new Promise((resolve, reject) => {
    let output = '';
    const child = spawn('docker', ['compose', '-p', stack.name, ...args], {
      cwd: stack.root,
      stdio: ['inherit', 'pipe', 'inherit'],
    });
    child.stdout.on('data', (data) => (output += data));
    child
      .once('error', reject)
      .once('exit', (code) =>
        code === 0
          ? resolve(output)
          : reject(new Error(`${command} exited with ${code}`))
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
