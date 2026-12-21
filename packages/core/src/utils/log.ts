import axios, { AxiosError } from 'axios';
import winston from 'winston';

const MAX_LOGGED_BODY_LENGTH = 1024;

/**
 * Turn a response body into a string short enough to log.
 *
 * @param data The response body
 * @returns The body as a string, cut to about 1 KB
 */
export function truncateForLog(data: unknown): string | undefined {
  if (data === undefined) return undefined;
  const str = typeof data === 'string' ? data : JSON.stringify(data);
  return str.length > MAX_LOGGED_BODY_LENGTH
    ? str.slice(0, MAX_LOGGED_BODY_LENGTH) + '…'
    : str;
}

/**
 * The parts of an axios error that are safe to log. Leaves out the request
 * config and headers, which carry API keys and bearer tokens, and the query
 * string, which can too.
 *
 * @param error The axios error
 * @returns A summary of the failed request
 */
export function summarizeAxiosError(error: AxiosError) {
  const url = error.config && axios.getUri(error.config).split('?')[0];
  return {
    method: error.config?.method?.toUpperCase(),
    url,
    status: error.response?.status,
    code: error.code,
    data: truncateForLog(error.response?.data),
  };
}

/**
 * Winston format that reduces axios errors to a safe summary, whether the error
 * was passed as the log metadata (winston spreads its properties into the log
 * entry) or nested one level inside it.
 */
export const axiosErrorFormat = winston.format((info) => {
  // Build a new entry: for log.error(err) the entry is the error object itself,
  // which the caller may still use after logging
  const { isAxiosError, config, request, response, status, ...rest } = info;
  const out: winston.Logform.TransformableInfo = isAxiosError
    ? {
        ...rest,
        stack: info.stack,
        // The entry has the axios error's own properties
        ...summarizeAxiosError(info as unknown as AxiosError),
      }
    : { ...info };
  for (const [key, value] of Object.entries(out)) {
    if (axios.isAxiosError(value)) {
      out[key] = { message: value.message, ...summarizeAxiosError(value) };
    }
  }
  return out;
});

const REDACTED_KEYS = new Set([
  'password',
  'firstname',
  'lastname',
  'fname',
  'lname',
  'telephone',
  'deliveryaddress',
  'recipients',
]);

const EMAIL_KEYS = new Set(['email', 'email_address']);

/**
 * Mask an email address for logging, keeping the first and last letter of the
 * local part and the domain: jane.doe@gmail.com → j******e@gmail.com
 *
 * @param email The email address
 * @returns The masked email address
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '[redacted]';
  const local = email.slice(0, at);
  const masked =
    local.length <= 2
      ? local[0] + '*'
      : local[0] + '*'.repeat(local.length - 2) + local.slice(-1);
  return masked + email.slice(at);
}

/**
 * Mask every email address in a text, as maskEmail does
 *
 * @param text The text
 * @returns The text with its email addresses masked
 */
export function maskEmails(text: string): string {
  return text.replace(/[^\s@"]+@[^\s@"]+/g, maskEmail);
}

function redact(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  // Only plain objects, leave errors, dates and class instances alone. The
  // depth limit guards against circular objects
  if (typeof value !== 'object' || value?.constructor !== Object || depth > 10)
    return value;

  // Spread keeps the symbol keys winston reads the level from
  const out: Record<string, unknown> = { ...value };
  for (const [key, v] of Object.entries(out)) {
    const lowerKey = key.toLowerCase();
    out[key] = EMAIL_KEYS.has(lowerKey)
      ? typeof v === 'string'
        ? maskEmail(v)
        : '[redacted]'
      : REDACTED_KEYS.has(lowerKey)
        ? '[redacted]'
        : redact(v, depth + 1);
  }
  return out;
}

/**
 * Winston format that masks the values of keys that hold credentials or
 * personal details, at any depth of the log metadata. It can't see values
 * interpolated into the message string: log ids there instead.
 */
export const redactFormat = winston.format(
  // redact returns a copy of the same plain object, so it is still an entry
  (info) => redact(info) as winston.Logform.TransformableInfo
);
