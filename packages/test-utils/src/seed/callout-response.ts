import { CalloutResponse } from '@beabee/core/models';

import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';

import type { CalloutResponseFactoryOptions } from '../types/seed.ts';

/** Write a callout response, anonymous unless a contact is given */
export async function createCalloutResponse(
  db: EntityManager,
  {
    id = randomUUID(),
    contactId = null,
    ...response
  }: CalloutResponseFactoryOptions
): Promise<CalloutResponse> {
  return await db
    .getRepository(CalloutResponse)
    .save({ ...response, id, contactId, guestName: null, guestEmail: null });
}
