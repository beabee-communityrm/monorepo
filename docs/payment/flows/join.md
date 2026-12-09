# Joining with a contribution

A visitor without an account fills in the join form, pays by card through
Stripe, and confirms their email address. This page follows that one path
through every part of beabee it touches. Nothing about the contact exists
until the email address is confirmed: the contact, the Stripe customer and the
subscription are all created by that one request.

[Contributions and payments](../README.md) explains what a contribution is. A
contact who is logged in takes the same steps without a signup, see
[Starting a contribution](./start-contribution.md).

Observed in three runs against Stripe in test mode: the first payment succeeds,
is declined, and needs authentication. A statement marked "from the code" was
not seen in a run, see [Flows](../README.md#flows).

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

    Note over B,S: 1. The visitor submits the join form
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

**Paid.** The request of step 4 grants the membership. The payment row is
written only by the webhook: in a run where the webhook app rejected every
event, the join ended with a member and no payment row.

**Needs authentication.** Step 4 answers with `paymentClientSecret` as well,
and the browser authenticates the payment with it. The contact is a member
while the payment is pending. What follows a completed or an abandoned
authentication is in [Stripe](../stripe.md#starting-a-contribution); neither
was run for a join.

**Declined.** The writes above the first branch have happened, so the contact exists
with a customer and a saved card, an empty contribution and no membership. This
is the "saved payment method only" state from
[Contact states](../README.md#contact-states). The link in the email is used
up: a second click waits ten seconds and answers 500, because `signup_flow`
stays locked and was never linked to the contact. The subscription was never
stored either, which is why the event for its expiry finds no contact.

## If a step does not finish

| Stops after                       | What is left                                                                | What clears it                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Step 1 or 2: the visitor leaves   | `signup_flow`, `payment_flow`, an unused SetupIntent                        | `database clean` removes the rows after one and seven days (from the code). The SetupIntent stays at Stripe |
| Step 3: the email is never opened | The same                                                                    | The same                                                                                                    |
| Step 4, payment declined          | A contact with a saved card and no contribution, and a locked `signup_flow` | Nothing in this flow                                                                                        |
| Step 4, before step 5             | A member without a payment row                                              | The webhook. Stripe repeats an event the webhook app did not accept                                         |

The signup endpoints share one allowance of five requests a minute from one
address. A sixth request to any of them is answered 429.
