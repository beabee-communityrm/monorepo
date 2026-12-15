import { CalloutResponse } from '@beabee/core/models';

import type { EntityManager } from 'typeorm';

import type { CalloutResponseFactoryOptions } from '../types/seed.ts';

/** Write a callout response, anonymous unless a contact is given */
export async function createCalloutResponse(
  db: EntityManager,
  { contactId = null, ...response }: CalloutResponseFactoryOptions
): Promise<CalloutResponse> {
  return await db
    .getRepository(CalloutResponse)
    .save({ ...response, contactId, guestName: null, guestEmail: null });
}
