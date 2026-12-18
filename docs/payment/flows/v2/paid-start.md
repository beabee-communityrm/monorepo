# A start that was paid for but not stored

A start with a confirmation token charges the first payment while its request
is still running. If the request fails after Stripe has taken the payment and
before beabee has stored the contribution, the contact has paid for a
subscription that beabee does not know. Stripe's report of the paid invoice
then carries the start out. This page follows that report through every part
of beabee it touches. No browser takes part after the request has failed.

The request is the one of
[Starting a recurring contribution with a confirmation token](./start-contribution.md),
or the confirmation of the email address in
[Joining with a confirmation token](./join.md).
[Contributions and payments](../../README.md) explains what a recurring
contribution is.

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../../README.md#flows). No request can be made to fail on
purpose, so step 1 is from the code. The run left by hand what such a request
leaves: a `payment_flow` row with a token, and at Stripe a subscription on the
contact's customer that names the flow and was paid with that token. Stripe's
CLI, which passes the events on to a local instance, sends each event once, so
the run asked Stripe to send the event again.

## Sequence

The arrows into the database name the table and the fields an event writes.
The numbered lines are the steps the rest of the page refers to. The events
are the ones beabee handles, in the order Stripe created them.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over B,S: 1. A start fails after the payment
    B->>A: POST /contact/me/contribution<br/>(amount, period, payment: method and token)
    A->>D: payment_flow: ID from the token, taken
    A->>D: contact_payment_account: provider, customerId
    A->>S: create subscription that names the flow,<br/>pay it with the token
    Note over A: the request fails
    Note over B,S: 2. Stripe reports the payment
    S->>W: invoice.created
    W->>D: payment: pending
    S->>W: invoice.updated
    W->>D: payment: successful
    S->>W: invoice.paid
    Note over W: the flow was taken less than ten minutes ago,<br/>nothing written
    W-->>S: 400
    S->>W: customer.subscription.updated
    Note over W: nothing written
    Note over B,S: 3. Stripe sends the event again
    S->>W: invoice.paid
    alt less than ten minutes after the flow was taken
        Note over W: nothing written
        W-->>S: 400
    else later
        W->>S: read subscription
        W->>D: payment_flow: date renewed
        W->>D: contact_payment_account: method, mandateId
        W->>D: contact_contribution: subscriptionId, payFee
        W->>S: copy the card's billing address to the customer
        W->>D: contact_contribution: provider, period, monthlyAmount
        W->>D: contact_role: member until<br/>period end plus grace period
        W-->>S: 200
    end
```

No email is sent.

**The subscription names its flow.** A start stores the ID of its
`payment_flow` row on the subscription it creates, and Stripe repeats it on
the invoice. The row holds what the contact asked for: the amount, the period
and the payment method. The paid invoice of a subscription that the contact's
contribution does not have is how the webhook app notices a start that was
not stored.

**The payment is stored at once.** Step 2 stores the payment as successful for
the contact, who is found by the customer: a start stores the customer on the
account before it creates the subscription. The contact is then not a member
and has no contribution, and `activity_event` has no entry for the payment.

**Ten minutes.** The request that took the flow may still be running, and it
would store the same contribution. The flow's date is the time it was taken,
so an `invoice.paid` that arrives within ten minutes of it is answered 400 and
nothing is written. Stripe sends an event again when it is answered with an
error. The first delivery after the ten minutes carries the start out:
`activity_event` gets `contact.contribution-started` and the
`contact.payment.successful` that step 2 left out.

**A start that works gets the same 400** when `invoice.paid` arrives before
its request has stored the subscription. When Stripe sends the event again
the contribution has the subscription, and the event only extends the
membership to the date it already has (from the code).

**Only one delivery carries the start out.** Taking the flow renews its date.
A further delivery of the event finds the subscription on the contribution,
answers 200 and changes nothing but `activity_event`, which gets another
`contact.payment.successful`.

**Only a card that was charged at once** is left for the event. The request
itself removes the subscription and the payment method when it fails before
the payment has succeeded: a card that still waits for its authentication,
and a direct debit, whose payment is only collected days later (from the
code).

**A subscription that is no longer active** is left alone, for example one
the contact's next start has replaced (from the code).

**A contact who has another contribution by then** keeps it. The paid
subscription is removed at Stripe, and the log says that the payment has to
be refunded: beabee does not refund it (from the code).

**A join whose confirmation failed this way** gets the contribution and the
membership from the event too, as the contact exists before the payment. The
signup itself stays unfinished, so the link in the email answers 500 after
ten seconds (from the code).
