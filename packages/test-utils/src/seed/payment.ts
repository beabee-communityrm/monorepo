import { PaymentStatus, PaymentType } from '@beabee/beabee-common';
import { Payment } from '@beabee/core/models';

import type { EntityManager } from 'typeorm';

import type { PaymentFactoryOptions } from '../types/seed.ts';

/** Write a payment of a contact, successful and recurring unless given */
export function createPayment(
  db: EntityManager,
  {
    status = PaymentStatus.Successful,
    type = PaymentType.Recurring,
    ...payment
  }: PaymentFactoryOptions
): Promise<Payment> {
  return db.getRepository(Payment).save({
    ...payment,
    status,
    type,
    subscriptionId: null,
    description: '',
    amountRefunded: null,
  });
}
