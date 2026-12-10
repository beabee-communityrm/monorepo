# Cancelling a recurring contribution

A recurring contribution that is paid by card through Stripe is cancelled in
two ways: the contact or an admin asks for it, or Stripe reports that the
subscription has ended. This page follows both through every part of beabee
they touch. Both end in the same place.

[Contributions and payments](../README.md) explains what a recurring
contribution is. Where GoCardless differs is in
[GoCardless](../gocardless.md#cancelling).

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields a step writes. The
events are the ones beabee handles, in the order Stripe created them.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    alt the contact or an admin cancels
        Note over B,S: 1. The cancellation is requested
        B->>A: POST /contact/me/contribution/cancel
        A->>S: detach card from customer
        A->>S: cancel subscription, at once
        A->>D: contact_payment_account: mandateId cleared
        A->>D: contact_contribution: subscriptionId and<br/>nextAmount cleared, cancelledAt
        A-->>B: 204
        Note over B,S: 2. Stripe reports what was removed
        S->>W: payment_method.detached
        Note over W: no account has this card any more,<br/>nothing written
        S->>W: customer.subscription.deleted
        Note over W: no contact has this subscription,<br/>nothing written
    else the subscription ends at Stripe
        Note over B,S: 1. Stripe reports the subscription as cancelled
        S->>W: customer.subscription.deleted
        W->>S: detach card from customer
        W->>D: contact_payment_account: mandateId cleared
        W->>D: contact_contribution: subscriptionId and<br/>nextAmount cleared, cancelledAt
        Note over B,S: 2. Stripe reports the detached card
        S->>W: payment_method.detached
        Note over W: no account has this card any more,<br/>nothing written
    end
```

Both ways add a `contact.contribution.cancelled` entry to `activity_event`.

**Stripe ends a subscription** when it is cancelled in Stripe's dashboard or
its customer is deleted. It also does after failed payments, if the Stripe
account is set to cancel then (from production logs), see
[Renewals and failed payments](./renewal.md).

**The membership is not ended.** `contact_role` is not written, so the contact
stays a member until the expiry date: the end of the period they paid for plus
the grace period.

**The contact stays an automatic contributor.** The contribution keeps its
provider, amount and period. The account keeps its customer and the kind of
payment method, without the card.

**A Next Amount is dropped.** A schedule that carried it is cancelled with the
subscription.

**The email depends on who cancelled** (from production logs). An instance
without the `cancelled-contribution-no-survey` template sends
`cancelled-contribution` in its place. Admins get `cancelled-member` in every
case, if the instance has that template.

| Cancelled by                        | Email to the contact                    |
| ----------------------------------- | --------------------------------------- |
| Contact or admin                    | `cancelled-contribution-no-survey`      |
| Stripe                              | `cancelled-contribution`                |
| Stripe, after payments kept failing | `cancelled-contribution-payment-failed` |

**The request is not checked.** A second cancellation, or one by a contact
without a contribution, writes `cancelledAt` and the activity entry again.
Cancelling a manual contribution removes its manual account, and with it the
source and reference.

**Starting again** needs a card, because cancelling removed it. The contact
starts as in [Starting a recurring contribution](./start-contribution.md), or
saves a card and then changes the amount or the period, see
[Changing the amount or the period](./update-contribution.md). While they are
still a member, the new subscription first charges on the Renewal Date.
