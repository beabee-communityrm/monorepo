import {
  ApiKey,
  Contact,
  ContactContribution,
  ContactNewsletter,
  ContactProfile,
} from '@beabee/core/models';
import { hashPassword } from '@beabee/core/utils/password';

import { createHash } from 'node:crypto';
import type { EntityManager } from 'typeorm';

import type { ContactFactoryOptions } from '../types/seed.ts';

// The app's default (BEABEE_PASSWORDITERATIONS): with fewer, every login
// would hash the password again and change the contact's row
const PASSWORD_ITERATIONS = 50000;

/**
 * Write a contact with the rows the app gives every contact: profile,
 * contribution and newsletter status. The password is salted with the ID,
 * so writing the same persona again stores the same hash
 */
export async function createContact(
  db: EntityManager,
  { persona, roles = [], newsletter }: ContactFactoryOptions
): Promise<Contact> {
  const { id, email, firstname, lastname, password, apiKey } = persona;

  const contact = await db.getRepository(Contact).save({
    id,
    email,
    firstname,
    lastname,
    password: {
      hash: await hashPassword(password, id, PASSWORD_ITERATIONS),
      salt: id,
      iterations: PASSWORD_ITERATIONS,
      tries: 0,
    },
    roles: roles.map(({ type, expires = null }) => ({
      contactId: id,
      type,
      dateExpires: expires,
    })),
  });
  await db.getRepository(ContactProfile).save({ contactId: id });
  await db.getRepository(ContactContribution).save({ contactId: id });
  await db
    .getRepository(ContactNewsletter)
    .save({ contactId: id, ...newsletter });

  if (apiKey) {
    const [keyId, secret] = apiKey.split('_');
    await db.getRepository(ApiKey).save({
      id: keyId,
      creatorId: id,
      expires: null,
      secretHash: createHash('sha256').update(secret).digest('hex'),
      description: `${firstname} ${lastname}`,
    });
  }

  return contact;
}
