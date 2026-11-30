import { escapeHtml, escapeRegExp } from './string.js';

/**
 * Normalize an email address to ensure emails are compared in a
 * case-insensitive way
 *
 * @param email
 * @returns Normalized email address
 */
export function normalizeEmailAddress(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Whether an email address sent for a contact differs from the one they have
 *
 * @param current The contact's current, normalised email address
 * @param email The email address sent, if any
 * @returns True if an email address was sent and it differs once normalised
 */
export function isNewEmailAddress(
  current: string,
  email: string | undefined
): boolean {
  return !!email && normalizeEmailAddress(email) !== current;
}

/**
 * Extract the domain part of an email address (the part after the @).
 *
 * @param email The email address
 * @returns The domain, or undefined if the email has no domain part
 */
export function getEmailDomain(email: string): string | undefined {
  return email.split('@')[1];
}

/**
 * Replace merge fields in a text string with their corresponding values.
 * Merge fields are in the format *|FIELD_NAME|*.
 *
 * @param text The text containing merge field placeholders
 * @param mergeFields The merge field values to replace
 * @returns The text with merge fields replaced
 */
export function replaceMergeFields(
  text: string,
  mergeFields: Record<string, string>
): string {
  return Object.entries(mergeFields).reduce((result, [field, value]) => {
    const escapedField = escapeRegExp(field);
    return result.replace(
      new RegExp(`\\*\\|${escapedField}\\|\\*`, 'g'),
      () => value
    );
  }, text);
}

/**
 * Replace merge fields in an HTML string, escaping the values so they are
 * inserted as text.
 *
 * @param html The HTML containing merge field placeholders
 * @param mergeFields The merge field values to replace
 * @returns The HTML with merge fields replaced
 */
export function replaceMergeFieldsInHtml(
  html: string,
  mergeFields: Record<string, string>
): string {
  return replaceMergeFields(
    html,
    Object.fromEntries(
      Object.entries(mergeFields).map(([field, value]) => [
        field,
        escapeHtml('' + value),
      ])
    )
  );
}
