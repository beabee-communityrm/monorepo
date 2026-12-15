import {
  CONTACT_MFA_TYPE,
  GetContactWith,
  type RoleType,
} from '@beabee/beabee-common';
import { ApiError, BeabeeClient, ContactClient } from '@beabee/client';
import type { Contact } from '@beabee/test-utils/database';
import { superadmin } from '@beabee/test-utils/personas';
import type { ContactFactoryOptions } from '@beabee/test-utils/seed';
import { api } from '@beabee/test-utils/test-data';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { seed } from '#utils/database.ts';
import { waitForLinkId } from '#utils/mail.ts';

const password = 'testPassword123!';

/**
 * Log in with a password outside the client, whose cookie store is shared
 * between all instances in a process, so each session stays separate
 * @returns A client that sends only this session's cookie
 */
async function login(email: string): Promise<BeabeeClient> {
  const res = await fetch(`${api.host}${api.path}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  expect(res.ok).toBe(true);
  const cookie = res.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
  return new BeabeeClient({
    host: api.host,
    path: api.path,
    credentials: 'omit',
    headers: { Cookie: cookie },
  });
}

describe('Contact API', () => {
  let contactClient: ContactClient;
  let testContactId: string;

  beforeAll(() => {
    contactClient = new ContactClient({
      host: api.host,
      path: api.path,
      token: superadmin.apiKey,
    });
  });

  describe('create', () => {
    it('should create a new contact', async () => {
      const newContact = {
        email: `test-${Date.now()}@example.com`,
        firstname: 'Test',
        lastname: 'User',
        password: 'testPassword123!',
      };

      const response = await contactClient.create(newContact);
      testContactId = response.id;

      expect(response).toBeDefined();
      expect(response.id).toBeDefined();
      expect(response.email).toBe(newContact.email);
      expect(response.firstname).toBe(newContact.firstname);
      expect(response.lastname).toBe(newContact.lastname);
      expect(response.displayName).toBe(
        `${newContact.firstname} ${newContact.lastname}`
      );
      expect(response.joined).toBeInstanceOf(Date);
    });
  });

  it('should return 400 for non-existing contact id with client', async () => {
    try {
      await contactClient.get('non-existing-id');
      // If we reach this point, the test should fail
      expect(true).toBe(false);
    } catch (error) {
      if (error instanceof ApiError) {
        expect(error.httpCode).toBe(400);
      }
    }
  });

  it('should successfully list contacts', async () => {
    const response = await contactClient.list({});

    // Check response structure
    expect(response).toBeDefined();
    expect(response).toHaveProperty('total');
    expect(response).toHaveProperty('offset');
    expect(response).toHaveProperty('count');
    expect(response).toHaveProperty('items');
    expect(Array.isArray(response.items)).toBe(true);

    // Check first item properties if exists
    if (response.items.length > 0) {
      const firstContact = response.items[0];
      expect(firstContact).toHaveProperty('id');
      expect(firstContact).toHaveProperty('email');
      expect(firstContact).toHaveProperty('firstname');
      expect(firstContact).toHaveProperty('lastname');
      expect(firstContact).toHaveProperty('joined');
      expect(firstContact).toHaveProperty('activeRoles');
      expect(firstContact).toHaveProperty('displayName');
      expect(Array.isArray(firstContact.activeRoles)).toBe(true);
    }
  });

  it('filters contacts by idpLinked', async () => {
    const byLink = (value: boolean) =>
      contactClient.list({
        rules: {
          condition: 'AND',
          rules: [{ field: 'idpLinked', operator: 'equal', value: [value] }],
        },
      });
    const [all, linked, unlinked] = await Promise.all([
      contactClient.list({}),
      byLink(true),
      byLink(false),
    ]);
    expect(linked.total + unlinked.total).toBe(all.total);
  });

  describe('get', () => {
    it('should get a contact by id', async () => {
      const response = await contactClient.get(testContactId);

      expect(response).toBeDefined();
      expect(response.id).toBe(testContactId);
      expect(response.displayName).toBeDefined();
    });

    it('should get a contact with roles', async () => {
      const response = await contactClient.get(testContactId, [
        GetContactWith.Roles,
      ]);

      expect(response).toBeDefined();
      expect(response.id).toBe(testContactId);
      expect(response.roles).toBeDefined();
      expect(Array.isArray(response.roles)).toBe(true);
    });
  });

  describe('update', () => {
    it('should update a contact', async () => {
      const updateData = {
        firstname: 'Updated',
        lastname: 'Name',
      };

      const response = await contactClient.update(testContactId, updateData);

      expect(response).toBeDefined();
      expect(response.firstname).toBe(updateData.firstname);
      expect(response.lastname).toBe(updateData.lastname);
      expect(response.displayName).toBe(
        `${updateData.firstname} ${updateData.lastname}`
      );
    });
  });

  describe('delete', () => {
    it('should delete a contact', async () => {
      await expect(
        contactClient.delete(testContactId)
      ).resolves.toBeUndefined();
      await expect(contactClient.get(testContactId)).rejects.toThrow();
    });
  });

  describe('credentials of admins', () => {
    const contactIds: string[] = [];
    let adminId: string;
    let superadminId: string;
    let memberId: string;
    let superadminClient: BeabeeClient;

    async function addContact(
      options: ContactFactoryOptions = {}
    ): Promise<Contact> {
      const contact = await seed.contact({
        lastname: 'Credentials',
        password,
        ...options,
      });
      contactIds.push(contact.id);
      return contact;
    }

    beforeAll(async () => {
      adminId = (
        await addContact({
          roles: [{ type: 'admin' }],
          mfaSecret: 'JBSWY3DPEHPK3PXP',
        })
      ).id;
      superadminId = (await addContact({ roles: [{ type: 'superadmin' }] })).id;
      memberId = (await addContact()).id;

      const superadminCaller = await addContact({
        roles: [{ type: 'superadmin' }],
      });
      superadminClient = await login(superadminCaller.email);
    });

    afterAll(async () => {
      for (const id of contactIds) {
        await contactClient.delete(id);
      }
    });

    it('an admin cannot change the email or password of an admin', async () => {
      for (const id of [adminId, superadminId]) {
        await expect(
          contactClient.update(id, { email: `changed-${id}@example.com` })
        ).rejects.toMatchObject({ httpCode: 401 });
        await expect(
          contactClient.update(id, { password: 'changedPassword123!' })
        ).rejects.toMatchObject({ httpCode: 401 });
      }
    });

    it("an admin cannot delete an admin's MFA", async () => {
      await expect(
        contactClient.mfa.delete(adminId, { type: CONTACT_MFA_TYPE.TOTP })
      ).rejects.toMatchObject({ httpCode: 401 });
      expect(await contactClient.mfa.get(adminId)).toBeTruthy();
    });

    it('an admin can change the email and password of a member', async () => {
      const email = `changed-${memberId}@example.com`;
      const updated = await contactClient.update(memberId, {
        email,
        password: 'changedPassword123!',
      });
      expect(updated.email).toBe(email);
    });

    it("a superadmin can change an admin's email", async () => {
      const email = `changed-${adminId}@example.com`;
      await superadminClient.contact.update(adminId, { email });
      expect((await contactClient.get(adminId)).email).toBe(email);
    });

    it('an admin cannot grant superadmin when creating a contact', async () => {
      const contact = (role: RoleType) => ({
        email: `test-cred-${role}-${Date.now()}@example.com`,
        firstname: 'Test',
        lastname: 'Credentials',
        roles: [{ role, dateAdded: new Date(), dateExpires: null }],
      });

      await expect(
        contactClient.create(contact('superadmin'))
      ).rejects.toMatchObject({ httpCode: 401 });

      const admin = await contactClient.create(contact('admin'));
      contactIds.push(admin.id);
      expect(admin.activeRoles).toContain('admin');
    });

    it('an admin needs a token to delete their own MFA by ID', async () => {
      const ownClient = new BeabeeClient({
        host: api.host,
        path: api.path,
        token: superadmin.apiKey,
        headers: { 'x-contact-id': adminId },
      });

      await expect(
        ownClient.contact.mfa.delete(adminId, { type: CONTACT_MFA_TYPE.TOTP })
      ).rejects.toMatchObject({ httpCode: 400 });
      expect(await contactClient.mfa.get(adminId)).toBeTruthy();
    });
  });

  describe('own password', () => {
    const contactIds: string[] = [];

    async function addContact(withPassword = true): Promise<Contact> {
      const contact = await seed.contact({
        lastname: 'Own',
        ...(withPassword && { password }),
      });
      contactIds.push(contact.id);
      return contact;
    }

    afterAll(async () => {
      for (const id of contactIds) {
        await contactClient.delete(id);
      }
    });

    it('needs the current password to change the password', async () => {
      const contact = await addContact();
      const session = await login(contact.email);
      const newPassword = 'changedPassword123!';

      for (const current of [{}, { currentPassword: 'wrongPassword123!' }]) {
        await expect(
          session.contact.update('me', { password: newPassword, ...current })
        ).rejects.toMatchObject({ httpCode: 401 });
      }

      await expect(
        session.contact.update('me', {
          password: newPassword,
          currentPassword: password,
        })
      ).resolves.toBeDefined();
    });

    it('needs no current password to change the name', async () => {
      const contact = await addContact();
      const session = await login(contact.email);

      await expect(
        session.contact.update('me', {
          email: contact.email,
          firstname: 'Renamed',
        })
      ).resolves.toBeDefined();
    });

    it('needs no current password to set the first password', async () => {
      const contact = await addContact(false);
      const ownClient = new BeabeeClient({
        host: api.host,
        path: api.path,
        token: superadmin.apiKey,
        headers: { 'x-contact-id': contact.id },
      });

      await expect(
        ownClient.contact.update('me', { password })
      ).resolves.toBeDefined();
    });

    it("logs the contact's other sessions out on a password change", async () => {
      const contact = await addContact();
      const session = await login(contact.email);
      const otherSession = await login(contact.email);

      await session.contact.update('me', {
        password: 'changedPassword123!',
        currentPassword: password,
      });

      await expect(session.contact.get('me')).resolves.toBeDefined();
      await expect(otherSession.contact.get('me')).rejects.toMatchObject({
        httpCode: 401,
      });
    });

    it("logs the contact's sessions out on a password reset", async () => {
      const contact = await addContact();
      const session = await login(contact.email);
      const guest = new BeabeeClient({
        host: api.host,
        path: api.path,
        credentials: 'omit',
      });

      await guest.resetSecurity.resetPasswordBegin(contact.email);
      const flowId = await waitForLinkId(
        contact.email,
        '/auth/reset-password/'
      );
      await guest.resetSecurity.resetPasswordComplete(
        flowId,
        'changedPassword123!'
      );

      await expect(session.contact.get('me')).rejects.toMatchObject({
        httpCode: 401,
      });
    });
  });
});
