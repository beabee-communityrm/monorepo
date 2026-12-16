import type { Persona } from './types/seed.ts';

/** Superadmin with an API key: the account the API tests act as */
export const superadmin = {
  id: 'c1cb1ceb-0c70-4079-bcd5-d4abefc82790',
  email: 'api_test@beabee.io',
  firstname: 'Alex',
  lastname: 'Morgan',
  password: 'playWRIGHT09!',
  apiKey: 'e987c4eddb30e70e_f849e415db77a2057930e546ac5d0ce50cc1cc7f0a075a3b',
} satisfies Persona;

/** A member with an active membership and no contribution */
export const member = {
  id: '824cd4eb-8888-45b4-8d27-5e96570d14e8',
  email: 'api_ratelimittest@beabee.io',
  firstname: 'Jamie',
  lastname: 'Fischer',
  password: 'playWRIGHT09!',
} satisfies Persona;
