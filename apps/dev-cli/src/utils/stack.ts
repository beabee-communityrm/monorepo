import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

import type {
  DockerPortBindings,
  Stack,
  StackLocation,
  StackPorts,
} from '../types/index.ts';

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

/** The host ports of all containers, stopped ones included */
function getContainerPorts(): Set<number> {
  const ids = execFileSync('docker', ['ps', '--all', '--quiet'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  if (ids.length === 0) return new Set();

  const lines = execFileSync(
    'docker',
    ['inspect', '--format', '{{json .HostConfig.PortBindings}}', ...ids],
    { encoding: 'utf8' }
  )
    .split('\n')
    .filter(Boolean);
  return new Set(
    lines.flatMap((line) => {
      const bindings: DockerPortBindings = JSON.parse(line);
      return Object.values(bindings ?? {}).flatMap((hosts) =>
        (hosts ?? []).map(({ HostPort }) => Number(HostPort))
      );
    })
  );
}

/**
 * The first block of ports that no container binds and nothing listens on.
 * `stack stop` keeps a stack's stopped containers, so its block stays taken
 * while it is down
 */
export async function findFreePorts(): Promise<StackPorts> {
  const taken = getContainerPorts();
  for (let first = FIRST_PORT; first < LAST_PORT; first += BLOCK_SIZE) {
    const ports = getBlockPorts(first);
    if (Object.values(ports).some((port) => taken.has(port))) continue;
    const free = await Promise.all(Object.values(ports).map(isPortFree));
    if (free.every(Boolean)) return ports;
  }
  throw new Error('No free block of ports is left');
}

// Meets the app's password rules, which the login form checks too
export const ADMIN_PASSWORD = 'BeabeeAdmin1!';

/**
 * The start of the stack's contacts' emails, by which `stack destroy` finds
 * them in the integrations' accounts
 */
export function getEmailPrefix(stack: StackLocation): string {
  return `${stack.name}+`;
}

/** The email of the superadmin that `stack up` creates */
export function getAdminEmail(stack: StackLocation): string {
  return `${stack.name}+admin@test.beabee.io`;
}

/** The stack's URLs and login, one indented line each */
export function getStackSummary(stack: Stack, integrations: string[]): string {
  const host = `http://${stack.name}.localhost`;
  const { ports } = stack;
  return `  App:         ${host}:${ports.ROUTER_PORT} (new frontend: ${host}:${ports.ROUTER_PORT}/?frontend=new)
  Superadmin:  ${getAdminEmail(stack)} / ${ADMIN_PASSWORD}
  Integrations: ${integrations.join(', ') || 'none'}
  Test emails: ${stack.name}+<anything>@test.beabee.io, deleted from the integrations' accounts by stack destroy
  Emails:      ${host}:${ports.MAIL_PORT}/index.html
  Database:    postgres://membership_system:membership_system@localhost:${ports.DB_PORT}/membership_system
  MinIO:       ${host}:${ports.BEABEE_MINIO_PORT_CONSOLE}
  yarn dev:    ${host}:${ports.VITE_DEV_SERVER_PORT}`;
}
