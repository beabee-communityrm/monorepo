import { Notice } from '@beabee/core/models';

import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';

import type { NoticeFactoryOptions } from '../types/seed.ts';

/** Write a notice, shown from now on without an end unless given */
export function createNotice(
  db: EntityManager,
  {
    id = randomUUID(),
    name = `Test notice ${id}`,
    text = name,
    buttonText = null,
    url = null,
    starts = new Date(),
    expires = null,
  }: NoticeFactoryOptions = {}
): Promise<Notice> {
  return db
    .getRepository(Notice)
    .save({ id, name, text, buttonText, url, starts, expires });
}
