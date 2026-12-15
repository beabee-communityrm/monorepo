import type { ContentData, ContentId } from '@beabee/beabee-common';
import {
  type ContentField,
  contentFields,
  toContentOptionValue,
} from '@beabee/core/lib/content-fields';
import { Content } from '@beabee/core/models';

import type { EntityManager } from 'typeorm';

import type { OptionsFactoryOptions } from '../types/seed.ts';
import { createOptions } from './options.ts';

/**
 * Write fields of a content page where the API stores them, in the content
 * row or in options, and keep the fields not given
 */
export async function createContent<Id extends ContentId>(
  db: EntityManager,
  id: Id,
  data: Partial<ContentData<Id>>
): Promise<void> {
  const fields: Record<string, ContentField> = contentFields[id];
  const dataUpdates: Record<string, unknown> = {};
  const options: OptionsFactoryOptions = {};

  for (const [key, value] of Object.entries(data)) {
    const field = fields[key];
    if (value === undefined || !field) continue;
    if (field[0] === 'data') {
      dataUpdates[key] = value;
    } else if (field[0] === 'option') {
      const optionValue = toContentOptionValue(field[2], value);
      if (optionValue !== undefined) {
        options[field[1]] = optionValue;
      }
    }
  }

  await createOptions(db, options);
  const content = await db.getRepository(Content).findOneBy({ id });
  await db
    .getRepository(Content)
    .save({ id, data: { ...content?.data, ...dataUpdates } });
}
