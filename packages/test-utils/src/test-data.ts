import testData from '../fixtures/test-data.json' with { type: 'json' };

const host = process.env.BEABEE_AUDIENCE;
if (!host) {
  throw new Error(
    "BEABEE_AUDIENCE isn't set: load the test stack's .env before the tests"
  );
}

/** The test stack's API, at the URL `stack up` wrote to `.env` */
export const api = { host, path: testData.api.path };

export const {
  testUser,
  rateLimitedTestUser,
  oneTimeSignUp,
  newsletterGroups,
  cardInfo,
} = testData;
