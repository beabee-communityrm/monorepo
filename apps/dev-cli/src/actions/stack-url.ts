import type { StackUrlArgs } from '../types/index.ts';
import { readStackEnv } from '../utils/env.ts';
import { getBlockPorts, getStackLocation } from '../utils/stack.ts';

/** Print the URL of the checkout's stack, or of its `yarn dev` server */
export async function stackUrl({ vite }: StackUrlArgs): Promise<void> {
  const { name, root } = getStackLocation();
  const env = await readStackEnv(root);
  if (!env?.ROUTER_PORT) {
    throw new Error(
      'This checkout has no stack yet: run `yarn dev-cli stack up`'
    );
  }
  const ports = getBlockPorts(Number(env.ROUTER_PORT));
  const port = vite ? ports.VITE_DEV_SERVER_PORT : ports.ROUTER_PORT;
  console.log(`http://${name}.localhost:${port}`);
}
