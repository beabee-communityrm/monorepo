import type { ContentData, ContentId } from '@beabee/beabee-common';
import { Content } from '@beabee/core/models';

import type { EntityManager } from 'typeorm';

/** Write fields of a content page, keeping the fields not given */
export async function createContent<Id extends ContentId>(
  db: EntityManager,
  id: Id,
  data: Partial<ContentData<Id>>
): Promise<Content> {
  const content = await db.getRepository(Content).findOneBy({ id });
  return await db
    .getRepository(Content)
    .save({ id, data: { ...content?.data, ...data } });
}
