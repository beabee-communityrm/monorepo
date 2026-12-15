import {
  ApiErrorCode,
  type ContactContributionData,
  ContributionPeriod,
  ContributionType,
  type PaymentFlowParamsV2,
  PaymentMethod,
  type Serial,
} from '@beabee/beabee-common';
import { BeabeeClient, ContactContributionClient } from '@beabee/client';
import {
  ContactPaymentAccount,
  PaymentFlow,
  PaymentProviderName,
} from '@beabee/test-utils/database';
import { superadmin } from '@beabee/test-utils/personas';
import { api } from '@beabee/test-utils/test-data';

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
} from 'vitest';

import { db, seed } from '#utils/database.ts';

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

describe('Payment object API', () => {
  const client = new BeabeeClient({
    host: api.host,
    path: api.path,
    token: superadmin.apiKey,
  });
  const { fetch: contactFetch } = client.contact.contribution;
  const password = 'testPassword123!';
  const returnUrl = `${api.host}/profile/contribution/complete`;
  let contactId: string;
  let email: string;

  beforeAll(async () => {
    const contact = await seed.contact({ lastname: 'Payment', password });
    contactId = contact.id;
    email = contact.email;
  });

  afterAll(async () => {
    await client.contact.delete(contactId);
  });

  it('refuses a new payment method for a contact without a contribution', async () => {
    await expect(
      contactFetch.put(`/${contactId}/payment-method`, {
        payment: { method: PaymentMethod.Manual, source: 'Cash' },
      })
    ).rejects.toMatchObject({ code: ApiErrorCode.CANT_UPDATE_CONTRIBUTION });
  });

  it('replaces the source and reference of a manual contribution', async () => {
    await client.contact.contribution.startManual(contactId, {
      amount: 5,
      period: ContributionPeriod.Monthly,
      payment: {
        method: PaymentMethod.Manual,
        source: 'Cash',
        reference: 'REF-1',
      },
    });

    const { data } = await contactFetch.put(`/${contactId}/payment-method`, {
      payment: { method: PaymentMethod.Manual, source: 'Bank transfer' },
    });

    const contribution = ContactContributionClient.deserialize(data);
    expect(contribution).toMatchObject({
      type: ContributionType.Manual,
      amount: 5,
      period: ContributionPeriod.Monthly,
    });
    expect(contribution.paymentSource).toEqual({
      method: PaymentMethod.Manual,
      source: 'Bank transfer',
    });
  });

  it('refuses a payment method of another provider than the contribution', async () => {
    const payment = {
      method: PaymentMethod.GoCardlessDirectDebit,
      returnUrl: `${returnUrl}?start=${Date.now()}`,
    };

    await expect(
      contactFetch.put(`/${contactId}/payment-method`, { payment })
    ).rejects.toMatchObject({ code: ApiErrorCode.CANT_UPDATE_CONTRIBUTION });

    expect(
      await db
        .getRepository(PaymentFlow)
        .createQueryBuilder('flow')
        .where("flow.params->>'returnUrl' = :returnUrl", {
          returnUrl: payment.returnUrl,
        })
        .getCount()
    ).toBe(0);
    expect(
      await db.getRepository(ContactPaymentAccount).findBy({ contactId })
    ).toMatchObject([{ provider: PaymentProviderName.Manual }]);
  });

  it('refuses to complete one that the contribution no longer allows', async () => {
    // A payment that was started while the contact contributed by GoCardless
    const paymentFlowId = `payment-object-${Date.now()}`;
    const flows =
      seed.db.getRepository<PaymentFlow<PaymentFlowParamsV2>>(PaymentFlow);
    await flows.save({
      paymentFlowId,
      params: { method: PaymentMethod.GoCardlessDirectDebit, returnUrl },
      form: { action: 'update-payment-method' },
    });
    onTestFinished(async () => {
      await flows.delete({ paymentFlowId });
    });

    // The request shape that has no payment object does not find it
    await expect(
      contactFetch.post(`/${contactId}/payment-method/complete`, {
        paymentFlowId,
      })
    ).rejects.toMatchObject({ code: ApiErrorCode.NOT_FOUND });

    await expect(
      contactFetch.post(`/${contactId}/payment-method/complete`, {
        payment: { id: paymentFlowId },
      })
    ).rejects.toMatchObject({ code: ApiErrorCode.CANT_UPDATE_CONTRIBUTION });

    expect(
      await db.getRepository(ContactPaymentAccount).findBy({ contactId })
    ).toMatchObject([{ provider: PaymentProviderName.Manual }]);
  });

  it('refuses a manual payment object from a member', async () => {
    // Log in outside the client, whose cookie store is shared between all
    // instances in a process
    const login = await fetch(`${api.host}${api.path}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    expect(login.ok).toBe(true);
    const headers = {
      'Content-Type': 'application/json',
      Cookie: login.headers
        .getSetCookie()
        .map((cookie) => cookie.split(';')[0])
        .join('; '),
    };
    const payment = { method: PaymentMethod.Manual, source: 'Mine' };

    const start = await fetch(
      `${api.host}${api.path}/contact/me/contribution`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          amount: 50,
          period: ContributionPeriod.Monthly,
          payment,
        }),
      }
    );
    expect(start.status).toBe(401);

    const replace = await fetch(
      `${api.host}${api.path}/contact/me/payment-method`,
      { method: 'PUT', headers, body: JSON.stringify({ payment }) }
    );
    expect(replace.status).toBe(401);

    const { data } = await contactFetch.get<Serial<ContactContributionData>>(
      `/${contactId}/contribution`
    );
    expect(ContactContributionClient.deserialize(data)).toMatchObject({
      amount: 5,
      paymentSource: { source: 'Bank transfer' },
    });
  });

  it('rejects a payment object together with a completeUrl', async () => {
    for (const payment of [
      { method: PaymentMethod.Manual },
      { method: PaymentMethod.GoCardlessDirectDebit, returnUrl },
    ]) {
      await expect(
        contactFetch.post(`/${contactId}/contribution`, {
          amount: 5,
          period: ContributionPeriod.Monthly,
          payFee: false,
          payment,
          completeUrl: returnUrl,
        })
      ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });

      await expect(
        contactFetch.put(`/${contactId}/payment-method`, {
          payment,
          completeUrl: returnUrl,
        })
      ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });
    }
  });

  it('rejects a Stripe payment object', async () => {
    const payment = { method: PaymentMethod.StripeCard, token: 'ctoken_1' };

    await expect(
      contactFetch.post(`/${contactId}/contribution`, {
        amount: 5,
        period: ContributionPeriod.Monthly,
        payFee: false,
        payment,
      })
    ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });

    await expect(
      contactFetch.put(`/${contactId}/payment-method`, { payment })
    ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });
  });

  it('rejects a return URL that is not trusted', async () => {
    const payment = {
      method: PaymentMethod.GoCardlessDirectDebit,
      returnUrl: 'https://example.com/complete',
    };

    await expect(
      contactFetch.post(`/${contactId}/contribution`, {
        amount: 5,
        period: ContributionPeriod.Monthly,
        payFee: false,
        payment,
      })
    ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });

    await expect(
      contactFetch.put(`/${contactId}/payment-method`, { payment })
    ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });
  });
});
