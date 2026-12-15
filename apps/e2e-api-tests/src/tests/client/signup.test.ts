import { BeabeeClient } from '@beabee/client';
import { createAdminClient, createDevClient } from '@beabee/test-utils';
import { api } from '@beabee/test-utils/test-data';

import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { seed } from '#utils/database.ts';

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
