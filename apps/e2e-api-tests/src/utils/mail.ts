import { waitFor } from './wait.ts';

interface CaughtEmail {
  to: { address: string }[];
  html?: string;
  text?: string;
}

/**
 * Wait for an email to a recipient in the test stack's mail catcher
 * @param to The recipient address
 * @param bodyContains Text the email's HTML must contain
 * @returns The first matching email caught for that recipient
 */
export async function waitForEmail(
  to: string,
  bodyContains: string
): Promise<CaughtEmail> {
  if (!process.env.MAIL_PORT) {
    throw new Error('MAIL_PORT must be set');
  }
  const url = `http://localhost:${process.env.MAIL_PORT}/api/email`;

  return await waitFor(
    `an email to ${to}`,
    async () => {
      const emails = (await (await fetch(url)).json()) as CaughtEmail[];
      return emails.find(
        (email) =>
          email.to.some((t) => t.address === to) &&
          email.html?.includes(bodyContains)
      );
    },
    15000
  );
}
