export const SYNC_NEWSLETTER_RECONCILE_TESTS = [
  'status',
  'groups',
  'active-member-tag',
  'active-user-tag',
  'missing-contacts',
  'new-contacts',
] as const;

export const SYNC_PAYMENT_SERVICE_RECONCILE_TESTS = [
  'subscriptions',
  'payments',
  'missing-payments',
  'mandates',
  'customers',
] as const;

export const SYNC_REMOVE_CONTACTS_SERVICES = [
  'newsletter-service',
  'contact-sync-service',
  'idp',
] as const;
