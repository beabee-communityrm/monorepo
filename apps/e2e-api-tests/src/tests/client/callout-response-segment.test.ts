import { BeabeeClient } from '@beabee/client';
import type { Contact } from '@beabee/test-utils/database';
import { superadmin } from '@beabee/test-utils/personas';
import { api } from '@beabee/test-utils/test-data';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { seed } from '#utils/database.ts';

import { CreateCalloutResponseSegmentData } from '../../../../../packages/common/src/types';
import {
  createMinimalTestCalloutResponseAnswers,
  createTestCalloutResponseAnswers,
  testCallout,
} from '../../fixtures/callouts';

describe('CalloutResponseSegment API', () => {
  let client: BeabeeClient;
  let testCalloutSlug: string;
  let testResponseId: string;
  let guests: Contact[];

  beforeAll(async () => {
    // Create authenticated client
    client = new BeabeeClient({
      host: api.host,
      path: api.path,
      token: superadmin.apiKey,
    });

    const callout = await seed.callout(testCallout);
    testCalloutSlug = callout.slug;

    guests = [
      await seed.contact({ lastname: 'Segment Guest 1' }),
      await seed.contact({ lastname: 'Segment Guest 2' }),
    ];
    const response = await seed.calloutResponse({
      calloutId: callout.id,
      number: 1,
      answers: createTestCalloutResponseAnswers('slide1'),
      contactId: guests[0].id,
    });
    testResponseId = response.id;
    await seed.calloutResponse({
      calloutId: callout.id,
      number: 2,
      answers: createMinimalTestCalloutResponseAnswers('slide1'),
      contactId: guests[1].id,
    });
  });

  afterAll(async () => {
    await client.callout.delete(testCalloutSlug);
    for (const guest of guests) {
      await client.contact.delete(guest.id);
    }
  });

  let testSegmentId: string;

  describe('create', () => {
    it('should create a callout response segment', async () => {
      const newSegment: CreateCalloutResponseSegmentData = {
        name: 'Test Segment',
        ruleGroup: {
          condition: 'AND',
          rules: [
            {
              field: 'id',
              operator: 'equal',
              value: [testResponseId],
            },
          ],
        },
        calloutId: testCalloutSlug,
      };

      const createdSegment = await client.callout.segments.create(
        testCalloutSlug,
        newSegment
      );
      testSegmentId = createdSegment.id;
      const items = await client.callout.segments.list(testCalloutSlug);
      expect(items.find((item) => item.id === createdSegment.id)).toBeDefined();
    });
  });

  describe('delete', () => {
    it('should delete a callout response segment', async () => {
      await client.callout.segments.delete(testCalloutSlug, testSegmentId);
      const items = await client.callout.segments.list(testCalloutSlug);
      expect(items.find((item) => item.id === testSegmentId)).toBeUndefined();
    });
  });
});
