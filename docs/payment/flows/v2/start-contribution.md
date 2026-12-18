# Starting a recurring contribution with a confirmation token

A contact who is logged in and has no recurring contribution starts one and
pays by card through Stripe, in one request. The browser hands the card to
Stripe, which answers with a confirmation token, and beabee starts the
subscription with that token. This page follows that one path through every
part of beabee it touches.

Both frontends start a contribution this way. The API also takes a start in
two requests, which sets the payment up with a SetupIntent, see
[Starting a recurring contribution](../start-contribution.md). A start whose
request took the payment and never stored the contribution is in
[A start that was paid for but not stored](./paid-start.md).
[Contributions and payments](../../README.md) explains what a recurring
contribution is.

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../../README.md#flows). The runs created the token through
Stripe's test helper, in place of a browser.

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. Step 2 branches
three times: on whether the contact has an account at Stripe, on whether they
are a member, and on the outcome of the first payment. The events of step 3
are the ones beabee handles, in the order Stripe created them.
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

    Note over B,S: 1. The card goes to Stripe, nothing is saved or charged
    B->>S: create confirmation token with the card
    S-->>B: token
    Note over B,S: 2. The contact asks to start
    B->>A: POST /contact/me/contribution<br/>(amount, period, payment: method and token)
    A->>S: read token
    A->>D: payment_flow: ID from the token, taken
    opt no account at Stripe
        A->>S: create customer
        A->>D: contact_payment_account: provider, customerId
    end
    alt not a member
        A->>S: create subscription with the token,<br/>charged at once
    else a member
        A->>S: save the card with the token
    end
    alt paid, needs authentication, or card saved
        A->>D: contact_payment_account: mandateId, method
        opt a member
            A->>S: create subscription with the saved card,<br/>first invoice on the Renewal Date
        end
        A->>S: copy the card's billing address to the customer
        A->>D: contact_contribution: provider, period, monthlyAmount,<br/>payFee, subscriptionId
        A->>D: contact_role: member until<br/>period end plus grace period
        A-->>B: needs authentication: 400 payment-requires-action<br/>otherwise: 200, the contribution
    else declined
        A->>S: remove subscription
        A-->>B: 400 payment-failed
    end
    Note over B,S: 3. Stripe reports the first payment
    alt paid
        S->>W: invoice.created
        W->>D: payment: pending
        S->>W: invoice.updated
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: contact_role: the same date again
        S->>W: customer.subscription.updated
        Note over W: nothing written
    else needs authentication
        S->>W: invoice.created
        W->>D: payment: pending
        S->>W: invoice.payment_failed
        Note over W: the payment waits for the contact,<br/>nothing written
        S->>W: invoice.updated
        Note over W: nothing changes
    else declined
        S->>W: invoice.created
        W->>D: payment: pending
        S->>W: invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        S->>W: invoice.updated
        W->>D: payment: cancelled
        S->>W: invoice.voided
        W->>D: activity_event: contact.payment.cancelled
        S->>W: customer.subscription.updated
        Note over W: no contact has this subscription,<br/>nothing written
    else not charged yet
        S->>W: setup_intent.succeeded
        Note over W: the request has carried the flow out,<br/>nothing written
        S->>W: invoice.created
        W->>D: payment: successful, amount 0
        S->>W: invoice.paid
        W->>D: contact_role: the same date again
        Note over W,S: no event that changes anything<br/>until the Renewal Date
    end
```

No email is sent.

**Needs authentication.** Step 2 answers with a `clientSecret`, with which the
browser authenticates the payment. The membership is granted before any money
has moved. The card is saved on the account, and Stripe attaches it to the
customer only once the payment is authenticated. Stripe then reports the
invoice as paid (from the code). If it never is, Stripe gives up on the
subscription after about a day: beabee then removes the membership, the
subscription and the card from the contact and sends the "contribution didn't
start" email, see [Changes made at Stripe](../changes-at-stripe.md).

While the payment waits, Stripe charges nothing to the card. A change of the
amount, the period or the payment method answers 400
`cant-update-contribution`. The contact can cancel, or start again: the new
start replaces the waiting subscription and is charged at once.

**Declined.** Nothing of the start stays on the contact: no card, no
contribution, no membership. A customer that the request created stays on the
account (from the code).

**A token starts one payment.** `payment_flow` gets its ID from the token
before anything is started at Stripe, so a second request with the same token
answers 400 `payment-failed` with the reason `confirmation_token_used`. The
row stays after the start, and `database clean` removes it after seven days
(from the code).

**A token that does not fit the request** is refused before anything is
stored: one for another kind of payment method than the request names, one
that does not save its payment method, one that returns to a URL that is not
on a trusted origin, and one that has expired. Stripe lets a token expire
twelve hours after it was created.

**A member** is first charged on the Renewal Date so that time already paid
for is not paid twice. The token only saves the card, and the subscription is
created with the saved card. Stripe issues an empty invoice for it at once,
which beabee stores as a payment of 0. A card that needs authentication to be
saved is offered to the contact as above, and nothing else is stored: the
contribution starts when Stripe reports the card as saved (from the code). A
contact who never authenticates keeps what they had.

**A manual contributor** loses the manual account with the start and gets the
"manual to automatic" email. One who is a member keeps the Renewal Date and
pays the new amount from then on.
