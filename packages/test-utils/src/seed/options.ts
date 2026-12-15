import { Option } from '@beabee/core/models';

import type { EntityManager } from 'typeorm';

import type { OptionsFactoryOptions } from '../types/seed.ts';

/** Write options, which the app's services read when they start */
export async function createOptions(
  db: EntityManager,
  options: OptionsFactoryOptions
): Promise<void> {
  await db.getRepository(Option).save(
    Object.entries(options).map(([key, value]) => ({
      key,
      value: value.toString(),
    }))
  );
}
