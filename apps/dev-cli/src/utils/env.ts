import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

import type { Stack } from '../types/index.ts';
import { INTEGRATIONS } from './integrations.ts';
import { configDir } from './stack.ts';

const localFile = join(configDir, 'env.local');

const MARKER = '# Written by `yarn dev-cli stack up`';

/** The settings that keep stacks side by side apart */
function getStackValues({ name, ports }: Stack): Record<string, string> {
  const host = `${name}.localhost`;
  return {
    COMPOSE_PROJECT_NAME: name,
    ...Object.fromEntries(
      Object.entries(ports).map(([key, port]) => [key, String(port)])
    ),
    BEABEE_AUDIENCE: `http://${host}:${ports.ROUTER_PORT}`,
    // Browsers keep cookies apart by host, not by port
    BEABEE_COOKIE_DOMAIN: host,
    // The Vite dev server, and the embed host standing in for another site
    BEABEE_TRUSTEDORIGINS: `http://${host}:${ports.VITE_DEV_SERVER_PORT},http://127.0.0.1:${ports.EMBED_HOST_PORT}`,
  };
}

/**
 * Quote a value that Compose would otherwise read differently. Single quotes
 * keep it literal; in double quotes Compose would expand a `$`
 */
function formatValue(value: string): string {
  if (/^[\w@%+=:,./-]*$/.test(value)) return value;
  return value.includes("'") ? JSON.stringify(value) : `'${value}'`;
}

/**
 * The checkout's `.env` from the last `stack up`, if there is one. Refuses
 * a `.env` that `stack up` didn't write, so it is never overwritten
 */
export async function readStackEnv(
  root: string
): Promise<NodeJS.Dict<string> | undefined> {
  const envFile = join(root, '.env');
  if (!existsSync(envFile)) return undefined;
  const content = await readFile(envFile, 'utf8');
  if (!content.startsWith(MARKER)) {
    throw new Error(
      `${envFile} wasn't written by stack up. Move it away, and put the settings to keep in ${localFile}`
    );
  }
  return parseEnv(content);
}

/**
 * Write the checkout's `.env`: `.env.example`, overridden by the developer's
 * `env.local`, overridden by the stack's own settings. The settings of
 * integrations that aren't enabled stay at `.env.example`'s local defaults
 */
export async function writeStackEnv(
  stack: Stack,
  integrations: string[]
): Promise<void> {
  const local = existsSync(localFile)
    ? parseEnv(await readFile(localFile, 'utf8'))
    : {};
  const localKeys = Object.keys(local);
  for (const name of integrations) {
    const { prefix } = INTEGRATIONS[name];
    if (!localKeys.some((key) => key.startsWith(prefix))) {
      throw new Error(`${name} needs its ${prefix}* settings in ${localFile}`);
    }
  }
  const disabledPrefixes = Object.entries(INTEGRATIONS)
    .filter(([name]) => !integrations.includes(name))
    .map(([, { prefix }]) => prefix);

  const values = new Map<string, string>();
  for (const [key, value] of Object.entries(local)) {
    if (
      value !== undefined &&
      !disabledPrefixes.some((prefix) => key.startsWith(prefix))
    ) {
      values.set(key, value);
    }
  }
  for (const name of integrations) {
    for (const [key, value] of Object.entries(INTEGRATIONS[name].set ?? {})) {
      values.set(key, value);
    }
  }
  for (const [key, value] of Object.entries(getStackValues(stack))) {
    values.set(key, value);
  }
  values.set('STACK_INTEGRATIONS', integrations.join(','));

  const example = await readFile(join(stack.root, '.env.example'), 'utf8');
  const lines = example.split('\n').map((line) => {
    const key = line.match(/^([A-Z0-9_]+)=/)?.[1];
    const value = key === undefined ? undefined : values.get(key);
    if (key === undefined || value === undefined) return line;
    values.delete(key);
    return `${key}=${formatValue(value)}`;
  });
  const rest = [...values].map(
    ([key, value]) => `${key}=${formatValue(value)}`
  );

  await writeFile(
    join(stack.root, '.env'),
    `${MARKER} on every run: put your own settings in ${localFile}\n` +
      lines.join('\n') +
      (rest.length ? `\n# Not in .env.example\n${rest.join('\n')}\n` : '')
  );
}
