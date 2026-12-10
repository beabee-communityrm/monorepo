import {
  type ContactContributionData,
  ContributionPeriod,
  ContributionType,
  PaymentMethod,
  type Serial,
} from '@beabee/beabee-common';
import { BeabeeClient, ContactContributionClient } from '@beabee/client';
import { api, testUser } from '@beabee/test-utils/test-data';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('Manual contribution API', () => {
  const client = new BeabeeClient({
    host: api.host,
    path: api.path,
    token: testUser.apiKey,
  });
  let contactId: string;

  async function getContribution() {
    const { data } = await client.contact.contribution.fetch.get<
      Serial<ContactContributionData>
    >(`/${contactId}/contribution`);
    return ContactContributionClient.deserialize(data);
  }

  beforeAll(async () => {
    const contact = await client.contact.create({
      email: `manual-contribution-${Date.now()}@example.com`,
      firstname: 'Test',
      lastname: 'Manual',
    });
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

    const contribution = await getContribution();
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
    await client.contact.contribution.fetch.patch(
      `/${contactId}/contribution`,
      {
        amount: 10,
        period: ContributionPeriod.Monthly,
        payFee: false,
        prorate: false,
      }
    );

    expect(await getContribution()).toMatchObject({
      type: ContributionType.Manual,
      amount: 10,
      period: ContributionPeriod.Monthly,
    });
  });

  it('removes the contribution', async () => {
    await client.contact.contribution.remove(contactId);

    const contribution = await getContribution();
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
