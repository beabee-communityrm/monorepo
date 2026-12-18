# A one-time contribution by a contact

A contact who is logged in makes a one-time contribution and pays by card or
SEPA direct debit through Stripe. This page follows that path through every
part of beabee it touches. It has the two requests of a start: one before the
payment method is saved at Stripe, and one after it, which charges the amount
there and then.

The payment on this page is set up with a SetupIntent. Both frontends take it
with a confirmation token instead, see [A one-time contribution with a
confirmation token](./v2/one-time-contribution.md).

[Contributions and payments](../README.md) explains what a one-time
contribution is. A visitor without an account pays the same way at a signup,
see
[A one-time contribution without an account](./one-time-contribution-visitor.md).
GoCardless takes no one-time contributions.

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. The events of
step 4 are the ones beabee handles, in the order Stripe created them; an
`invoice.updated` that changes nothing is left out. `activity_event` appears
only where an entry is all an event causes.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over B,S: 1. The contact asks to pay once
    B->>A: POST /contact/me/payment (amount, payFee, payment method)
    A->>S: create SetupIntent
    A->>D: payment_flow
    A-->>B: client secret
    Note over B,S: 2. The payment method is saved at Stripe, nothing is charged
    B->>S: confirm SetupIntent with the card or bank account
    Note over B,S: 3. The one-time contribution is charged
    B->>A: POST /contact/me/payment/complete (SetupIntent ID)
    A->>D: lock payment_flow
    A->>S: read SetupIntent and payment method
    opt no account at Stripe
        A->>D: contact_payment_account: provider
        A->>S: create customer
        A->>D: contact_payment_account: customerId
    end
    A->>S: attach payment method to customer
    A->>S: create invoice for the amount,<br/>pay it with the payment method
    alt paid, or a direct debit that is being collected
        A-->>B: 204
    else declined, or needs authentication
        A-->>B: 400 payment-failed
    end
    Note over B,S: 4. Stripe reports the payment
    S->>W: invoice.created
    W->>D: payment: draft, type one-time
    alt paid by card
        S->>W: invoice.updated
        W->>S: detach card from customer
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: activity_event: contact.payment.successful
        Note over W: one-time contribution email sent
    else paid by direct debit
        S->>W: invoice.updated
        W->>D: payment: pending
        S->>W: invoice.updated
        W->>S: detach direct debit from customer
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: activity_event: contact.payment.successful
        Note over W: one-time contribution email sent
    else declined, or needs authentication
        S->>W: invoice.updated
        W->>D: payment: pending
        S->>W: invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        W->>S: mark invoice uncollectible
        S->>W: invoice.updated
        W->>S: detach card from customer
        W->>D: payment: failed
        S->>W: invoice.marked_uncollectible
        W->>D: activity_event: contact.payment.failed
    end
```

**Nothing else is touched.** A contact with a recurring contribution keeps it,
their saved payment method and their membership as they are. A one-time
contribution makes no one a member.

**Any contact can make one**, with or without a recurring contribution. The
kind of payment method can differ from the saved one, and a manual contributor
gets an account at Stripe next to the manual one.

**The payment method is used once and not kept.** It is attached to the
customer for this invoice only and never becomes the default. The account of a
contact who has only made one-time contributions has a customer and no payment
method.

**Declined, or needs authentication.** There is no authentication step for a
one-time contribution, so both end the same way. The invoice is marked
uncollectible so that Stripe does not try again.

**A direct debit is not paid within the request.** Step 3 answers 204 while
the payment is pending. How long a direct debit takes is in
[Renewals and failed payments](./renewal.md).

**The fee option raises the charge.** With it, 20.00 by card was charged as
20.50.

**A second submit of step 3** answers 204 and charges nothing, also after a
first submit that failed.

**The emails depend on the instance.** The one-time contribution email and the
email for a failed one are each sent only if the instance has that template
(from the code).

**The invoice carries a mark** that says it is a one-time contribution, which
is how the webhook app tells it from an invoice of a subscription (from the
code).

**A flow that is not finished** leaves `payment_flow` and an unused
SetupIntent. `database clean` removes the row after seven days (from the
code). The SetupIntent stays at Stripe.
