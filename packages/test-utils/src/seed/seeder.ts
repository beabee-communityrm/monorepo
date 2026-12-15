import type { EntityManager } from 'typeorm';

import type { Seeder } from '../types/seed.ts';
import { createCalloutResponse } from './callout-response.ts';
import { createCallout } from './callout.ts';
import { createContact } from './contact.ts';
import { createPayment } from './payment.ts';

/** The factories, writing through the given connection or transaction */
export function createSeeder(db: EntityManager): Seeder {
  return {
    db,
    contact: (options) => createContact(db, options),
    callout: (options) => createCallout(db, options),
    calloutResponse: (options) => createCalloutResponse(db, options),
    payment: (options) => createPayment(db, options),
  };
}
