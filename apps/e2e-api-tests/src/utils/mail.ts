import { waitFor } from './wait.ts';

interface CaughtEmail {
  subject: string;
  to: { address: string }[];
  html?: string;
  text?: string;
}

/**
 * List the emails to a recipient in the test stack's mail catcher
 * @param to The recipient address
 * @returns The emails caught for that recipient
 */
export async function getEmails(to: string): Promise<CaughtEmail[]> {
  if (!process.env.MAIL_PORT) {
    throw new Error('MAIL_PORT must be set');
  }
  const url = `http://localhost:${process.env.MAIL_PORT}/api/email`;
  const emails = (await (await fetch(url)).json()) as CaughtEmail[];
  return emails.filter((email) => email.to.some((t) => t.address === to));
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
  return await waitFor(
    `an email to ${to}`,
    async () =>
      (await getEmails(to)).find((email) => email.html?.includes(bodyContains)),
    15000
  );
}

/**
 * Wait for an email to a recipient that an event sends, e.g. a webhook
 * @param to The recipient address
 * @param subject Text the subject must contain
 */
export async function waitForEmailSubject(
  to: string,
  subject: string
): Promise<void> {
  await waitFor(`an email "${subject}" to ${to}`, async () =>
    (await getEmails(to)).some((email) => email.subject.includes(subject))
  );
}
