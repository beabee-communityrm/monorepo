# Starting a contribution

A contact who is logged in and has no contribution starts one and pays by card
through Stripe. This page follows that one path through every part of beabee
it touches. The start is two requests: one before the card is saved at Stripe,
and one after it, which creates the customer and the subscription.

[Contributions and payments](../README.md) explains what a contribution is. A
visitor without an account takes the same steps spread over a signup, see
[Joining with a contribution](./join.md). How a provider sets up the payment
method and takes the first payment is in its document:
[Stripe](../stripe.md#starting-a-contribution),
[GoCardless](../gocardless.md#starting-a-contribution).

Observed in runs against Stripe in test mode: the first payment succeeds, is
declined, and needs authentication; a declined start is followed by a second
one; and a contact cancels and starts again while still a member. A statement
marked "from the code" was not seen in a run, see
[Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. Step 3
branches three times: on whether the contact has an account at Stripe, on
whether they are a member, and on the outcome of the first payment. The events
of step 4 are the ones beabee handles, in the order Stripe created them.
`activity_event` appears only where an entry is all an event causes.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over B,S: 1. The contact asks to start
    B->>A: POST /contact/me/contribution (amount, period, payment method)
    A->>S: create SetupIntent
    A->>D: payment_flow
    A-->>B: client secret
    Note over B,S: 2. The card is saved at Stripe, nothing is charged
    B->>S: confirm SetupIntent with the card
    Note over B,S: 3. The start is completed
    B->>A: POST /contact/me/contribution/complete (SetupIntent ID)
    A->>D: lock payment_flow
    A->>S: read SetupIntent and card
    alt no account at Stripe
        A->>D: contact_payment_account: provider, method
        A->>S: create customer, attach card, make it the default
        A->>D: contact_payment_account: customerId, mandateId
    else a saved card
        A->>S: attach card, make it the default,<br/>detach the previous card
        A->>D: contact_payment_account: mandateId
    end
    alt not a member
        A->>S: create subscription, charged at once
    else a member
        A->>S: create subscription, first invoice<br/>on the Renewal Date
    end
    alt paid, needs authentication, or not charged yet
        A->>D: contact_contribution: provider, period,<br/>monthlyAmount, payFee, subscriptionId
        A->>D: contact_role: member until<br/>period end plus grace period
        A-->>B: needs authentication: 400 payment-requires-action<br/>otherwise: 200, the contribution
    else declined
        A->>S: cancel subscription
        A-->>B: 400 payment-failed
    end
    Note over B,S: 4. Stripe reports the first payment
    alt paid
        S->>W: invoice.created
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: contact_role: the same date again
    else needs authentication
        S->>W: invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        S->>W: invoice.created
        W->>D: payment: pending
    else declined
        S->>W: invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        S->>W: invoice.created
        W->>D: payment: pending
        S->>W: invoice.updated
        W->>D: payment: cancelled
        S->>W: invoice.voided
        W->>D: activity_event: contact.payment.cancelled
        S->>W: customer.subscription.updated
        Note over W: no contact has this subscription,<br/>nothing written
    else not charged yet
        Note over W,S: no event that beabee handles<br/>until the Renewal Date
    end
```

**Paid.** The request of step 3 grants the membership. The payment row is
written only by the webhook: in a run where no event reached the webhook app,
the start ended with a member and no payment row. No email is sent.

**Needs authentication.** Step 3 answers 400 with a `clientSecret`, and the
browser authenticates the payment with it. The contribution is stored and the
contact is a member while the payment is pending. What follows a completed or
an abandoned authentication is in
[Stripe](../stripe.md#starting-a-contribution); neither was run.

**Declined.** The card was saved before the subscription was created, so the
contact has a customer and a saved card, no contribution and no membership.
This is the "saved payment method only" state from
[Contact states](../README.md#contact-states). The subscription was never
stored, which is why the event for its expiry finds no contact.

**A second submit of step 3** finds `payment_flow` locked, changes nothing and
answers 200 with the contribution as it stands. That is also the answer after
a declined or an unauthenticated first submit.

**A saved card**, for example after a declined start. Step 3 creates no
customer, and the new card takes the place of the previous one.

**A member**, for example a contact who cancelled and starts again before the
membership runs out. The subscription is created without a charge and its
first invoice is due on the Renewal Date, so that time already paid for is not
paid twice. Step 3 also clears `cancelledAt` on `contact_contribution`, and
`contact_role` keeps its date. There is no payment row until the Renewal Date.

**A saved payment method of another kind** is released first, see
[Switching](../README.md#switching). A manual contributor is such a contact,
and also gets the "manual to automatic" email (from the code). This was not
run for this page.

## If a step does not finish

| Stops after                     | What is left                                  | What clears it                                                                                     |
| ------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Step 1 or 2: the contact leaves | `payment_flow`, an unused SetupIntent         | `database clean` removes the row after seven days (from the code). The SetupIntent stays at Stripe |
| Step 3, payment declined        | A customer with a saved card, no contribution | A new start, which replaces the card                                                               |
| Step 3, before step 4           | A member without a payment row                | The webhook. Stripe repeats an event the webhook app did not accept                                |
