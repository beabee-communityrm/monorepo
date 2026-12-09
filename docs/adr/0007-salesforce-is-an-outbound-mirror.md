# Salesforce is an outbound mirror of beabee

beabee keeps a copy of every contact in Salesforce so that the organisation
can work with its members there, including the newsletter opt-ins collected
through beabee's signup. We decided that beabee stays the system of record
and only pushes: Salesforce never feeds changes back, every write sends the
contact's full current state, a failed write is logged and not retried, and
the newsletter provider computes the state it writes instead of reading the
record back. This keeps the integration to one direction with idempotent
writes that the next write or a bulk push repairs.

## Considered Options

- **Bidirectional sync** — rejected; two writers for the same fields need
  conflict rules and inbound webhooks, and nothing in Salesforce has to flow
  back for the organisation's use cases.
- **Salesforce as the newsletter source of truth**, read back on every update
  as the Mailchimp provider does — rejected; Salesforce holds no subscription
  state of its own, only checkboxes beabee sets, so reading them back adds a
  request without adding information.
- **Retry queue for failed writes** — rejected; the writes are idempotent and
  the contact sync has a bulk push, so a missed write is cheaper to repair than
  to queue.

## Consequences

- Contact management keeps working while Salesforce is unreachable; the mirror
  falls behind until the next write or a bulk push.
- Newsletter state that only changes on the Salesforce side, such as an
  unsubscribe handled there, is not visible to beabee.
- The newsletter provider cannot represent `pending`, because no confirmation
  step exists on the Salesforce side; instances must not use it.
- The field contract in [the integration guide](../salesforce-integration.md)
  must match the org, as beabee has no way to discover it.
