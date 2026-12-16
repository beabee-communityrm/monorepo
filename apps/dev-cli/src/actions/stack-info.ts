import { readStackEnv } from '../utils/env.ts';
import { parseIntegrations } from '../utils/integrations.ts';
import {
  getBlockPorts,
  getStackLocation,
  getStackSummary,
} from '../utils/stack.ts';

/** Print the URLs and login of the checkout's stack, as `stack up` does */
export async function stackInfo(): Promise<void> {
  const location = getStackLocation();
  const env = await readStackEnv(location.root);
  if (!env?.ROUTER_PORT) {
    throw new Error(
      'This checkout has no stack yet: run `yarn dev-cli stack up`'
    );
  }
  const stack = {
    ...location,
    ports: getBlockPorts(Number(env.ROUTER_PORT)),
  };
  const integrations = parseIntegrations(env.STACK_INTEGRATIONS ?? '');
  console.log(`
Stack ${stack.name}

${getStackSummary(stack, integrations)}
`);
}
