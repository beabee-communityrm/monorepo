import type { SeedApplyArgs } from '../types/index.ts';
import { applyScenario } from '../utils/seed.ts';
import { getStackLocation } from '../utils/stack.ts';

/** Write a scenario to this checkout's stack */
export async function seedApply({ scenario }: SeedApplyArgs): Promise<void> {
  await applyScenario(getStackLocation(), scenario);
  console.log(`Applied the ${scenario} scenario`);
}
