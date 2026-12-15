import type { Scenario } from '../../types/seed.ts';
import { testScenario } from './test.ts';

export const scenarios: Record<string, Scenario> = {
  test: testScenario,
};
