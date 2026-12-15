import { superadmin } from '@beabee/test-utils/personas';
import { api } from '@beabee/test-utils/test-data';

import { describe, expect, it } from 'vitest';

import { getEmails, waitForEmail } from '#utils/mail.ts';

describe('Reset password API', () => {
  const foreignUrl = 'https://example.com/elsewhere';

  it('links the reset email to the instance whatever resetUrl is sent', async () => {
    const response = await fetch(`${api.host}${api.path}/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: superadmin.email,
        resetUrl: foreignUrl,
      }),
    });
    expect(response.status).toBe(204);

    await waitForEmail(superadmin.email, `${api.host}/auth/reset-password/`);

    const emails = await getEmails(superadmin.email);
    expect(emails.some((e) => e.html?.includes(foreignUrl))).toBe(false);
  });
});
