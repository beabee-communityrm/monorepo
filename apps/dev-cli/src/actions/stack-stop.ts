import { compose } from '../utils/run.ts';
import { getStackLocation } from '../utils/stack.ts';

/** Stop the checkout's stack and keep its data */
export async function stackStop(): Promise<void> {
  await compose(getStackLocation(), 'stop');
}
