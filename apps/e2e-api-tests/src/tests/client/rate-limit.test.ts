import { ContributionPeriod, PaymentMethod } from '@beabee/beabee-common';
import { BeabeeClient, TooManyRequestsError } from '@beabee/client';
import { api, rateLimitedTestUser } from '@beabee/test-utils/test-data';

import { resolve } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestFile } from '#utils/file.ts';

import { FIXTURE_PATH } from '../../env';

describe('Rate Limits', () => {
  let client: BeabeeClient;

  beforeEach(async () => {
    // Create a guest client (unauthenticated)
    client = new BeabeeClient({
      host: api.host,
      path: api.path,
    });

    // Ensure clean state for all rate limiter tests in this file
    await client.fetch.post('/dev/clear-rate-limiter-cache');
  });

  // Add afterEach to logout after every test in this suite
  afterEach(async () => {
    try {
      await client.auth.logout();
    } catch (error) {
      // Ignore logout errors, maybe the user wasn't logged in
    }
  });

  describe('Upload API Rate Limits', () => {
    it('should enforce rate limits for guest users uploading images', async () => {
      const svgPath = resolve(FIXTURE_PATH, '400x600.svg');
      const svgFile = createTestFile(svgPath, 'image/svg+xml');

      // Guest users are limited to 5 requests per hour
      // We'll make 5 requests, they should all succeed
      for (let i = 0; i < 5; i++) {
        const response = await client.upload.image.uploadFile(svgFile);
        expect(response).toBeDefined();
        expect(response.id).toBeDefined();
      }

      // The 6th request should exceed the rate limit
      try {
        await client.upload.image.uploadFile(svgFile);
        // If we reach this point, the test should fail
        expect(true).toBe(false);
      } catch (error) {
        console.error(
          'should enforce rate limits for guest users uploading images',
          error
        );
        expect(error).toBeInstanceOf(TooManyRequestsError);
      }
    });

    it('should allow authenticated users to upload documents', async () => {
      // Log in the user specifically for this test
      await client.auth.login({
        email: rateLimitedTestUser.email,
        password: rateLimitedTestUser.password,
      });

      const pdfPath = resolve(FIXTURE_PATH, 'Lorem-Ipsum.pdf');
      const pdfFile = createTestFile(pdfPath, 'application/pdf');

      // Authenticated users should be able to make more requests (up to 50/hour)
      // We'll test with just 6 requests, which should be well below the limit
      for (let i = 0; i < 6; i++) {
        const response = await client.upload.document.uploadFile(pdfFile);
        expect(response).toBeDefined();
        expect(response.id).toBeDefined();
      }
    });
  });

  describe('Login API Rate Limits', () => {
    it('should enforce rate limits for logins (10 allowed, 11th blocked)', async () => {
      const loginData = {
        email: rateLimitedTestUser.email,
        password: rateLimitedTestUser.password,
      };

      // Log out each time so every login counts against the IP, not the user
      for (let i = 0; i < 10; i++) {
        await client.auth.login(loginData);
        await client.auth.logout();
      }

      await expect(client.auth.login(loginData)).rejects.toThrow(
        TooManyRequestsError
      );
    });
  });

  describe('Signup API Rate Limits', () => {
    it('should enforce rate limits for guest users starting signup (5 allowed, 6th blocked)', async () => {
      const signupData = {
        email: 'rate-limit-test@signup-example.com',
        contribution: {
          amount: 10,
          period: ContributionPeriod.Monthly,
          payFee: false,
          prorate: false,
          paymentMethod: PaymentMethod.StripeCard,
          completeUrl: client.signup.completeUrl,
        },
      };

      // First 5 requests should succeed
      for (let i = 0; i < 5; i++) {
        const response = await client.signup.start({
          ...signupData,
          email: `rate-limit-precise-${i}@signup-example.com`,
        });
        expect(response).toBeDefined();
      }

      // 6th request should be rate limited (HTTP 429)
      try {
        await client.signup.start({
          ...signupData,
          email: 'rate-limit-precise-5@signup-example.com',
        });
        // If we reach this point, the test should fail
        expect(true).toBe(false);
      } catch (error) {
        expect(error).toBeInstanceOf(TooManyRequestsError);
      }
    });

    it('should allow to have separate rate limits for a new user (normally identified by different IP address)', async () => {
      const signupData = {
        email: 'rate-limit-test@signup-example.com',
        contribution: {
          amount: 10,
          period: ContributionPeriod.Monthly,
          payFee: false,
          prorate: false,
          paymentMethod: PaymentMethod.StripeCard,
          completeUrl: client.signup.completeUrl,
        },
      };

      // This should succeed as we cleared the rate limiter cache before the test,
      // but it would be better to use a real different IP address here
      const response = await client.signup.start(signupData);
      expect(response).toBeDefined();
    });
  });
});
