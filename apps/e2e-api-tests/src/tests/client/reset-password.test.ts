import { api, testUser } from '@beabee/test-utils/test-data';

import { describe, expect, it } from 'vitest';

import { waitForEmail } from '#utils/mail.ts';

describe('Reset password API', () => {
  it('links the reset email to the instance whatever resetUrl is sent', async () => {
    const response = await fetch(`${api.host}${api.path}/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: testUser.email,
        resetUrl: 'https://example.com/elsewhere',
      }),
    });
    expect(response.status).toBe(204);

    const email = await waitForEmail(
      testUser.email,
      `${api.host}/auth/reset-password/`
    );
  });
});
