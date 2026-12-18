# Switching to another kind of payment method

A contact who has paid by card starts a recurring contribution with a SEPA
direct debit, both through Stripe. This page follows that path through every
part of beabee it touches. A switch has no request of its own: it is a start
that names another kind of payment method than the saved one. Before the start
goes on, what the contact had is released.

The payment on this page is set up with a SetupIntent. Both frontends start a
contribution with a confirmation token instead, see [Starting a recurring
contribution with a confirmation token](./v2/start-contribution.md).

[Contributions and payments](../README.md) explains what a recurring
contribution is. A start with the same kind of payment method is in
[Starting a recurring contribution](./start-contribution.md).

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. The events of
step 4 are the ones beabee handles, in the order Stripe created them.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over B,S: 1. The contact asks to start with a direct debit
    B->>A: POST /contact/me/contribution (amount, period, payment method)
    alt a subscription pays for the membership
        A-->>B: 400 cant-update-contribution
    else no subscription, or the membership has run out
        A->>S: create SetupIntent
        A->>D: payment_flow
        A-->>B: client secret
    end
    Note over B,S: 2. The direct debit is saved at Stripe, nothing is charged
    B->>S: confirm SetupIntent with the bank account
    Note over B,S: 3. The start is completed
    B->>A: POST /contact/me/contribution/complete (SetupIntent ID)
    A->>D: lock payment_flow
    A->>S: read SetupIntent and direct debit
    Note over A,S: what the contact had is released
    opt a saved card
        A->>S: detach card from customer
    end
    opt a subscription
        A->>S: cancel subscription, at once
    end
    A->>D: contact_payment_account: mandateId cleared
    A->>D: contact_contribution: subscriptionId, payFee,<br/>nextAmount and cancelledAt cleared
    Note over A,S: the start goes on
    A->>D: contact_payment_account: method
    A->>S: attach direct debit, make it the default
    A->>D: contact_payment_account: mandateId
    alt not a member
        A->>S: create subscription, charged at once
    else a member
        A->>S: create subscription, first invoice<br/>on the Renewal Date
    end
    A->>D: contact_contribution: provider, period, monthlyAmount,<br/>payFee, subscriptionId
    A->>D: contact_role: member until<br/>period end plus grace period
    A-->>B: 200, the contribution
    Note over B,S: 4. Stripe reports what was removed and the first payment
    opt a card was detached
        S->>W: payment_method.detached
        Note over W: no account has this card any more,<br/>nothing written
    end
    opt a subscription was cancelled
        S->>W: customer.subscription.deleted
        Note over W: no contact has this subscription,<br/>nothing written
    end
    alt charged at once
        S->>W: invoice.created
        W->>D: payment: pending
        S->>W: invoice.updated
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: contact_role: the same date again
    else not charged yet
        Note over W,S: no event that beabee handles<br/>until the Renewal Date
    end
```

No email is sent.

**A subscription that pays for a membership is not replaced.** The contact
cancels first, see
[Cancelling a recurring contribution](./cancel-contribution.md). They are then
still a member, so the new subscription first charges on the Renewal Date. The
refusal of step 1 is repeated in step 3 (from the code).

**A subscription whose membership has run out is failing.** It collects
nothing that keeps the contact a member, so the switch cancels it.

**The customer stays.** The account keeps its customer at Stripe. Only the
kind of payment method and the payment method itself change.

**A direct debit is not paid within the request.** The payment is pending
until Stripe reports the invoice as paid, 8 to 11 days later (from production
logs). The membership is granted in step 3.

**A second submit of step 3** changes nothing and answers 200 with the
contribution as it stands.

**A change of payment method to another kind creates no subscription.**
`PUT /contact/me/payment-method` and its `/complete` release the contact in
the same way and save the direct debit. The contribution keeps its provider,
amount and period, so the contact shows as an automatic contributor, but
nothing is collected until they change the amount or the period, see
[Changing the amount or the period](./update-contribution.md), or start again.

**A switch that is not finished** is cleaned up like any start, see
[Starting a recurring contribution](./start-contribution.md).
