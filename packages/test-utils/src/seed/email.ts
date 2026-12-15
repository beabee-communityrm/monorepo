import { Email } from '@beabee/core/models';

import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';

import type { EmailFactoryOptions } from '../types/seed.ts';

/** Write an email, which replaces the default of the template it is for */
export function createEmail(
  db: EntityManager,
  {
    id = randomUUID(),
    templateId = null,
    name = templateId ?? 'Test email',
    fromName = null,
    fromEmail = null,
    ...email
  }: EmailFactoryOptions
): Promise<Email> {
  return db
    .getRepository(Email)
    .save({ ...email, id, templateId, name, fromName, fromEmail });
}
