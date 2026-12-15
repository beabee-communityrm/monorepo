import {
  CONTACT_MFA_TYPE,
  CreateContactMfaData,
  DeleteContactMfaData,
  LOGIN_CODES,
} from '@beabee/beabee-common';
import { BeabeeClient } from '@beabee/client';
import { superadmin } from '@beabee/test-utils/personas';
import { api } from '@beabee/test-utils/test-data';

import { Secret, TOTP } from 'otpauth';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import { seed } from '#utils/database.ts';

describe('ContactMfa API', () => {
  let client: BeabeeClient;
  let testContactId: string;
  let mfaData: CreateContactMfaData;
  let totp: TOTP;

  beforeAll(async () => {
    // Create client
    client = new BeabeeClient({
      host: api.host,
      path: api.path,
      token: superadmin.apiKey,
    });

    const contact = await seed.contact({ lastname: 'MFA User' });
    testContactId = contact.id;

    // Setup MFA data
    const secret = 'JBSWY3DPEHPK3PXP';
    totp = new TOTP({
      secret: Secret.fromBase32(secret),
    });

    mfaData = {
      type: CONTACT_MFA_TYPE.TOTP,
      secret: secret,
      token: totp.generate(),
    };
  });

  afterAll(async () => {
    // Clean up test contact
    if (testContactId) {
      try {
        await client.contact.delete(testContactId);
      } catch (error) {
        // Ignore error
      }
    }
  });

  afterEach(async () => {
    // Clean up MFA
    if (testContactId) {
      mfaData.token = totp.generate();
      try {
        await client.contact.mfa.delete(testContactId, mfaData);
      } catch (error) {
        // Ignore error
      }
    }
  });

  describe('create', () => {
    it('should create MFA for a contact', async () => {
      mfaData.token = totp.generate();
      await client.contact.mfa.create(testContactId, mfaData);
      const response = await client.contact.mfa.get(testContactId);
      expect(response).toBeDefined();
      expect(response?.type).toBe(CONTACT_MFA_TYPE.TOTP);
    });

    it('should reject invalid token', async () => {
      const invalidMfaData: CreateContactMfaData = {
        ...mfaData,
        token: '000000', // Invalid token
      };

      await expect(
        client.contact.mfa.create(testContactId, invalidMfaData)
      ).rejects.toThrow();
    });
  });

  describe('get', () => {
    it('should get MFA status for a contact', async () => {
      const response = await client.contact.mfa.get(testContactId);
      expect(response).toBeDefined();
      if (response) {
        expect(response.type).toBe(CONTACT_MFA_TYPE.TOTP);
      }
    });

    it('should return null for contact without MFA', async () => {
      const contact = await seed.contact({ lastname: 'No MFA' });

      const response = await client.contact.mfa.get(contact.id);
      expect(response).toBeNull();

      // Clean up
      await client.contact.delete(contact.id);
    });
  });

  describe('delete', () => {
    it('should delete MFA for a contact', async () => {
      // First ensure MFA exists
      mfaData.token = totp.generate();
      const mfa = await client.contact.mfa.get(testContactId);
      if (!mfa?.type) {
        await client.contact.mfa.create(testContactId, mfaData);
      }

      // Then delete it
      const deleteData: DeleteContactMfaData = {
        type: CONTACT_MFA_TYPE.TOTP,
        token: totp.generate(),
      };
      await client.contact.mfa.delete(testContactId, deleteData);

      // Verify it's gone
      const response = await client.contact.mfa.get(testContactId);
      expect(response).toBeNull();
    });

    it('should reject invalid token when deleting', async () => {
      const deleteData: DeleteContactMfaData = {
        type: CONTACT_MFA_TYPE.TOTP,
        token: '000000', // Invalid token
      };

      await expect(
        client.contact.mfa.delete(testContactId, deleteData)
      ).rejects.toThrow();
    });
  });

  describe('error handling', () => {
    it('should return 400 for non-existing contact id', async () => {
      try {
        await client.contact.mfa.get('non-existing-id');
        expect(true).toBe(false);
      } catch (error: any) {
        expect(error.httpCode).toBe(400);
      }
    });
  });
});

describe('Login with MFA', () => {
  const adminClient = new BeabeeClient({
    host: api.host,
    path: api.path,
    token: superadmin.apiKey,
  });
  const client = new BeabeeClient({ host: api.host, path: api.path });
  const passwordTries = Number(process.env.BEABEE_PASSWORDTRIES) || 3;
  const password = 'testPassword123!';
  const secret = 'JBSWY3DPEHPK3PXP';
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  // A code from long ago is outside the accepted window
  const wrongCode = () => totp.generate({ timestamp: Date.now() - 3600000 });
  let contactId: string;
  let email: string;

  beforeEach(async () => {
    const contact = await seed.contact({
      lastname: 'MFA Login',
      password,
      mfaSecret: secret,
    });
    contactId = contact.id;
    email = contact.email;
  });

  afterEach(async () => {
    try {
      await client.auth.logout();
    } catch {
      // Not logged in
    }
    await adminClient.contact.delete(contactId);
  });

  it('locks the account after too many wrong codes', async () => {
    for (let i = 0; i < passwordTries; i++) {
      await expect(
        client.auth.login({ email, password, token: wrongCode() })
      ).rejects.toMatchObject({ code: LOGIN_CODES.INVALID_TOKEN });
    }

    await expect(
      client.auth.login({ email, password, token: totp.generate() })
    ).rejects.toMatchObject({ code: LOGIN_CODES.LOCKED });
  });

  it('keeps failed tries after a correct password without a correct code', async () => {
    for (let i = 0; i < passwordTries - 2; i++) {
      await expect(
        client.auth.login({ email, password: 'wrongPassword123!' })
      ).rejects.toMatchObject({ code: LOGIN_CODES.LOGIN_FAILED });
    }
    await expect(client.auth.login({ email, password })).rejects.toMatchObject({
      code: LOGIN_CODES.REQUIRES_2FA,
    });
    await expect(
      client.auth.login({ email, password, token: wrongCode() })
    ).rejects.toMatchObject({ code: LOGIN_CODES.INVALID_TOKEN });
    await expect(
      client.auth.login({ email, password: 'wrongPassword123!' })
    ).rejects.toMatchObject({ code: LOGIN_CODES.LOGIN_FAILED });

    await expect(
      client.auth.login({ email, password, token: totp.generate() })
    ).rejects.toMatchObject({ code: LOGIN_CODES.LOCKED });
  });
});
