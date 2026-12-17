# Salesforce integration

beabee mirrors contacts into Salesforce. Each contact owns one
`beabee_Profile__c` record, addressed through the external ID field
`beabeeID_bee__c`, which holds the beabee contact ID. Salesforce links the
profile to a `Contact` with its own flow; beabee never writes to `Contact`.

Two providers write to the profile and can run together or alone:

| Provider | Enabled by | Writes |
| --- | --- | --- |
| Contact sync | `BEABEE_CONTACTSYNC_PROVIDER=salesforce` | Identity, dates, admin link, postal address |
| Newsletter | `BEABEE_NEWSLETTER_PROVIDER=salesforce` | Identity, newsletter groups, double opt-in date |

beabee is the system of record. The mirror is outbound only: nothing in
Salesforce is read back into beabee, and a change made in Salesforce is
overwritten by the next write. See
[ADR-0007](adr/0007-salesforce-is-an-outbound-mirror.md) for the reasoning.

## Configuration

Each provider takes the token endpoint of a Salesforce Connected App and its
client credentials (`BEABEE_CONTACTSYNC_SETTINGS_*` and
`BEABEE_NEWSLETTER_SETTINGS_*` in `.env.example`). Both providers may use the
same app. The app's run-as user needs create, read, update and delete access
to `beabee_Profile__c` and all of its fields listed below. The health check on
the integration card reads the object's basic information, so it needs no
further permission.

The REST API version is a constant in `packages/core/src/lib/salesforce.ts`,
because the request and response handling are written for it. Bumping it is
a code change that must be verified against a sandbox.

On a Salesforce instance the `newsletter-default-status` option must stay
`none`. The provider treats `pending` as not subscribed and nothing in
Salesforce ever moves a contact on from it; see
[newsletter state](#newsletter-state).

## Profile fields

Every write sends the contact's full current state, so a missed write is
repaired by the next one. Text values are cut to the field lengths below.

| Field | Written by | Value |
| --- | --- | --- |
| `beabeeID_bee__c` | both (as the record key) | beabee contact ID |
| `Name` (80) | both | `firstname lastname`, or the email when both are empty |
| `EMail_bee__c` | both | email |
| `FirstName_bee__c` (40) | both | firstname |
| `LastName_bee__c` (50) | both | lastname |
| `Sync_Status__c` | both | always `Updated` |
| `ProfileCreateDate_bee__c` | contact sync | `joined` |
| `FirstLogin_bee__c` | contact sync | `joined` |
| `LastSeen_bee__c` | contact sync | `lastSeen`, or empty |
| `beabeeProfileLink_bee__c` | contact sync | link to the contact in the beabee admin |
| `MailingStreet_bee__c` (100) | contact sync | delivery address lines 1 and 2 |
| `MailingCity_bee__c` (100) | contact sync | delivery address city |
| `MailingPostcode_bee__c` (12) | contact sync | delivery address postcode |
| `MailingCountry_bee__c` (100) | contact sync | delivery address country |
| `utm_source__c` (100) | contact sync, on creation only | `utm_source` of the signup |
| `utm_medium__c` (100) | contact sync, on creation only | `utm_medium` of the signup |
| `utm_campaign__c` (100) | contact sync, on creation only | `utm_campaign` of the signup |
| `Spotlight_bee__c` | newsletter | member of the `spotlight` group |
| `Receive_Updates__c` | newsletter | member of the `updates` group |
| `DOIDate_bee__c` | newsletter | date the contact became subscribed |

`Name` and `EMail_bee__c` are required to create a profile, which is why the
newsletter provider writes the identity fields as well: whichever provider
writes first creates the record.

`Sync_Status__c` has no default value and the Salesforce flow that links the
profile to a `Contact` only runs when it is `New` or `Updated`. Every write
therefore sets it to `Updated`; the flow sets it to `Matched` or
`Needs Review` when it is done.

The contact sync writes on contact creation and whenever one of the mirrored
contact or profile fields changes. `lastSeen` is written to the database
directly on login and is picked up by the next write. The `utm_*` fields hold
the origin the join page recorded when the signup started; they are written
once, when the profile is created, and stay empty for contacts created
without a signup.

## Newsletter state

The newsletter groups are fixed in the provider: `spotlight` and `updates`,
each backed by a checkbox on the profile. beabee caches the provider's groups
in the `newsletter-groups` option and the signup drops any group that is not
in the cache, so fill it once after switching the provider on:

```bash
yarn workspace @beabee/backend-cli start sync newsletters refresh-cached-groups --danger
```

`DOIDate_bee__c` is set to the current date when a contact's status changes to
`subscribed` from any other status. Since beabee is the only writer, the
provider computes the resulting state from the update and does not read the
record back; reading a profile reports `subscribed` when the date is set and
`none` otherwise.

What the mirror does not represent:

- **`pending`** is treated as not subscribed: groups are written, the date is
  not. Unlike a provider that sends its own confirmation mail, Salesforce never
  moves the contact on, so beabee must not put contacts into `pending` on a
  Salesforce instance.
- **Unsubscribing** leaves the checkboxes and the date as they are.
- **Contacts with status `none`** are not sent to the newsletter provider at
  all. The contact sync still creates their profile.

## Deletion

When a contact is permanently deleted, its profile is deleted. The contact
sync owns this; the newsletter provider only deletes when it is the sole
Salesforce provider. The `Contact` that the Salesforce flow created stays and
loses its link to the profile.

## Backfilling

The contact sync has a bulk path that upserts profiles through the sObject
Collections resource, 200 records per request:

```bash
yarn workspace @beabee/backend-cli start sync contact-sync-service push --danger
yarn workspace @beabee/backend-cli start sync contact-sync-service push --danger --contactIds <id> <id>
```

Upserts are idempotent, so the same command repairs the mirror after an
outage.

The newsletter provider's bulk path writes the same fields the same way. A
bulk upsert carries no status change, so it never sets the opt-in date: a
contact that is already subscribed when the provider is switched on gets no
opt-in date until their status changes. On a Salesforce instance
`sync newsletter-service reconcile` only takes the `new-contacts` fix, which
upserts the subscribed and pending contacts whose profile has no newsletter
state (no opt-in date and no group); beabee is the source of that state, so
there is nothing to correct in beabee from it. Without `new-contacts` it stops
before any Salesforce call, which makes the hourly cron job free on Salesforce
instances.

## Testing against a sandbox

The providers are not mocked in tests; verify changes against a Salesforce
sandbox with the credentials in your `.env`. Keep in mind:

- The flow creates a `Contact` for every profile it matches. Deleting the
  profile does not remove that `Contact`, so delete it separately, checking its
  email and creation date before doing so.
- Before pointing an instance at a new org, compare the fields above with the
  object's describe output (`GET sobjects/beabee_Profile__c/describe`). A field
  that is missing in the org fails the whole write with `INVALID_FIELD`.
