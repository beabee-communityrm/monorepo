import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

import type { StackLocation, StackPorts } from '../types/index.ts';

/** The developer's settings for all stacks */
export const configDir = join(
  process.env.XDG_CONFIG_HOME || join(homedir(), '.config'),
  'beabee'
);

// Each stack takes a block of 10 ports from 20000, below the range Linux
// hands out for outgoing connections
const FIRST_PORT = 20000;
const BLOCK_SIZE = 10;
const LAST_PORT = 30000;

/** The stack of the checkout this dev-cli runs from */
export function getStackLocation(): StackLocation {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
  }).trim();
  const name = basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return { name, root };
}

/** The block of ports that starts at the router's port */
export function getBlockPorts(routerPort: number): StackPorts {
  return {
    ROUTER_PORT: routerPort,
    MAIL_PORT: routerPort + 1,
    DB_PORT: routerPort + 2,
    BEABEE_MINIO_PORT_ADMIN: routerPort + 3,
    BEABEE_MINIO_PORT_CONSOLE: routerPort + 4,
    VITE_DEV_SERVER_PORT: routerPort + 5,
    EMBED_HOST_PORT: routerPort + 6,
    KEYCLOAK_PORT: routerPort + 7,
  };
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer()
      .once('error', () => resolve(false))
      .once('listening', () => server.close(() => resolve(true)));
    server.listen(port);
  });
}

/**
 * The first block of ports nothing listens on. A stack that is down holds
 * no ports, so two stacks can get the same block: Compose then reports the
 * port as already allocated
 */
export async function findFreePorts(): Promise<StackPorts> {
  for (let first = FIRST_PORT; first < LAST_PORT; first += BLOCK_SIZE) {
    const ports = getBlockPorts(first);
    const free = await Promise.all(Object.values(ports).map(isPortFree));
    if (free.every(Boolean)) return ports;
  }
  throw new Error('No free block of ports is left');
}
