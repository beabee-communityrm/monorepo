const host = process.env.BEABEE_AUDIENCE;
if (!host) {
  throw new Error(
    "BEABEE_AUDIENCE isn't set: load the test stack's .env before the tests"
  );
}

/** The test stack's API, at the URL `stack up` wrote to `.env` */
export const api = { host, path: '/api/1.0' };

/** Signup details for the one-time donation specs; the email gets a prefix */
export const oneTimeSignUp = {
  email: '@hogwarts.co.uk',
  firstName: 'Harry',
  lastName: 'Potter',
  password: 'IdenticalCobalt8',
  contributionAmount: '3',
};

/** Stripe's test card that pays without authentication */
export const cardInfo = {
  number: '4242 4242 4242 4242',
  cvv: '111',
  validUntil: '12/35',
};
