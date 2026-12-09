# Renewals and failed payments

After a start nothing more comes from the contact. Stripe collects each
renewal by itself and reports what happened to the webhook app, and those
reports are the only thing that stores a payment or extends a membership. This
page follows one renewal of a recurring contribution, paid and not paid. No
browser and no request to the API app take part.

[Contributions and payments](../README.md) explains what a recurring
contribution, the Renewal Date and the grace period are. Where GoCardless
differs is in [GoCardless](../gocardless.md#renewals-and-failed-payments).

A statement marked "from the code" was not seen in a run, see
[Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields an event writes.
The numbered lines are the steps the rest of the page refers to. The events
are the ones beabee handles, in the order Stripe created them; an
`invoice.updated` that changes nothing is left out. `activity_event` appears
only where an entry is all an event causes.

```mermaid
sequenceDiagram
    box beabee
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over D,S: 1. The period ends, Stripe creates the renewal invoice
    S->>W: invoice.created
    W->>D: payment: draft, type recurring
    S->>W: customer.subscription.updated
    Note over W: nothing written
    Note over D,S: 2. About an hour later, Stripe charges the invoice
    alt paid by card
        S->>W: invoice.updated
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: contact_role: member until the end of<br/>the paid period plus grace period
        opt the payment equals the Next Amount
            W->>D: contact_contribution: monthlyAmount,<br/>nextAmount cleared
        end
    else paid by direct debit
        S->>W: invoice.updated
        W->>D: payment: pending
        S->>W: invoice.updated
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: contact_role and contact_contribution,<br/>as for a card
    else declined
        S->>W: invoice.updated
        W->>D: payment: pending
        S->>W: customer.subscription.updated
        Note over W: nothing written
        S->>W: invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
    end
    Note over D,S: 3. Stripe tries a declined payment again
    loop each attempt, days apart
        alt paid
            S->>W: invoice.updated
            W->>D: payment: successful
            S->>W: invoice.paid
            W->>D: contact_role and contact_contribution,<br/>as in step 2
        else declined
            S->>W: invoice.payment_failed
            W->>D: activity_event: contact.payment.failed
        end
    end
    Note over D,S: 4. Stripe gives up after the last attempt
    alt the Stripe account cancels the subscription
        S->>W: customer.subscription.deleted
        Note over W: the contribution is cancelled
    else the Stripe account leaves it unpaid
        S->>W: customer.subscription.updated
        Note over W: nothing written
    end
```

No email is sent for a renewal, whether it is paid or not.

**A payment is a Stripe invoice.** Its ID is the payment's ID in beabee, and
its date is the day the invoice was created (from the code). The invoice's
status decides the payment's:

| Invoice status  | Payment status | Meaning                              |
| --------------- | -------------- | ------------------------------------ |
| `draft`         | Draft          | Announced by Stripe, not yet charged |
| `open`          | Pending        | Being collected                      |
| `paid`          | Successful     | Confirmed                            |
| `void`          | Cancelled      | Withdrawn                            |
| `uncollectible` | Failed         | Could not be collected               |

**A declined renewal does not end the contribution**, and it does not write
`contact_role`. The membership runs out on the date the last paid invoice
wrote, the end of its period plus the grace period, so the contact stays a
member through the first attempts.

**A new card is charged at the next attempt.** A contact who replaces the card
while the renewal is failing does not pay at once, see
[Changing the payment method](./update-payment-method.md).

**Cancelling while a renewal is failing** stops the attempts. The invoice
stays open at Stripe, so its payment stays pending.

**How often Stripe tries again, and what it does then, is set in the Stripe
account.** A subscription that Stripe cancels ends the contribution as in
[Cancelling a recurring contribution](./cancel-contribution.md), with the
email for failed payments (from the code). A subscription that is left unpaid
stays on the contribution. Once the membership has run out, a start or a
switch cancels it, see
[Switching to another kind of payment method](./switch-payment-method.md).

**The tax rate follows the instance's setting.** When the draft invoice of a
renewal arrives, beabee brings its tax rate, and that of its subscription, in
line with the setting (from the code).
