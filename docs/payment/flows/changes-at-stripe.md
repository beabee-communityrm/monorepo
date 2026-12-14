# Changes made at Stripe

A subscription, a payment method or a customer can disappear at Stripe without
beabee asking: someone cancels a subscription or deletes a customer in
Stripe's dashboard, or a first payment is never authenticated. Stripe reports
it to the webhook app and beabee brings its own records in line. This page
follows each of those reports. No browser and no request to the API app take
part.

[Contributions and payments](../README.md) explains the contribution and the
account. Where GoCardless differs is in
[GoCardless](../gocardless.md#changes-made-at-gocardless).

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields an event writes.
The changes are independent of each other. The events are the ones beabee
handles, in the order Stripe created them.

```mermaid
sequenceDiagram
    box beabee
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over D,S: A subscription is cancelled
    S->>W: customer.subscription.deleted
    W->>S: detach payment method from customer
    W->>D: contact_payment_account: mandateId cleared
    W->>D: contact_contribution: subscriptionId and<br/>nextAmount cleared, cancelledAt
    S->>W: payment_method.detached
    Note over W: no account has this payment method<br/>any more, nothing written

    Note over D,S: The saved payment method is detached
    S->>W: payment_method.detached
    W->>D: contact_payment_account: mandateId cleared

    Note over D,S: A customer is deleted
    S->>W: customer.deleted
    W->>D: contact_payment_account: removed
    opt the customer had a subscription
        S->>W: customer.subscription.deleted
        W->>D: contact_contribution: subscriptionId and<br/>nextAmount cleared, cancelledAt
    end

    Note over D,S: A first payment is not authenticated within a day
    S->>W: invoice.updated
    W->>D: payment: cancelled
    S->>W: invoice.voided
    W->>D: activity_event: contact.payment.cancelled
    S->>W: customer.subscription.updated
    W->>D: contact_contribution: subscriptionId cleared
    W->>D: contact_role: member removed
    Note over W: "contribution didn't start" email sent

    Note over D,S: A payment is refunded
    Note over W,S: no event that beabee handles,<br/>nothing written
```

**A cancelled subscription** is the second way a contribution is cancelled,
see [Cancelling a recurring contribution](./cancel-contribution.md) for what
it leaves and the emails.

**A detached payment method is not a cancellation.** The contribution keeps
its subscription. The next renewal is declined, and the contribution ends when
Stripe gives up on it, see [Renewals and failed payments](./renewal.md).

**A deleted customer** takes its subscriptions with it at Stripe, so the
contribution is cancelled by the report that follows. The account of a contact
who has only made one-time contributions is removed in the same way.

**A first payment that is never authenticated** is the end of a start that
answered `payment-requires-action`, see
[Starting a recurring contribution](./start-contribution.md). The contribution
keeps its provider, amount and period, and the account keeps the saved card.

**A refund is not recorded.** The payment stays successful and the membership
is not changed.

**An object at Stripe is ours only if it links to our rows.** An event for a
customer, subscription or payment method that no account or contribution holds
writes nothing (from production logs).

**When events were missed**, the reconcile command makes the same repairs, see
[Operations](../README.md#operations) (from the code).
