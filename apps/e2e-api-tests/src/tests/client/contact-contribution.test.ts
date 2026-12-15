import {
  ContributionPeriod,
  ContributionType,
  PaymentMethod,
} from '@beabee/beabee-common';
import { BeabeeClient } from '@beabee/client';
import { superadmin } from '@beabee/test-utils/personas';
import { api } from '@beabee/test-utils/test-data';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { seed } from '#utils/database.ts';

describe('Manual contribution API', () => {
  const client = new BeabeeClient({
    host: api.host,
    path: api.path,
    token: superadmin.apiKey,
  });
  let contactId: string;

  beforeAll(async () => {
    const contact = await seed.contact({ lastname: 'Manual' });
    contactId = contact.id;
  });

  afterAll(async () => {
    await client.contact.delete(contactId);
  });

  it('sets a manual contribution with its source and reference', async () => {
    const contribution = await client.contact.contribution.startManual(
      contactId,
      {
        amount: 5,
        period: ContributionPeriod.Monthly,
        payment: {
          method: PaymentMethod.Manual,
          source: 'Cash',
          reference: 'REF-1',
        },
      }
    );

    expect(contribution).toMatchObject({
      type: ContributionType.Manual,
      amount: 5,
      period: ContributionPeriod.Monthly,
      paymentSource: {
        method: PaymentMethod.Manual,
        source: 'Cash',
        reference: 'REF-1',
      },
    });
  });

  it('replaces it, dropping a source and reference that are not sent', async () => {
    await client.contact.contribution.startManual(contactId, {
      amount: 60,
      period: ContributionPeriod.Annually,
      payment: { method: PaymentMethod.Manual },
    });

    const contribution = await client.contact.contribution.get(contactId);
    expect(contribution).toMatchObject({
      type: ContributionType.Manual,
      amount: 60,
      period: ContributionPeriod.Annually,
    });
    expect(contribution.paymentSource).toEqual({
      method: PaymentMethod.Manual,
    });
  });

  it('rejects a manual contribution without an amount and a period', async () => {
    await expect(
      client.contact.contribution.fetch.post(`/${contactId}/contribution`, {
        amount: 5,
        payment: { method: PaymentMethod.Manual },
      })
    ).rejects.toMatchObject({ httpCode: 400 });
  });

  it('changes the amount and period of a manual contribution', async () => {
    await client.contact.contribution.update(contactId, {
      amount: 10,
      period: ContributionPeriod.Monthly,
      payFee: false,
      prorate: false,
    });

    expect(await client.contact.contribution.get(contactId)).toMatchObject({
      type: ContributionType.Manual,
      amount: 10,
      period: ContributionPeriod.Monthly,
    });
  });

  it('removes the contribution', async () => {
    await client.contact.contribution.remove(contactId);

    const contribution = await client.contact.contribution.get(contactId);
    expect(contribution.type).toBe(ContributionType.None);
    expect(contribution.amount).toBeUndefined();
  });

  it('rejects a payment object it does not know', async () => {
    await expect(
      client.contact.contribution.fetch.post(`/${contactId}/contribution`, {
        amount: 5,
        period: ContributionPeriod.Monthly,
        payment: { method: 'other' },
      })
    ).rejects.toMatchObject({ httpCode: 400 });
  });
});
