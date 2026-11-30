import {
  CONTACT_MFA_TYPE,
  GetContactWith,
  type RoleType,
  RoleTypeData,
} from '@beabee/beabee-common';
import { ApiError, BeabeeClient, ContactClient } from '@beabee/client';
import { api, testUser } from '@beabee/test-utils/test-data';

import { Secret, TOTP } from 'otpauth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { query } from '#utils/db.ts';

const password = 'testPassword123!';

/**
 * Log in with a password outside the client, whose cookie store is shared
 * between all instances in a process
 * @returns The session cookie
 */
async function login(email: string): Promise<string> {
  const res = await fetch(`${api.host}${api.path}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  expect(res.ok).toBe(true);
  return res.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

/** Send a request with a session cookie */
function sessionFetch(
  cookie: string,
  method: string,
  path: string,
  body?: object
): Promise<Response> {
  return fetch(`${api.host}${api.path}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: body && JSON.stringify(body),
  });
}

describe('Contact API', () => {
  let contactClient: ContactClient;
  let testContactId: string;

  beforeAll(() => {
    contactClient = new ContactClient({
      host: api.host,
      path: api.path,
      token: testUser.apiKey,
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
    let superadminCookie: string;

    async function createContact(): Promise<{ id: string; email: string }> {
      const contact = await contactClient.create({
        email: `test-cred-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
        firstname: 'Test',
        lastname: 'Credentials',
        password,
      });
      contactIds.push(contact.id);
      return contact;
    }

    async function grantSuperadmin(contactId: string): Promise<void> {
      await query(
        `INSERT INTO contact_role ("contactId", type) VALUES ($1, 'superadmin')`,
        [contactId]
      );
    }

    beforeAll(async () => {
      const admin = await createContact();
      adminId = admin.id;
      const totp = new TOTP({ secret: Secret.fromBase32('JBSWY3DPEHPK3PXP') });
      await contactClient.mfa.create(adminId, {
        type: CONTACT_MFA_TYPE.TOTP,
        secret: 'JBSWY3DPEHPK3PXP',
        token: totp.generate(),
      });
      await contactClient.role.update(adminId, RoleTypeData.ADMIN, {
        dateAdded: new Date(),
        dateExpires: null,
      });

      superadminId = (await createContact()).id;
      await grantSuperadmin(superadminId);

      memberId = (await createContact()).id;

      const superadminCaller = await createContact();
      await grantSuperadmin(superadminCaller.id);
      superadminCookie = await login(superadminCaller.email);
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
      const res = await sessionFetch(
        superadminCookie,
        'PATCH',
        `/contact/${adminId}`,
        { email }
      );
      expect(res.status).toBe(200);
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
        token: testUser.apiKey,
        headers: { 'x-contact-id': adminId },
      });

      await expect(
        ownClient.contact.mfa.delete(adminId, { type: CONTACT_MFA_TYPE.TOTP })
      ).rejects.toMatchObject({ httpCode: 400 });
      expect(await contactClient.mfa.get(adminId)).toBeTruthy();
    });
  });

  describe('own email address and password', () => {
    const contactIds: string[] = [];

    async function createContact(
      withPassword = true
    ): Promise<{ id: string; email: string }> {
      const contact = await contactClient.create({
        email: `test-own-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
        firstname: 'Test',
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
      const contact = await createContact();
      const cookie = await login(contact.email);
      const newPassword = 'changedPassword123!';

      for (const currentPassword of [undefined, 'wrongPassword123!']) {
        const res = await sessionFetch(cookie, 'PATCH', '/contact/me', {
          password: newPassword,
          currentPassword,
        });
        expect(res.status).toBe(401);
      }

      const res = await sessionFetch(cookie, 'PATCH', '/contact/me', {
        password: newPassword,
        currentPassword: password,
      });
      expect(res.status).toBe(200);
    });

    it('needs the current password to change the email address', async () => {
      const contact = await createContact();
      const cookie = await login(contact.email);
      const email = `changed-${contact.email}`;

      for (const currentPassword of [undefined, 'wrongPassword123!']) {
        const res = await sessionFetch(cookie, 'PATCH', '/contact/me', {
          email,
          currentPassword,
        });
        expect(res.status).toBe(401);
      }

      const res = await sessionFetch(cookie, 'PATCH', '/contact/me', {
        email,
        currentPassword: password,
      });
      expect(res.status).toBe(200);
      expect((await contactClient.get(contact.id)).email).toBe(email);
    });

    it('needs no current password to change the name', async () => {
      const contact = await createContact();
      const cookie = await login(contact.email);

      const res = await sessionFetch(cookie, 'PATCH', '/contact/me', {
        email: contact.email,
        firstname: 'Renamed',
      });
      expect(res.status).toBe(200);
    });

    it('needs no current password to set the first password', async () => {
      const contact = await createContact(false);
      const ownClient = new BeabeeClient({
        host: api.host,
        path: api.path,
        token: testUser.apiKey,
        headers: { 'x-contact-id': contact.id },
      });

      await expect(
        ownClient.contact.update('me', { password })
      ).resolves.toBeDefined();
    });

    it("logs the contact's other sessions out on a password change", async () => {
      const contact = await createContact();
      const cookie = await login(contact.email);
      const otherCookie = await login(contact.email);

      const res = await sessionFetch(cookie, 'PATCH', '/contact/me', {
        password: 'changedPassword123!',
        currentPassword: password,
      });
      expect(res.status).toBe(200);

      expect((await sessionFetch(cookie, 'GET', '/contact/me')).status).toBe(
        200
      );
      expect(
        (await sessionFetch(otherCookie, 'GET', '/contact/me')).status
      ).toBe(401);
    });

    it("logs the contact's sessions out on a password reset", async () => {
      const contact = await createContact();
      const cookie = await login(contact.email);

      await sessionFetch('', 'POST', '/reset-password', {
        email: contact.email,
        resetUrl: `${api.host}/auth/reset-password`,
      });
      const [flow] = await query<{ id: string }>(
        'SELECT id FROM reset_security_flow WHERE "contactId" = $1',
        [contact.id]
      );
      const res = await sessionFetch('', 'PUT', `/reset-password/${flow.id}`, {
        password: 'changedPassword123!',
      });
      expect(res.status).toBe(204);

      expect((await sessionFetch(cookie, 'GET', '/contact/me')).status).toBe(
        401
      );
    });
  });
});
