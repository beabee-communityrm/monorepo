import { BeabeeClient, UnauthorizedError } from '@beabee/client';
import { createAdminClient } from '@beabee/test-utils';
import { api } from '@beabee/test-utils/test-data';

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

describe('Signup without payment', () => {
  const adminClient = createAdminClient();
  const client = new BeabeeClient({ host: api.host, path: api.path });
  const signupPassword = 'signupPassword123!';
  const contactIds: string[] = [];

  /** Start a signup for the email and open its confirmation link */
  async function signupAndConfirm(email: string): Promise<void> {
    await client.fetch.post('/signup', {
      email,
      password: signupPassword,
      firstname: 'Signup',
      lastname: 'Name',
    });
    const { data: flow } = await client.fetch.get<{ id: string }>(
      `/dev/signup-flow/${encodeURIComponent(email)}`
    );
    await client.signup.confirmEmail(flow.id);
  }

  async function expectLoginFails(
    email: string,
    password: string
  ): Promise<void> {
    await expect(client.auth.login({ email, password })).rejects.toThrow(
      UnauthorizedError
    );
  }

  beforeEach(async () => {
    await client.fetch.post('/dev/clear-rate-limiter-cache');
  });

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

  it('creates a new contact with the signup password and logs in', async () => {
    const email = `signup-new-${Date.now()}@example.com`;
    await signupAndConfirm(email);

    const info = await client.auth.info();
    expect(info.method).toBe('user');
    expect(info.contact?.email).toBe(email);
    contactIds.push(info.contact!.id);

    await client.auth.logout();
    await client.auth.login({ email, password: signupPassword });
    expect((await client.auth.info()).contact?.email).toBe(email);
  });

  it('keeps the password and name of an existing contact with a password and does not log in', async () => {
    const email = `signup-existing-${Date.now()}@example.com`;
    const oldPassword = 'oldPassword123!';
    const contact = await adminClient.contact.create({
      email,
      firstname: 'Old',
      lastname: 'Contact',
      password: oldPassword,
    });
    contactIds.push(contact.id);

    await signupAndConfirm(email);

    expect((await client.auth.info()).method).toBe('none');

    await client.auth.login({ email, password: oldPassword });
    await client.auth.logout();
    await expectLoginFails(email, signupPassword);

    const updated = await adminClient.contact.get(contact.id);
    expect(updated.firstname).toBe('Old');
    expect(updated.lastname).toBe('Contact');
  });

  it('logs in an existing contact without a password but keeps its name and sets no password', async () => {
    const email = `signup-nopassword-${Date.now()}@example.com`;
    const contact = await adminClient.contact.create({
      email,
      firstname: 'Old',
      lastname: 'Contact',
    });
    contactIds.push(contact.id);

    await signupAndConfirm(email);

    const info = await client.auth.info();
    expect(info.method).toBe('user');
    expect(info.contact?.id).toBe(contact.id);

    const updated = await adminClient.contact.get(contact.id);
    expect(updated.firstname).toBe('Old');
    expect(updated.lastname).toBe('Contact');

    await client.auth.logout();
    await expectLoginFails(email, signupPassword);
  });
});
