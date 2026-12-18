# Joining with a recurring contribution

A visitor without an account signs up, pays by card through
Stripe, and confirms their email address. This page follows that one path
through every part of beabee it touches. Nothing about the contact exists
until the email address is confirmed: the contact, the Stripe customer and the
subscription are all created by that one request.

The payment on this page is set up with a SetupIntent. Both frontends join
with a confirmation token instead, see [Joining with a confirmation
token](./v2/join.md).

[Contributions and payments](../README.md) explains what a recurring
contribution is. A contact who is logged in takes the same steps without a
signup, see [Starting a recurring contribution](./start-contribution.md).

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. The events
of step 5 are the ones beabee handles, in the order Stripe created them.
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

    Note over B,S: 1. The visitor signs up
    B->>A: POST /signup (email, amount, period, payment method)
    A->>S: create SetupIntent
    A->>D: payment_flow, signup_flow
    A-->>B: client secret
    Note over B,S: 2. The card is saved at Stripe, nothing is charged
    B->>S: confirm SetupIntent with the card
    Note over B,S: 3. The confirmation email is requested
    B->>A: POST /signup/complete (SetupIntent ID, name)
    A->>D: payment_flow: name
    A-->>B: 204, confirmation email sent
    Note over B,S: 4. The visitor confirms the email address
    B->>A: POST /signup/confirm-email (link from the email)
    A->>D: lock signup_flow and payment_flow
    A->>S: read SetupIntent and card
    A->>D: contact, empty contact_contribution
    A->>D: contact_payment_account: method
    A->>S: create customer, attach card, make it the default
    A->>D: contact_payment_account: customerId, mandateId
    A->>S: create subscription, charged at once
    alt paid, or needs authentication
        A->>D: contact_contribution: provider, period,<br/>monthlyAmount, payFee, subscriptionId
        A->>D: contact_role: member until<br/>period end plus grace period
        A->>D: signup_flow: contactId, confirmedAt
        A-->>B: 200, logged in, welcome email sent
    else declined
        A->>S: cancel subscription
        A-->>B: 400 payment-failed, not logged in, no welcome email
    end
    Note over B,S: 5. Stripe reports the first payment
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
    end
```

**Needs authentication.** The answer of step 4 also carries a
`paymentClientSecret`, with which the browser authenticates the payment. What
follows is the same as for a start, see
[Starting a recurring contribution](./start-contribution.md).

**Declined.** The contact exists with a customer and a saved card and has no
contribution: the "saved payment method only" state from
[Contact states](../README.md#contact-states). The link in the email is used
up: a second click answers 500 after ten seconds.

**A join that is not finished** leaves `signup_flow`, `payment_flow` and an
unused SetupIntent. `database clean` removes the rows after one and seven days
(from the code). The SetupIntent stays at Stripe.

**The signup endpoints share one allowance** of five requests a minute from
one address. A sixth request to any of them is answered 429.
