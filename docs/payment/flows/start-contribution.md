# Starting a recurring contribution

A contact who is logged in and has no recurring contribution starts one and
pays by card through Stripe. This page follows that one path through every
part of beabee it touches. The start is two requests: one before the card is
saved at Stripe, and one after it, which creates the customer and the
subscription.

The payment on this page is set up with a SetupIntent. Both frontends start a
contribution with a confirmation token instead, see [Starting a recurring
contribution with a confirmation token](./v2/start-contribution.md).

[Contributions and payments](../README.md) explains what a recurring
contribution is. A visitor without an account takes the same steps spread over
a signup, see [Joining with a recurring contribution](./join.md). Where
GoCardless differs is in [GoCardless](../gocardless.md#starting-a-contribution).

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../README.md#flows).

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
        A->>D: contact_contribution: provider, period, monthlyAmount,<br/>payFee, subscriptionId, cancelledAt cleared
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

No email is sent.

**Needs authentication.** Step 3 answers with a `clientSecret`, with which the
browser authenticates the payment. The membership is granted before any money
has moved. Once the payment is authenticated, Stripe reports the invoice as
paid (from production logs). If it never is, Stripe gives up on the subscription
after about a day: beabee then removes the membership and the subscription
from the contribution and sends the "contribution didn't start" email, see
[Changes made at Stripe](./changes-at-stripe.md).

**Declined.** The contact has a customer and a saved card and no contribution:
the "saved payment method only" state from
[Contact states](../README.md#contact-states). A new start replaces the card.

**A second submit of step 3** changes nothing and answers 200 with the
contribution as it stands, also after a declined or an unauthenticated first
submit.

**A member** is first charged on the Renewal Date so that time already paid
for is not paid twice.

**A saved payment method of another kind** is released first, see
[Switching to another kind of payment method](./switch-payment-method.md). A
manual contributor is such a contact, and also gets the "manual to automatic"
email. One who is a member first gets a subscription on the previous amount,
starting on the Renewal Date, which is then changed to the new amount, so that
Stripe can work out the difference to pay. See
[Recording a manual contribution](./manual-contribution.md).

**A start that is not finished** leaves `payment_flow` and an unused
SetupIntent. `database clean` removes the row after seven days (from the
code). The SetupIntent stays at Stripe.
