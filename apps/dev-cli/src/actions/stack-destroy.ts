import { compose } from '../utils/run.ts';
import { getStackLocation } from '../utils/stack.ts';

/** Remove the checkout's stack with its data */
export async function stackDestroy(): Promise<void> {
  await compose(getStackLocation(), 'down', '--volumes');
}
