import type { EntityManager } from 'typeorm';

import type { SeedStack, Seeder } from '../types/seed.ts';
import { createCalloutResponse } from './callout-response.ts';
import { createCallout } from './callout.ts';
import { createContact } from './contact.ts';
import { createContent } from './content.ts';
import { createEmail } from './email.ts';
import { createImage } from './image.ts';
import { createNotice } from './notice.ts';
import { createOptions } from './options.ts';
import { createPayment } from './payment.ts';

/**
 * The factories, writing through the given connection or transaction, and
 * to the stack's storage if given
 */
export function createSeeder(db: EntityManager, stack?: SeedStack): Seeder {
  return {
    db,
    stack,
    contact: (options) => createContact(db, options),
    callout: (options) => createCallout(db, options),
    calloutResponse: (options) => createCalloutResponse(db, options),
    payment: (options) => createPayment(db, options),
    notice: (options) => createNotice(db, options),
    content: (id, data) => createContent(db, id, data),
    options: (options) => createOptions(db, options),
    email: (options) => createEmail(db, options),
    image: (options) => createImage(stack, options),
  };
}
