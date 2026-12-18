import {
  ApiErrorCode,
  ContributionPeriod,
  PaymentFlowParamsV2,
  PaymentMethod,
} from '@beabee/beabee-common';
import { BeabeeClient } from '@beabee/client';
import { createAdminClient, createDevClient } from '@beabee/test-utils';
import { PaymentFlow, SignupFlow } from '@beabee/test-utils/database';
import { api } from '@beabee/test-utils/test-data';

import {
  afterAll,
  afterEach,
  describe,
  expect,
  it,
  onTestFinished,
} from 'vitest';

import { db, seed } from '#utils/database.ts';
import { getEmails, waitForLinkId } from '#utils/mail.ts';

describe('Signup without payment', () => {
  const adminClient = createAdminClient();
  const client = new BeabeeClient({ host: api.host, path: api.path });
  const dev = createDevClient();
  const contactIds: string[] = [];

  /** Start a signup for the email and open its confirmation link */
  async function signupAndConfirm(email: string): Promise<void> {
    await client.signup.start({
      email,
      firstname: 'Signup',
      lastname: 'Name',
    });
    await client.signup.confirmEmail(await dev.getSignupFlowId(email));
  }

  afterEach(async () => {
    try {
      await client.auth.logout();
    } catch {
      // Not logged in
    }
  });

  afterAll(async () => {
    for (const id of contactIds) {
      await adminClient.contact.delete(id);
    }
  });

  it('creates a new contact and logs in', async () => {
    const email = `signup-new-${Date.now()}@example.com`;
    await signupAndConfirm(email);

    const info = await client.auth.info();
    expect(info.method).toBe('user');
    expect(info.contact?.email).toBe(email);
    expect(info.contact?.firstname).toBe('Signup');
    contactIds.push(info.contact!.id);
  });

  it('keeps the password and name of an existing contact with a password and does not log in', async () => {
    const oldPassword = 'oldPassword123!';
    const contact = await seed.contact({
      firstname: 'Old',
      password: oldPassword,
    });
    const { email } = contact;
    contactIds.push(contact.id);

    await signupAndConfirm(email);

    expect((await client.auth.info()).method).toBe('none');

    await client.auth.login({ email, password: oldPassword });

    const updated = await adminClient.contact.get(contact.id);
    expect(updated.firstname).toBe('Old');
    expect(updated.lastname).toBe('Contact');
  });

  it('logs in an existing contact without a password but keeps its name', async () => {
    const contact = await seed.contact({ firstname: 'Old' });
    const { email } = contact;
    contactIds.push(contact.id);

    await signupAndConfirm(email);

    const info = await client.auth.info();
    expect(info.method).toBe('user');
    expect(info.contact?.id).toBe(contact.id);

    const updated = await adminClient.contact.get(contact.id);
    expect(updated.firstname).toBe('Old');
    expect(updated.lastname).toBe('Contact');
  });
});

describe('Signup with a payment object', () => {
  const client = new BeabeeClient({ host: api.host, path: api.path });
  const returnUrl = client.signup.completeUrl;
  const contribution = {
    amount: 5,
    period: ContributionPeriod.Monthly,
    payFee: false,
  };

  /**
   * Store a signup as it is while its member is away at GoCardless. No
   * factory makes one, and starting it would create the redirect at
   * GoCardless
   */
  async function seedRedirectedSignup(
    email: string,
    paymentFlowId: string
  ): Promise<string> {
    const flows =
      db.getRepository<PaymentFlow<PaymentFlowParamsV2>>(PaymentFlow);
    const paymentFlow = await flows.save({
      paymentFlowId,
      params: { method: PaymentMethod.GoCardlessDirectDebit, returnUrl },
      form: {
        action: 'start-contribution',
        monthlyAmount: 5,
        period: ContributionPeriod.Monthly,
        payFee: false,
      },
    });
    const signupFlow = await db.getRepository(SignupFlow).save({
      email,
      paymentFlowId: paymentFlow.id,
    });
    onTestFinished(async () => {
      await db.getRepository(SignupFlow).delete(signupFlow.id);
      await flows.delete(paymentFlow.id);
    });
    return signupFlow.id;
  }

  it('sends the confirmation email when the member is back from the redirect', async () => {
    const email = `signup-redirect-${Date.now()}@example.com`;
    const paymentFlowId = `signup-redirect-${Date.now()}`;
    const signupFlowId = await seedRedirectedSignup(email, paymentFlowId);

    // The request shape that has no payment object does not find it
    await expect(
      client.signup.complete({ paymentFlowId })
    ).rejects.toMatchObject({ code: ApiErrorCode.NOT_FOUND });
    expect(await getEmails(email)).toEqual([]);

    await client.signup.complete({ payment: { id: paymentFlowId } });

    expect(await waitForLinkId(email, '/join/confirm-email/')).toBe(
      signupFlowId
    );
  });

  it('has no signup to complete for an unknown redirect', async () => {
    for (const id of ['', `signup-unknown-${Date.now()}`]) {
      await expect(
        client.signup.complete({ payment: { id } })
      ).rejects.toMatchObject({ code: ApiErrorCode.NOT_FOUND });
    }
  });

  it('refuses a payment that a signup cannot start, before anything is stored', async () => {
    const email = `signup-refused-${Date.now()}@example.com`;

    // Only an admin records a manual payment
    await expect(
      client.signup.start({
        email,
        contribution: {
          ...contribution,
          payment: { method: PaymentMethod.Manual },
        },
      })
    ).rejects.toMatchObject({ httpCode: 401 });

    // GoCardless takes no one-time payments
    await expect(
      client.signup.start({
        email,
        oneTimePayment: {
          amount: 20,
          payFee: false,
          payment: { method: PaymentMethod.GoCardlessDirectDebit, returnUrl },
        },
      })
    ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });

    expect(await db.getRepository(SignupFlow).existsBy({ email })).toBe(false);
  });
});
